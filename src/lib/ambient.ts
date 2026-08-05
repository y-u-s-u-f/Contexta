import { useCallback, useEffect, useRef, useState } from 'react'
import { createVad, vadSupported } from './vad'
import type { VadHandle, VadSegment } from './vad'
import {
  MIC_CONSTRAINTS,
  isSpeaking,
  pcmToWav16k,
  resampleToMono16k,
  transcribeWav,
  unlockAudio,
} from './speech'
import type { TranscriptAudio } from './speech'
import { isGhostTranscript, logGhost } from './ghost'
import { identifyLang } from './langid'
import { LANGUAGES } from './languages'
import type { Lang, Speaker } from './types'

/**
 * Ambient ("hands-free") capture — the controller that sits above `vad.ts`.
 *
 * ## Why this exists
 *
 * A clinician testing the MVP: *"i dont see a dr actually taking time to press the button.
 * what if the patient speaks but they forgot to hit the button? in an already backlogged
 * system, i would be weary about that... it just needs to be FAST."* Tap-to-talk stays the
 * default and the fallback; this is the opt-in second set of ears.
 *
 * ## Division of labour
 *
 * `vad-processor.js` decides what is speech (on the render thread, where the samples are).
 * `vad.ts` wires the graph and stays policy-free. **This module owns every decision about
 * what to DO with a segment**: resample, encode, transcribe, decide who spoke, and hand the
 * result to the app one turn at a time. `App.tsx`'s wiring is deliberately thin — the whole
 * point is that ambient mode is one hook and one bar, so it can be removed or disabled
 * wholesale without the core translate flow noticing.
 *
 * ## The three things that are easy to get wrong here
 *
 * 1. **Nothing may ever be dropped, and nothing may arrive out of order.** A patient will
 *    absolutely talk over the tail of the previous translation. Transcription runs
 *    concurrently as segments arrive (it is network-bound and latency is the entire feature),
 *    but delivery is FIFO: a short second clip that transcribes before a long first one waits
 *    its turn. Delivery no longer waits for the *consumer* — the app translates turns
 *    concurrently and serializes only the read-aloud (see `playback.ts`) — so an utterance
 *    leaves this queue as soon as its own transcript exists and the ones before it have gone.
 * 2. **The mic hears our own TTS.** Gating is mandatory and is driven by polling authoritative
 *    state, not by playback events — see `pollGate` below.
 * 3. **Whisper is never told what language to expect.** Forcing the wrong one is a silent
 *    failure that yields confident pseudo-language, so audio goes up unforced (`detect: true`)
 *    and attribution is decided afterwards from the transcript — see `attribute`.
 */

/** Ambient-side tuning. Capture-side constants live in `VAD_TUNING` (`vad.ts`). */
export const AMBIENT_TUNING = {
  /**
   * How often we ask "is our own voice currently coming out of the speaker?". 50ms is well
   * under the VAD's 250ms onset test, so the gate closes before playback can ever satisfy it.
   */
  GATE_POLL_MS: 50,
  /**
   * Stay deaf this long after playback stops. Covers the room's reverb tail and the last
   * few samples still in the output buffer, both of which the mic hears after `isSpeaking()`
   * has already gone false.
   */
  GATE_RELEASE_MS: 250,
  /**
   * Undelivered utterances we will hold. Eight ~5s turns is over half a minute of backlog —
   * far past the point where the conversation has moved on. Beyond it we shed, loudly.
   */
  MAX_QUEUE: 8,
  /** Level updates below this delta are dropped — a meter, not an oscilloscope. */
  LEVEL_EPSILON_DB: 1,
}

/** Mirrors the (private) `STT_SAMPLE_RATE` in `speech.ts`: what `pcmToWav16k` writes. */
const WAV_RATE = 16000

/**
 * Ambient mode is offered only where this is true, and where it is false the UI must not
 * render a toggle that cannot work (see `AmbientBar`). `vadSupported` already covers
 * AudioWorklet; the rest is what the capture -> WAV -> upload path additionally needs.
 * There is deliberately no fallback detector — tap-to-talk is the fallback.
 */
export const ambientSupported =
  vadSupported &&
  typeof navigator !== 'undefined' &&
  !!navigator.mediaDevices?.getUserMedia &&
  typeof OfflineAudioContext !== 'undefined'

export interface AmbientUtterance {
  text: string
  /** Source language of `text` — the language of `speaker` at the time of delivery. */
  lang: Lang
  speaker: Speaker
  /**
   * Confidence in the ATTRIBUTION (who spoke), not in the transcription. `'low'` means we
   * fell back to the alternation prior because the transcript wasn't decisive; the UI should
   * mark such a turn so the clinician can catch a misrouted one.
   */
  confidence: 'high' | 'low'
  /** True when language identification overrode the alternation prior. */
  reattributed: boolean
  /** Object URL + duration for the source clip, so the turn can be replayed. */
  audio?: TranscriptAudio
}

export interface AmbientOptions {
  clinicianLang: Lang
  patientLang: Lang
  /** The app's alternation prior: whose turn it is *expected* to be. Self-correcting. */
  expectedSpeaker: Speaker
  /**
   * Receive one finished utterance, in the order the sentences were spoken.
   *
   * There is deliberately no back-pressure channel here. There used to be one — the consumer
   * was half-duplex and could refuse a turn — but it now starts a translation per utterance
   * immediately and serializes only playback, so a refusal has nothing left to mean. Anything
   * that must wait, waits in `playback.ts`, where waiting is about the room's one loudspeaker
   * rather than about the pipeline's throughput.
   */
  onUtterance(u: AmbientUtterance): void
}

export interface AmbientControls {
  active: boolean
  supported: boolean
  /** MUST be called from a user gesture (getUserMedia + AudioContext + audio unlock). */
  start(): Promise<void>
  stop(): void
  /** Latest frame level in dBFS, for a meter. -100 when idle. */
  level: number
  /** Authoritative in-speech state, from `onLevel` — never from `onSpeechStart`. */
  speaking: boolean
  /** True for the VAD's ~300ms room-measurement pass right after `start()`. */
  calibrating: boolean
  /** True while we are deliberately deaf because Contexta is speaking. */
  gated: boolean
  /** Utterances captured but not yet handed to `onUtterance` (including in transcription). */
  queueDepth: number
  error: string | null
}

/**
 * One captured utterance on its way to the app. `status` is the whole ordering mechanism:
 * the head of the queue blocks delivery while it is `'pending'`, which is what preserves
 * speech order even when a short second clip transcribes before a long first one.
 */
interface QueueItem {
  /**
   * The alternation prior as it stood WHEN THE AUDIO ARRIVED, not when its transcript came
   * back. If the patient speaks twice in a row, the second clip was captured while the app
   * still expected the patient — reading the prior at delivery time would instead see the
   * app's post-first-turn state and misattribute the second clip to the clinician.
   */
  prior: Speaker
  status: 'pending' | 'ready'
  ctrl: AbortController
  /** The exact blob we transcribed, retained for replay. */
  clip: Blob | null
  clipSeconds: number
  /** Everything but `audio`; the object URL is minted at delivery so a dropped item leaks nothing. */
  payload: Omit<AmbientUtterance, 'audio'> | null
}

/**
 * Whisper's own language label -> our `Lang`. Only ever used to *corroborate* an attribution
 * we already made locally: `detectedLang` is null in practice today (OpenRouter returns it
 * only under `verbose_json`, which we deliberately do not request), so nothing may depend
 * on it. Both the ISO code and the English name are accepted because the field is unspecified.
 */
const DETECTED_TO_LANG: Map<string, Lang> = new Map(
  LANGUAGES.flatMap((l): [string, Lang][] => [
    [l.whisper.toLowerCase(), l.code],
    [l.name.toLowerCase(), l.code],
  ]),
)

const other = (s: Speaker): Speaker => (s === 'clinician' ? 'patient' : 'clinician')

/**
 * Whisper hallucinates confidently on non-speech: a chair scrape comes back as "Thank you."
 * or, more often, as punctuation, music glyphs or an empty string. A transcript with no
 * letters in any script cannot be a sentence anyone said, so it is dropped rather than
 * pushed into the pipeline as a turn nobody took.
 *
 * This catches only the glyph/empty subset — "Thank you." has letters. `isGhostTranscript`
 * in `ghost.ts` handles the rest, using the VAD's own report of how much of the clip was
 * actually voiced to decide how suspicious a short generic phrase is.
 */
const hasLetters = (text: string): boolean => /\p{L}/u.test(text)

/**
 * A segment cut short by the TTS gate is the leading edge of our own translation leaking
 * through imperfect AEC, caught in the 50ms before `pollGate` closed the gate. It is echo,
 * not a turn, and echo fragments are the single richest source of hallucinations we have.
 * Long gate-cut segments are left alone: someone genuinely talking over the tail of a
 * translation is a real interruption and must survive.
 */
const GATE_ECHO_MAX_VOICED_MS = 600

/**
 * Decide who spoke, from the alternation prior cross-checked against the transcript.
 *
 * The prior is self-correcting rather than authoritative (see `langid.ts`): a `'high'`
 * confidence contradiction re-routes the turn, a `'low'` one keeps the prior and is reported
 * as `'low'` so the UI can say so. This is what makes "the doctor interjects twice" recover
 * on its own instead of mislabelling every subsequent turn.
 */
function attribute(
  text: string,
  prior: Speaker,
  detectedLang: string | null,
  clinicianLang: Lang,
  patientLang: Lang,
): Omit<AmbientUtterance, 'audio'> {
  const langOf = (s: Speaker): Lang => (s === 'clinician' ? clinicianLang : patientLang)
  const priorLang = langOf(prior)

  // A same-language session has nothing for language ID to discriminate between; the prior
  // is all we have, and saying so honestly ('low') beats manufacturing confidence.
  if (clinicianLang === patientLang) {
    return { text, lang: priorLang, speaker: prior, confidence: 'low', reattributed: false }
  }

  const { lang: idLang, confidence } = identifyLang(text, [clinicianLang, patientLang])

  let speaker = prior
  let reattributed = false
  let attributionConfidence: 'high' | 'low' = 'low'

  if (idLang && confidence === 'high') {
    // High confidence either confirms the prior or overrides it; both are strong outcomes.
    attributionConfidence = 'high'
    if (idLang !== priorLang) {
      speaker = other(prior)
      reattributed = true
    }
  } else if (detectedLang) {
    // Corroboration only, never a verdict: an upgrade from 'low' to 'high' when the server
    // independently names the language we already chose. It can NEVER re-route a turn on its
    // own — see the note on DETECTED_TO_LANG for why this path is effectively dead today.
    const mapped = DETECTED_TO_LANG.get(detectedLang.trim().toLowerCase())
    if (mapped && mapped === priorLang) attributionConfidence = 'high'
  }

  return { text, lang: langOf(speaker), speaker, confidence: attributionConfidence, reattributed }
}

/**
 * Hands-free capture. Owns the mic, the AudioContext, the VAD, transcription, attribution,
 * TTS gating and the delivery queue; the caller only supplies configuration and receives
 * finished utterances.
 *
 * Nothing here may break tap-to-talk. Every failure path stops ambient mode and surfaces a
 * message — none of them touches the composer, the microphone button, or the translate flow.
 */
export function useAmbient(opts: AmbientOptions): AmbientControls {
  const [active, setActive] = useState(false)
  const [level, setLevel] = useState(-100)
  const [speaking, setSpeaking] = useState(false)
  const [calibrating, setCalibrating] = useState(false)
  const [gated, setGated] = useState(false)
  const [queueDepth, setQueueDepth] = useState(0)
  const [error, setError] = useState<string | null>(null)

  // Latest props, read from async callbacks that would otherwise close over stale values.
  // This is also what lets `clinicianLang`/`patientLang` change mid-session without tearing
  // down capture: attribution reads them at transcript time, and nothing else consults them.
  const optsRef = useRef(opts)
  optsRef.current = opts

  // Capture resources. Held in refs, not state: `stop()` must be able to release them
  // synchronously from an unmount cleanup, where a state update would be too late.
  const streamRef = useRef<MediaStream | null>(null)
  const ctxRef = useRef<AudioContext | null>(null)
  const vadRef = useRef<VadHandle | null>(null)
  const gateTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const gatedRef = useRef(false)
  const startingRef = useRef(false)
  /**
   * Bumped by every `stop()` (and by a failed `start()`). Every async continuation compares
   * against it before touching anything: `start()` awaits three times, so a toggle-off during
   * mic permission or worklet load would otherwise resurrect a session the user has ended —
   * with the browser's mic indicator left on, which in a clinical room is unacceptable.
   */
  const sessionRef = useRef(0)

  const queueRef = useRef<QueueItem[]>([])
  const drainingRef = useRef(false)

  /**
   * True when the current `error` is a one-off (a single failed transcription) that a later
   * success may clear. A shed-backlog warning is deliberately NOT clearable: it must stay on
   * screen until the clinician restarts ambient mode, or the very next successful transcript
   * — arriving a second later — would quietly erase the only notice that speech was lost.
   */
  const clearableErrorRef = useRef(false)

  const syncDepth = useCallback(() => setQueueDepth(queueRef.current.length), [])

  const removeItem = useCallback(
    (item: QueueItem) => {
      const i = queueRef.current.indexOf(item)
      if (i >= 0) queueRef.current.splice(i, 1)
      syncDepth()
    },
    [syncDepth],
  )

  /**
   * Hand over every utterance that is ready, oldest first, until the head is not.
   *
   * A `'pending'` head blocks: waiting on it is what keeps speech in the order it was spoken
   * when a later, shorter clip finishes transcribing first. Items that failed or produced no
   * text were already spliced out, so they never wedge the head.
   *
   * It drains in a loop rather than one-per-pass because the consumer no longer needs time
   * between turns — it starts a translation per utterance and queues the *audio* instead. If a
   * transcription burst leaves three items ready at once, all three should be in flight, not
   * spaced out by whatever the slowest of them takes.
   */
  const drain = useCallback(() => {
    if (drainingRef.current) return // onUtterance -> setState -> effect -> drain is reentrant
    drainingRef.current = true
    try {
      for (;;) {
        const head = queueRef.current[0]
        if (!head || head.status !== 'ready') return

        queueRef.current.shift()
        syncDepth()

        const payload = head.payload
        if (!payload) continue // unreachable: 'ready' implies a payload. Cheap belt and braces.

        // The object URL is minted here, at the moment ownership passes to the consumer, which
        // is what makes a shed or failed item free: it never had a URL to leak. From here the
        // app owns it and revokes it with the exchange.
        const audio: TranscriptAudio | undefined = head.clip
          ? { audioUrl: URL.createObjectURL(head.clip), audioStart: 0, audioEnd: head.clipSeconds }
          : undefined

        optsRef.current.onUtterance({ ...payload, audio })
      }
    } finally {
      drainingRef.current = false
    }
  }, [syncDepth])

  // Stable indirection so timers and promise continuations always call the current `drain`.
  const drainRef = useRef(drain)
  drainRef.current = drain

  /**
   * Release everything. Safe to call twice, from an unmount, or mid-`start()`.
   *
   * The order matters: bump the generation first so any in-flight `start()` continuation
   * bails out, then unhook the VAD, then stop the tracks (this is what turns the browser's
   * recording indicator off — a clinical device silently holding the mic open is not
   * acceptable), then close the context.
   */
  const stop = useCallback(() => {
    sessionRef.current++
    startingRef.current = false

    if (gateTimerRef.current) {
      clearInterval(gateTimerRef.current)
      gateTimerRef.current = null
    }
    if (releaseTimerRef.current) {
      clearTimeout(releaseTimerRef.current)
      releaseTimerRef.current = null
    }
    gatedRef.current = false

    for (const item of queueRef.current) item.ctrl.abort()
    queueRef.current = []

    vadRef.current?.destroy()
    vadRef.current = null

    // `createVad` explicitly does not own either of these, so releasing them is ours to do.
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null

    const ctx = ctxRef.current
    ctxRef.current = null
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})

    setActive(false)
    setSpeaking(false)
    setCalibrating(false)
    setGated(false)
    setLevel(-100)
    setQueueDepth(0)
  }, [])

  const stopRef = useRef(stop)
  stopRef.current = stop

  /**
   * Transcribe one segment and park the result in its queue slot.
   *
   * Runs concurrently with every other in-flight segment — the network round trip is the
   * dominant term in perceived latency, and serializing it here would add the previous
   * turn's entire transcription time to this one's. Ordering is imposed at delivery, not here.
   */
  const transcribeItem = useCallback(
    async (item: QueueItem, seg: VadSegment, gen: number) => {
      const alive = () => gen === sessionRef.current && queueRef.current.includes(item)
      // What the VAD actually measured, carried through to the hallucination filter: a clip
      // that was mostly room tone gets judged far more harshly than one someone spoke into.
      const signals = { voicedMs: seg.voicedMs, durationMs: seg.durationMs, reason: seg.reason }
      try {
        // The worklet hands us PCM at the AudioContext's rate (usually 48k). Note this may
        // return `seg.pcm` itself when the device already runs at 16k — read-only from here.
        const pcm = await resampleToMono16k(seg.pcm, seg.sampleRate)
        if (!alive()) return
        const clip = pcmToWav16k(pcm)
        const seconds = pcm.length / WAV_RATE

        // `detect: true` is the whole point: the audio goes up with NO forced language, so
        // Whisper transcribes what was actually said rather than what we guessed. The `lang`
        // positional argument is INERT on this path — the server ignores it entirely under
        // detect=1 (server/index.mjs) — so it must never be read as authoritative. Attribution
        // happens below, from the transcript.
        const priorLang =
          item.prior === 'clinician' ? optsRef.current.clinicianLang : optsRef.current.patientLang
        const { text, detectedLang } = await transcribeWav(clip, priorLang, {
          detect: true,
          signal: item.ctrl.signal,
        })
        if (!alive()) return

        const trimmed = text.trim()
        // Room noise that cleared the VAD's thresholds, or Whisper's silence vocabulary.
        // Not an error and not a turn: dropped silently, because a toast for every passing
        // HVAC cycle would be worse than the bug it reports.
        if (!hasLetters(trimmed) || isGhostTranscript(trimmed, signals)) {
          if (trimmed) logGhost('ambient', trimmed, signals)
          removeItem(item)
          drainRef.current()
          return
        }

        item.clip = clip
        item.clipSeconds = seconds
        item.payload = attribute(
          trimmed,
          item.prior,
          detectedLang,
          optsRef.current.clinicianLang,
          optsRef.current.patientLang,
        )
        item.status = 'ready'
        if (clearableErrorRef.current) {
          clearableErrorRef.current = false
          setError(null) // a success clears a stale one-off failure, but never a shed warning
        }
        drainRef.current()
      } catch (err) {
        if (item.ctrl.signal.aborted || !alive()) return
        // One failed transcription loses one utterance and says so. It must never wedge the
        // queue behind it, so the item is removed and the next one is free to deliver.
        removeItem(item)
        clearableErrorRef.current = true
        setError(err instanceof Error ? err.message : 'Could not transcribe that speech.')
        drainRef.current()
      }
    },
    [removeItem],
  )

  /** A confirmed utterance from the worklet: queue it, then start transcribing immediately. */
  const onSpeechEnd = useCallback(
    (seg: VadSegment) => {
      // Our own TTS, caught leaking through AEC before the gate closed. Dropped here rather
      // than after transcription so it never costs an upload or occupies a queue slot.
      if (seg.reason === 'gate' && seg.voicedMs < GATE_ECHO_MAX_VOICED_MS) {
        logGhost('ambient:gate-echo', '', { voicedMs: seg.voicedMs, durationMs: seg.durationMs, reason: seg.reason })
        return
      }
      const gen = sessionRef.current
      const item: QueueItem = {
        prior: optsRef.current.expectedSpeaker,
        status: 'pending',
        ctrl: new AbortController(),
        clip: null,
        clipSeconds: 0,
        payload: null,
      }
      queueRef.current.push(item)

      // Shed from the FRONT when the backlog is impossible. Dropping the newest would mean
      // discarding what someone is saying right now; dropping the oldest discards a turn the
      // conversation has already moved past. Both are bad, which is why it is said out loud
      // rather than absorbed silently — a backlog this deep means ambient mode is not keeping
      // up and the clinician needs to know to fall back to tap-to-talk.
      while (queueRef.current.length > AMBIENT_TUNING.MAX_QUEUE) {
        const dropped = queueRef.current.shift()
        dropped?.ctrl.abort()
        clearableErrorRef.current = false
        setError(
          `Ambient mode is behind — the oldest of ${AMBIENT_TUNING.MAX_QUEUE + 1} waiting utterances was dropped. Use the mic button for anything critical.`,
        )
      }
      syncDepth()
      void transcribeItem(item, seg, gen)
    },
    [syncDepth, transcribeItem],
  )

  /**
   * TTS feedback gating, by POLLING `isSpeaking()` rather than reacting to `speak()`'s `onEnd`.
   *
   * The loop we are breaking: the laptop speaker plays the translated TTS, the mic hears it,
   * the VAD calls it patient speech, we transcribe it, the app translates it and speaks it —
   * forever. `MIC_CONSTRAINTS` asks for echo cancellation, but browser AEC is tuned to cancel
   * the far end of a WebRTC call, not audio this machine is playing locally, and an external
   * or Bluetooth speaker defeats it outright. AEC is a mitigation; this gate is the guarantee.
   *
   * Why polling and not events: `speak()` shares ONE audio element, so calls supersede one
   * another and a superseded clip's `onEnd` still fires. That stale `onEnd` would release the
   * gate part-way into the clip that replaced it — precisely the hole the feedback loop gets
   * through, which is why `VadHandle.setGate` warns that an event-driven caller needs a
   * generation counter. `isSpeaking()` is authoritative *state* read off the element itself,
   * so there is no stale event to be fooled by and no counter to keep honest: if it is true,
   * something is audible; if it is false, nothing is.
   *
   * Rising edge gates immediately; the falling edge waits GATE_RELEASE_MS for the reverb tail.
   */
  const pollGate = useCallback((vad: VadHandle) => {
    const speakingNow = isSpeaking()
    if (speakingNow) {
      // A new clip started inside the release delay: cancel the pending release and stay deaf.
      if (releaseTimerRef.current) {
        clearTimeout(releaseTimerRef.current)
        releaseTimerRef.current = null
      }
      if (!gatedRef.current) {
        gatedRef.current = true
        setGated(true)
        vad.setGate(true)
      }
      return
    }
    if (gatedRef.current && !releaseTimerRef.current) {
      releaseTimerRef.current = setTimeout(() => {
        releaseTimerRef.current = null
        if (isSpeaking()) return // re-check: playback resumed during the tail
        gatedRef.current = false
        setGated(false)
        vad.setGate(false)
      }, AMBIENT_TUNING.GATE_RELEASE_MS)
    }
  }, [])

  const start = useCallback(async () => {
    if (!ambientSupported || startingRef.current || vadRef.current) return
    startingRef.current = true
    const gen = ++sessionRef.current
    clearableErrorRef.current = false
    setError(null) // an explicit restart is the one thing that clears a shed warning
    setCalibrating(true)

    // Spend the gesture here. Ambient mode speaks with no click immediately before it, and
    // Safari grants the autoplay exemption to the ELEMENT that was played inside a gesture —
    // so the unlock has to happen on this click or every ambient translation is silent.
    // Idempotent and never throws.
    unlockAudio()

    let stream: MediaStream | null = null
    let ctx: AudioContext | null = null
    try {
      // Identical constraints to tap-to-talk (see MIC_CONSTRAINTS): two capture paths hearing
      // different signals is a bug nobody would think to look for.
      stream = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS })
      if (gen !== sessionRef.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      streamRef.current = stream

      // `audioCtx` is the non-null alias the closures below capture; `ctx` stays nullable
      // only so the catch block can release a context created before the failure.
      const audioCtx = new AudioContext()
      ctx = audioCtx
      ctxRef.current = audioCtx
      // Autoplay policy can hand back a suspended context even inside a gesture, and a
      // suspended context never runs the worklet — the room would look silent forever.
      if (audioCtx.state !== 'running') await audioCtx.resume()
      if (gen !== sessionRef.current) return

      // Safari suspends the context on an interruption (a call, a route change) and does not
      // resume it by itself; without this the mic indicator stays on while nothing is heard.
      audioCtx.addEventListener('statechange', () => {
        if (ctxRef.current === audioCtx && audioCtx.state === 'suspended') {
          void audioCtx.resume().catch(() => {})
        }
      })

      const vad = await createVad(stream, audioCtx, {
        onCalibrated: () => {
          if (gen === sessionRef.current) setCalibrating(false)
        },
        onLevel: (db, _floorDb, isSpeech) => {
          if (gen !== sessionRef.current) return
          // Throttled at the source (one message per 100ms) and again here: a meter does not
          // need sub-dB fidelity, and every update re-renders whatever hosts this hook.
          setLevel((prev) => (Math.abs(prev - db) >= AMBIENT_TUNING.LEVEL_EPSILON_DB ? db : prev))
          // Authoritative. `onSpeechStart` is a hint that a sub-MIN_VOICED_MS cough can fire
          // with no matching `onSpeechEnd`, so anything latching on it sits on "speech" forever.
          setSpeaking((prev) => (prev === isSpeech ? prev : isSpeech))
        },
        onSpeechEnd,
      })
      if (gen !== sessionRef.current) {
        vad.destroy()
        return
      }
      vadRef.current = vad
      gateTimerRef.current = setInterval(() => pollGate(vad), AMBIENT_TUNING.GATE_POLL_MS)
      setActive(true)
    } catch (err) {
      // Fail safe and fail visible: ambient mode is off, everything else is untouched.
      const name = err instanceof DOMException ? err.name : ''
      setError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Microphone blocked — allow mic access to use hands-free mode. Tap-to-talk still works.'
          : name === 'NotFoundError'
            ? 'No microphone found. Tap-to-talk still works.'
            : err instanceof Error
              ? `Hands-free mode could not start: ${err.message}`
              : 'Hands-free mode could not start.',
      )
      if (gen === sessionRef.current) stopRef.current()
      else {
        stream?.getTracks().forEach((t) => t.stop())
        if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
      }
    } finally {
      // NOT setCalibrating(false) here: calibration is the worklet's ~300ms room measurement,
      // which only STARTS once `createVad` resolves. Clearing it on the way out of `start()`
      // would report a calibrated detector before it had heard a single frame. `onCalibrated`
      // clears it; `stop()` clears it; the catch above clears it via `stop()`.
      startingRef.current = false
    }
  }, [onSpeechEnd, pollGate])

  // Unmount: release the mic. Deliberately not dependent on `active` — this must run exactly
  // once, on teardown, and `stop()` is a no-op when nothing is running.
  useEffect(() => () => stopRef.current(), [])

  return {
    active,
    supported: ambientSupported,
    start,
    stop,
    level,
    speaking,
    calibrating,
    gated,
    queueDepth,
    error,
  }
}
