import { useCallback, useEffect, useRef, useState } from 'react'
import type { Lang } from './types'
import { isGhostTranscript, logGhost } from './ghost'

// Metadata linking a delivered transcript back to its source audio. `audioUrl` is an
// in-memory object URL for the recorded clip; `audioStart`/`audioEnd` bound the spoken
// segment in seconds. Each recording is one clip, so audioStart is 0 and audioEnd is the
// clip duration (whole-utterance granularity — see report notes).
export interface TranscriptAudio {
  audioUrl: string
  audioStart: number
  audioEnd: number
}

// Recorded audio goes to our own server, which transcribes it with Whisper via
// OpenRouter — the browser's Web Speech API only works in genuine Chrome and ships
// audio to Google, neither of which suits a Chromium-based clinical device.
export const speechInputSupported =
  typeof window !== 'undefined' &&
  typeof MediaRecorder !== 'undefined' &&
  !!navigator.mediaDevices?.getUserMedia

// Pick a container the browser can record AND OpenRouter accepts.
function pickMime(): { mimeType: string; format: string } {
  const options: Array<{ mimeType: string; format: string }> = [
    { mimeType: 'audio/webm;codecs=opus', format: 'webm' },
    { mimeType: 'audio/webm', format: 'webm' },
    { mimeType: 'audio/ogg;codecs=opus', format: 'ogg' },
    { mimeType: 'audio/mp4', format: 'm4a' },
  ]
  for (const o of options) {
    if (typeof MediaRecorder.isTypeSupported !== 'function' || MediaRecorder.isTypeSupported(o.mimeType)) return o
  }
  return { mimeType: '', format: 'webm' }
}

// Whisper's native rate. Downsampling here (from the browser's usual 48kHz stereo) makes
// the upload ~6x smaller with no base64 inflation, and Whisper resamples to 16kHz anyway.
const STT_SAMPLE_RATE = 16000

/**
 * Microphone constraints shared by *every* capture path in the app (tap-to-talk here, and
 * the ambient/VAD capture elsewhere). Exported precisely so the two can't drift: a VAD that
 * hears a different signal from the one dictation hears is a bug nobody would think to look
 * for. Use as `getUserMedia({ audio: MIC_CONSTRAINTS })`.
 *
 * `{ ideal: true }` (a ConstrainBooleanParameters, not `exact`) is deliberate. Ideal
 * constraints are *advisory*: a device that can't do echo cancellation still hands back a
 * plain microphone, whereas `exact` raises OverconstrainedError and leaves the clinician
 * with no mic at all. Degrading to a worse mic beats degrading to no mic.
 *
 * Why AEC matters here: in hands-free mode the laptop speaker plays our own translated TTS
 * straight into this microphone, and the VAD would happily treat Contexta's voice as the
 * patient's — a self-triggering loop. AEC is a MITIGATION, NOT A GUARANTEE: browser AEC is
 * tuned to cancel the far-end signal of a WebRTC call, not audio the same machine is playing
 * locally, and its effectiveness varies wildly by OS, device and speaker volume. Downstream
 * code must still gate the VAD on `isSpeaking()` while TTS plays rather than trusting this.
 */
export const MIC_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: { ideal: true },
  noiseSuppression: { ideal: true },
  autoGainControl: { ideal: true },
}

/**
 * Anti-aliased resample of raw mono PCM to 16kHz, via OfflineAudioContext — the same
 * technique (and therefore the same filter) as the decode path below, so a clip captured by
 * the AudioWorklet and a clip captured by MediaRecorder reach Whisper sounding alike.
 *
 * Ambient capture hands us `Float32Array` at the AudioContext's native rate (usually 48000)
 * with no Blob and no MediaRecorder anywhere in the path, which is why this half exists
 * separately from `decodeToMono16k`.
 *
 * The returned array must be treated as READ-ONLY: at 16kHz in we short-circuit and hand
 * back `input` itself (rendering a rate-preserving pass through OfflineAudioContext would
 * be a pure waste, but it also means there is no defensive copy).
 */
export async function resampleToMono16k(input: Float32Array, inputRate: number): Promise<Float32Array> {
  if (inputRate === STT_SAMPLE_RATE || input.length === 0) return input
  // Round, not ceil: ceil would append a trailing frame of silence on every segment.
  const frames = Math.max(1, Math.round((input.length * STT_SAMPLE_RATE) / inputRate))
  const offline = new OfflineAudioContext(1, frames, STT_SAMPLE_RATE)
  // An AudioBuffer carries its own sample rate; the source node resamples it into the
  // context's rate on render. This is the resampling — there is no manual interpolation.
  const buf = offline.createBuffer(1, input.length, inputRate)
  // `.set` rather than `copyToChannel`: identical result, but it accepts any Float32Array
  // regardless of whether its backing store is typed as ArrayBuffer or SharedArrayBuffer —
  // worklet-sourced PCM arrives as the latter under TS 5.7's lib.dom typings.
  buf.getChannelData(0).set(input)
  const src = offline.createBufferSource()
  src.buffer = buf
  src.connect(offline.destination)
  src.start()
  const rendered = await offline.startRendering()
  return rendered.getChannelData(0)
}

/**
 * Encode mono float PCM as a 16kHz 16-bit PCM WAV. WAV starts cleanly at t=0, unlike the raw
 * MediaRecorder WebM whose decoder Whisper mishandles.
 *
 * Every constant here is load-bearing for byte-compatibility with what the server and
 * Whisper already accept: the 44-byte canonical header, little-endian everywhere, and the
 * asymmetric clamp below (negative full scale is -32768 but positive full scale is +32767,
 * so the two sides scale by different magnitudes — symmetric scaling would either clip or
 * waste a code). Do not "simplify" these.
 */
export function pcmToWav16k(pcm: Float32Array): Blob {
  const len = pcm.length
  const rate = STT_SAMPLE_RATE
  const dataSize = len * 2
  const view = new DataView(new ArrayBuffer(44 + dataSize))
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeStr(36, 'data')
  view.setUint32(40, dataSize, true)
  let off = 44
  for (let i = 0; i < len; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]))
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    off += 2
  }
  return new Blob([view], { type: 'audio/wav' })
}

// Decode a recorded clip and re-render it to 16kHz mono via OfflineAudioContext. We
// re-encode (rather than send the raw MediaRecorder WebM) because that container (single
// cluster, no duration, Opus codec-delay) makes Whisper's decoder skip the first few
// seconds; the offline render both fixes that and does a proper (anti-aliased) resample.
async function decodeToMono16k(blob: Blob): Promise<AudioBuffer> {
  const AC = window.AudioContext || (window as any).webkitAudioContext
  const ac = new AC()
  let decoded: AudioBuffer
  try {
    decoded = await ac.decodeAudioData(await blob.arrayBuffer())
  } finally {
    ac.close()
  }
  const frames = Math.max(1, Math.ceil(decoded.duration * STT_SAMPLE_RATE))
  const offline = new OfflineAudioContext(1, frames, STT_SAMPLE_RATE) // 1 channel => mono downmix
  const src = offline.createBufferSource()
  src.buffer = decoded
  src.connect(offline.destination)
  src.start()
  return offline.startRendering()
}

const VOICED_FRAME_MS = 20
const VOICED_MIN_DB = -50

/**
 * Below this the clip is treated as an empty press.
 *
 * Deliberately low. The failure this guards against is a clip with NO speech in it, where
 * the measurement is 0ms and any threshold would do; the number only matters for how much
 * real speech it could take with it. A curt "No." is around 200ms of voiced audio and is a
 * consent answer, so the bar sits well under it — mis-dropping one of those is a far worse
 * outcome than passing a marginal clip through to the hallucination filter behind this.
 */
const MIN_DICTATION_VOICED_MS = 150

/**
 * How much of a decoded clip is actually voiced, in milliseconds.
 *
 * The dictation path has no VAD — a clinician can arm the mic, say nothing, and disarm it,
 * and until this existed the resulting second of room tone went to Whisper, which does not
 * answer "I heard nothing" but invents a plausible sentence instead. Three seconds of pure
 * digital silence reliably comes back as "Thank you.", which then gets translated and read
 * aloud to the patient as a turn nobody took.
 *
 * Same dBFS framing as the ambient worklet (`vad-processor.js`) so the two paths agree on
 * what silence is, but with a fixed absolute threshold rather than an adaptive noise floor:
 * there is nothing to adapt to in a clip this short, and a deliberate press into a mic the
 * clinician is holding is far louder than the ambient case has to cope with.
 *
 * Frames are counted, not required to be consecutive — a real word has stop-consonant gaps.
 */
function voicedMsOf(buffer: AudioBuffer): number {
  const pcm = buffer.getChannelData(0)
  const frame = Math.max(1, Math.round((VOICED_FRAME_MS / 1000) * buffer.sampleRate))
  let voiced = 0
  for (let start = 0; start + frame <= pcm.length; start += frame) {
    let sum = 0
    for (let i = start; i < start + frame; i++) sum += pcm[i] * pcm[i]
    // 1e-9 floors the log so a digitally silent frame reads ~-180dB, not -Infinity.
    if (20 * Math.log10(Math.sqrt(sum / frame) + 1e-9) > VOICED_MIN_DB) voiced++
  }
  return (voiced * frame * 1000) / buffer.sampleRate
}

// Downmix + encode a decoded AudioBuffer to the same WAV as above. Only ever fed a buffer
// straight out of `decodeToMono16k`, i.e. already 1 channel at STT_SAMPLE_RATE — the
// averaging loop is kept for exactness (it is a no-op division by 1 in the mono case) and so
// the function stays correct if it is ever handed a multi-channel buffer.
function encodeWav(buffer: AudioBuffer): Blob {
  const len = buffer.length
  const mono = new Float32Array(len)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < len; i++) mono[i] += data[i] / buffer.numberOfChannels
  }
  return pcmToWav16k(mono)
}

/**
 * Upload one clip to the server for transcription. Factored out of the dictation recorder so
 * the ambient capture path reuses the exact same request rather than a near-copy of it.
 *
 * `opts.format` names the container (defaults to `wav`, what `pcmToWav16k` produces); the
 * dictation path passes the MediaRecorder container when local decoding failed.
 *
 * `opts.detect` sets `detect=1`, which tells the server NOT to force a language on Whisper
 * and to report back whatever it detected — for ambient capture, where we genuinely do not
 * know who is speaking and asserting the wrong language yields confident nonsense rather
 * than an error. `lang` is still sent (the server ignores it under detect=1).
 *
 * `detectedLang` is nullable and IN PRACTICE ALWAYS NULL today: OpenRouter's Whisper endpoint
 * returns `{text}` only unless `response_format:'verbose_json'` is requested, which we have
 * deliberately not enabled. Treat a non-null value as a bonus; never build on it.
 */
export async function transcribeWav(
  clip: Blob,
  lang: Lang,
  opts: { detect?: boolean; format?: string; signal?: AbortSignal } = {},
): Promise<{ text: string; detectedLang: string | null }> {
  const { detect = false, format = 'wav', signal } = opts
  // Raw binary upload — no base64 inflation, no JSON envelope. Metadata rides in
  // query params; Content-Type keeps the audio/* family the server's raw parser wants.
  const res = await fetch(
    `/api/transcribe?format=${encodeURIComponent(format)}&lang=${encodeURIComponent(lang)}${detect ? '&detect=1' : ''}`,
    {
      method: 'POST',
      headers: { 'Content-Type': clip.type || 'audio/wav' },
      body: clip,
      signal,
    },
  )
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(body?.error || `Transcription failed (${res.status}).`)
  }
  const data = await res.json()
  const text = typeof data?.text === 'string' ? data.text.trim() : ''
  const detectedLang = typeof data?.detectedLang === 'string' && data.detectedLang ? data.detectedLang : null
  return { text, detectedLang }
}

/**
 * Toggle dictation. `toggle(lang)` starts recording on the first call and stops on the
 * next; on stop the clip is sent to the server, transcribed, and delivered through
 * `onTranscript(text)`. `listening` is true while recording, `transcribing` while the
 * server is working, and `error` holds a user-facing message when something fails.
 */
export function useSpeechInput(onTranscript: (text: string, audio?: TranscriptAudio) => void) {
  const [listening, setListening] = useState(false)
  const [transcribing, setTranscribing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const langRef = useRef<Lang>('en')
  const discardRef = useRef(false) // set when we stop without wanting a transcript
  const callbackRef = useRef(onTranscript)
  callbackRef.current = onTranscript

  const releaseStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }, [])

  const start = useCallback(
    async (lang: Lang) => {
      setError(null)
      langRef.current = lang
      discardRef.current = false
      chunksRef.current = []
      let stream: MediaStream
      try {
        // Same constraints as the ambient capture path — see MIC_CONSTRAINTS for why they
        // are `ideal` (a device that can't honour them still yields a usable mic).
        stream = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS })
      } catch {
        setError('Microphone blocked — allow mic access in your browser to dictate.')
        return
      }
      streamRef.current = stream
      const { mimeType } = pickMime()
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      recorderRef.current = recorder
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data)
      }
      // Red only means "capturing now" once the recorder truly starts.
      recorder.onstart = () => setListening(true)
      recorder.onstop = async () => {
        releaseStream()
        recorderRef.current = null
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        chunksRef.current = []
        if (discardRef.current || blob.size === 0) return
        setTranscribing(true)
        try {
          // Decode locally and re-encode to 16kHz mono WAV so Whisper gets a clean stream
          // from t=0 instead of the MediaRecorder WebM whose start its decoder drops.
          let format: string
          // `clip` is the exact blob we transcribe; we hand a URL of it back for replay.
          // `clipDuration` is derived from the decoded buffer (exact), 0 if decode failed.
          let clip: Blob = blob
          let clipDuration = 0
          // Voiced audio in the clip, or -1 when decoding failed and we cannot know.
          let voicedMs = -1
          try {
            const decoded = await decodeToMono16k(blob)
            clip = encodeWav(decoded)
            clipDuration = decoded.duration
            voicedMs = voicedMsOf(decoded)
            format = 'wav'
          } catch {
            // Fall back to the raw recording if local decoding isn't available.
            clip = blob
            format = pickMime().format
          }

          // Nothing was said. Return before the upload rather than after: it saves the round
          // trip, and more importantly it means no hallucinated sentence ever exists to be
          // filtered. Said out loud, because unlike a stray ambient segment this is a
          // deliberate press the clinician is waiting on.
          if (voicedMs >= 0 && voicedMs < MIN_DICTATION_VOICED_MS) {
            setError('Nothing was recorded — hold the mic, speak, then tap again.')
            return
          }

          // Dictation knows who is speaking (the composer's source language), so no detect=1:
          // forcing the language is strictly better than letting Whisper guess.
          const { text } = await transcribeWav(clip, langRef.current, { format })
          // The energy gate above is the primary defence; this catches what survives it —
          // a clip with real speech in it that Whisper still resolved to a stock phrase.
          if (isGhostTranscript(text, { voicedMs: voicedMs >= 0 ? voicedMs : undefined })) {
            if (text) logGhost('dictation', text, { voicedMs, durationMs: clipDuration * 1000 })
            return
          }
          const audioUrl = URL.createObjectURL(clip)
          callbackRef.current(text, { audioUrl, audioStart: 0, audioEnd: clipDuration })
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Transcription failed.')
        } finally {
          setTranscribing(false)
        }
      }
      recorder.start()
    },
    [releaseStream],
  )

  const stop = useCallback(() => {
    setListening(false)
    recorderRef.current?.state !== 'inactive' && recorderRef.current?.stop()
  }, [])

  const toggle = useCallback(
    (lang: Lang) => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') stop()
      else void start(lang)
    },
    [start, stop],
  )

  // Stop recording and throw the clip away (no transcription) — used on submit so a
  // pending recording can't clobber the message being sent.
  const cancel = useCallback(() => {
    discardRef.current = true
    setListening(false)
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
    else releaseStream()
  }, [releaseStream])

  useEffect(
    () => () => {
      discardRef.current = true
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
      releaseStream()
    },
    [releaseStream],
  )

  return { toggle, cancel, listening, transcribing, error, supported: speechInputSupported }
}

export const speechOutputSupported = typeof window !== 'undefined' && typeof Audio !== 'undefined'

/*
 * ---------------------------------------------------------------------------------------
 * Playback: ONE <audio> element for the module's lifetime.
 *
 * Hands-free mode speaks a translation the moment it is translated — there is no user
 * gesture immediately before the utterance, so `new Audio().play()` is blocked outright by
 * Safari's and Chrome's autoplay policies and the whole experience silently produces
 * nothing. The escape hatch is per-element user activation: an element that was `.play()`ed
 * once inside a real gesture stays activated, and every later `src = ...; play()` on THAT
 * SAME ELEMENT is permitted. Safari in particular grants the exemption to the element, not
 * to the page or the origin — which is why this is a singleton rather than one element per
 * utterance, and why `unlockAudio()` must touch the very element `speak()` later plays.
 *
 * Consequence, and it is the behaviour ambient mode wants: two overlapping `speak()` calls
 * no longer produce two voices, the second supersedes the first. The superseded caller's
 * `onEnd` still fires exactly once (see `retireAttached`) so nobody is left waiting.
 * ---------------------------------------------------------------------------------------
 */

let ttsEl: HTMLAudioElement | null = null

function ttsElement(): HTMLAudioElement | null {
  if (!speechOutputSupported) return null
  if (!ttsEl) {
    ttsEl = new Audio()
    ttsEl.preload = 'auto'
  }
  return ttsEl
}

// 46-byte WAV: canonical header + a single zero sample @16kHz. Inaudible and ~instant, but a
// real decodable resource, so `play()` genuinely starts and the activation sticks. A data:
// URI (not an object URL) keeps it outside the object-URL ownership rules entirely.
const SILENT_WAV =
  'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQIAAAAAAA=='

let audioUnlocked = false
let unlockInFlight = false

/**
 * Mark the shared audio element (and the cue AudioContext) as user-activated. Call it from
 * *every* real user gesture — the mic button, the ambient toggle — it is idempotent, cheap
 * after the first success, and never throws or rejects into the caller.
 *
 * Returns void deliberately: there is nothing useful for a click handler to await, and a
 * promise here would invite an unhandled rejection at the call site. If the gesture didn't
 * count (nothing is unlocked yet), we simply stay locked and retry on the next one.
 */
export function unlockAudio(): void {
  try {
    // A cue/oscillator context created inside a gesture starts in the `running` state; one
    // created later starts `suspended`, so build it here as well as in playHoldCue().
    resumeCueContext()
    if (audioUnlocked || unlockInFlight) return
    const el = ttsElement()
    if (!el) return
    // Never clobber an utterance that is already playing: if we got here, that clip is
    // audible, which means the element is activated anyway.
    if (attachedFinish) {
      audioUnlocked = true
      return
    }
    unlockInFlight = true
    el.src = SILENT_WAV
    const p = el.play()
    const settle = (ok: boolean) => {
      unlockInFlight = false
      audioUnlocked = ok
    }
    if (p && typeof p.then === 'function') {
      p.then(() => settle(true)).catch(() => settle(false))
    } else {
      // Ancient browsers return undefined from play(); assume it worked.
      settle(true)
    }
  } catch {
    unlockInFlight = false
  }
}

// Fetch synthesized speech for `text`/`lang` from the server, returning the audio blob.
async function fetchTts(text: string, lang: Lang): Promise<Blob> {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, lang }),
  })
  if (!res.ok) throw new Error('TTS request failed')
  return res.blob()
}

// Bounded LRU cache of prefetched TTS clips: key -> object URL (Map insertion order is the
// recency order). Evicting an entry revokes its object URL so we never leak blobs. Cached
// URLs are owned by the cache — `speak()` plays them without revoking; only eviction revokes.
const TTS_CACHE_MAX = 8
const ttsCache = new Map<string, string>()
const ttsInflight = new Map<string, Promise<void>>()
const ttsKey = (text: string, lang: Lang) => `${lang} ${text.trim()}`

function evictTts() {
  while (ttsCache.size > TTS_CACHE_MAX) {
    const oldest = ttsCache.keys().next().value as string | undefined
    if (oldest === undefined) break
    const url = ttsCache.get(oldest)
    ttsCache.delete(oldest)
    if (url) URL.revokeObjectURL(url)
  }
}

// Look up a cached clip, refreshing its recency. Returns null on miss.
function getCachedTts(text: string, lang: Lang): string | null {
  const k = ttsKey(text, lang)
  const url = ttsCache.get(k)
  if (!url) return null
  ttsCache.delete(k)
  ttsCache.set(k, url)
  return url
}

/**
 * Warm the TTS cache for `text`/`lang` so a later `speak()` plays instantly. Fire-and-forget:
 * it dedupes against in-flight/cached entries and swallows every error — a failed prefetch
 * must never surface, and the on-demand `speak()` path still works.
 */
export function prefetchSpeech(text: string, lang: Lang) {
  if (!speechOutputSupported || !text.trim()) return
  const k = ttsKey(text, lang)
  if (ttsCache.has(k) || ttsInflight.has(k)) return
  const p = fetchTts(text, lang)
    .then((blob) => {
      // A concurrent prefetch may have populated the cache while we fetched.
      if (ttsCache.has(k)) return
      ttsCache.set(k, URL.createObjectURL(blob))
      evictTts()
    })
    .catch(() => {})
    .finally(() => {
      ttsInflight.delete(k)
    })
  ttsInflight.set(k, p)
}

/*
 * Bookkeeping for the single shared element. Exactly one `speak()` call "holds" it at a time.
 *
 *  - `speakGen`         monotonic ticket. A call whose ticket is no longer current has been
 *                       superseded and must not touch the element.
 *  - `attachedFinish`   the holder's once-only onEnd. Doubles as the identity check ("am I
 *                       still the holder?") in stop()/error handlers — comparing closures is
 *                       exact, whereas comparing generations races with reentrancy.
 *  - `attachedOwnedUrl` the holder's object URL IF the holder minted it (cache miss). Empty
 *                       when the clip came from the LRU: THOSE URLS BELONG TO THE CACHE and
 *                       are revoked by eviction alone. Revoking one here would leave a cache
 *                       entry pointing at a dead blob and the next hit would play silence.
 *  - `ttsActive`        we intend the element to be sounding TTS (vs. the silent unlock clip).
 */
let speakGen = 0
let attachedFinish: (() => void) | null = null
let attachedOwnedUrl = ''
let ttsActive = false

// Release the element from its current holder: settle that caller's onEnd exactly once and
// revoke its URL if it owned one. Called before the element is re-pointed at a new clip and
// by the stop path. Clearing the bookkeeping *before* invoking the callback matters: onEnd
// commonly calls back into speak()/stop(), which must see a consistent, unheld element.
function retireAttached() {
  const finishPrev = attachedFinish
  const ownedPrev = attachedOwnedUrl
  attachedFinish = null
  attachedOwnedUrl = ''
  ttsActive = false
  // Silence it here rather than relying on the caller re-pointing `src`: an unheld element
  // must never still be audible. The supersession path assigns a new `src` a moment later
  // anyway, but the paths that bail out in between (a reentrant speak(), a failed fetch)
  // would otherwise leave the retired clip talking over its own successor.
  try {
    ttsEl?.pause()
  } catch {
    /* pause() on an element that never loaded anything is a no-op, not an error worth raising */
  }
  if (ownedPrev) URL.revokeObjectURL(ownedPrev)
  finishPrev?.()
}

/**
 * Speak `text` aloud via the server's TTS (Gemini voice), replacing the browser's own
 * speech synthesis whose bundled French voices are poor. Returns a stop function.
 * `lang` is forwarded to the server so it can select a per-language voice. Consults the
 * prefetch cache first so a warmed clip plays with no network round-trip.
 *
 * Calls supersede one another (one shared element — see the block comment above): starting a
 * new utterance stops the current one, and the stopped caller's `onEnd` fires exactly once.
 * Autoplay-blocked unless `unlockAudio()` ran in an earlier user gesture; a blocked play
 * rejects and is reported the same way as any other failure — via `onEnd`.
 */
export function speak(text: string, lang: Lang, onEnd?: () => void) {
  const el = speechOutputSupported ? ttsElement() : null
  if (!el || !text.trim()) {
    onEnd?.()
    return () => {}
  }
  // Claim the element for this call *now*, at call time rather than at attach time, so a
  // second speak() issued while our TTS fetch is still in flight wins the race — the newest
  // request is always the one the clinician actually asked for.
  const gen = ++speakGen
  let ended = false
  const finish = () => {
    if (ended) return
    ended = true
    onEnd?.()
  }
  // Give up on this clip without touching a newer one: retire ourselves if we still hold the
  // element, otherwise just settle our own onEnd.
  const abandon = () => {
    if (attachedFinish === finish) retireAttached()
    else finish()
  }

  const attachAndPlay = async (url: string, owned: boolean) => {
    // Superseded (or stopped) while the fetch was in flight. We never touched the shared
    // element, so the only thing to clean up is a URL we minted ourselves — a cached URL
    // belongs to the LRU and revoking it here would break the next cache hit.
    if (gen !== speakGen) {
      if (owned) URL.revokeObjectURL(url)
      finish()
      return
    }
    // Take the element off the previous clip: this fires its caller's onEnd (exactly once)
    // and revokes its URL if that clip owned one. Note it can synchronously re-enter speak()
    // — App's onEnd is a setState — hence the second generation check right after.
    // Drop the outgoing clip's handlers first so its teardown (abort/emptied, and possibly an
    // error if its blob URL was still loading when we revoked it) can't be misread as a
    // failure of the clip we are about to start.
    el.onended = null
    el.onerror = null
    retireAttached()
    if (gen !== speakGen) {
      if (owned) URL.revokeObjectURL(url)
      finish()
      return
    }
    attachedOwnedUrl = owned ? url : ''
    attachedFinish = finish
    el.onended = abandon
    el.onerror = abandon
    el.src = url
    ttsActive = true
    await el.play()
  }

  const cached = getCachedTts(text, lang)
  if (cached) {
    attachAndPlay(cached, false).catch(abandon)
  } else {
    fetchTts(text, lang)
      .then((blob) => attachAndPlay(URL.createObjectURL(blob), true))
      .catch(abandon)
  }

  // Stop function. Safe to call late, twice, or on a clip that has already been superseded:
  // in every case the caller's onEnd fires exactly once and a *newer* clip is left playing.
  return () => {
    // Only invalidate the generation if we still own it — bumping it while a newer clip is
    // mid-fetch would silently cancel that newer clip.
    if (gen === speakGen) speakGen++
    if (attachedFinish === finish) {
      el.onended = null
      el.onerror = null
      retireAttached() // pauses the element, revokes our URL if we minted one, fires onEnd
    } else {
      finish()
    }
  }
}

/*
 * Audio this module does not own but which still comes out of the same speaker — currently
 * the recorded-clip replay in MessageBubble, a plain <audio controls> element.
 *
 * The VAD gate has to cover *all* loudspeaker output, not just TTS. A clinician replaying a
 * clip to check what was dictated would otherwise have that audio captured and translated as
 * a brand-new turn, which is the same feedback loop `isSpeaking()` exists to prevent, entering
 * through a door TTS never uses.
 *
 * A counter rather than a boolean: two elements can overlap, and the last one to stop must not
 * clear a gate the other still needs. Callers must pair every true with a false — the `finally`
 * of a React effect cleanup is the right home.
 */
let externalOutputs = 0
export function setExternalOutputActive(on: boolean): void {
  externalOutputs = Math.max(0, externalOutputs + (on ? 1 : -1))
}

/**
 * True while anything we control is emitting sound. The VAD gates on this: browser AEC
 * (see MIC_CONSTRAINTS) is not reliable enough to stop our own voice re-triggering capture,
 * so downstream code stays deaf while we speak.
 *
 * Read off the element rather than a flag alone, so it also goes false when playback is
 * paused or ended by anything we didn't route through here. `ttsActive` covers the inverse
 * gap: the element is also used for the silent unlock clip, which is not speech.
 */
export function isSpeaking(): boolean {
  if (externalOutputs > 0) return true
  const el = ttsEl
  return !!el && ttsActive && !el.paused && !el.ended
}

/*
 * ---------------------------------------------------------------------------------------
 * Hold cue.
 *
 * Ambient mode speaks a translation as soon as it is translated — before verification has
 * finished. When the judge then scores it under CONFIDENCE_THRESHOLD, the clinician has
 * already said the words out loud and needs to know, immediately, that the thing they just
 * heard is flagged. Hence: audible, unmissable, but emphatically not an alarm — a startled
 * clinician in front of a patient is its own harm.
 *
 * Synthesized rather than shipped as an asset: no binary in the repo, no new dependency, no
 * extra request on a device that may be on clinic wifi.
 * ---------------------------------------------------------------------------------------
 */

let cueCtx: AudioContext | null = null

// Build (once) and un-suspend the cue context. Called from unlockAudio() so the context is
// created inside a user gesture — one created outside a gesture starts `suspended` and the
// first cue would be swallowed. Never throws.
function resumeCueContext(): AudioContext | null {
  try {
    const AC = typeof window !== 'undefined' ? window.AudioContext || (window as any).webkitAudioContext : null
    if (!AC) return null
    if (!cueCtx) cueCtx = new AC()
    if (cueCtx.state === 'suspended') void cueCtx.resume().catch(() => {})
    return cueCtx
  } catch {
    return null
  }
}

/**
 * A short, quiet two-note cue meaning "the utterance you just heard is flagged". Two soft
 * sine tones falling 880 -> 660Hz: falling reads as "hold on", not "emergency"; sine has no
 * harmonics so it can't be mistaken for a beep from the OS. ~220ms total, peak gain 0.09.
 *
 * Every gain change is ramped (~12ms attack, ~50ms release, and a dip between the notes):
 * stepping a GainNode discontinuously produces an audible click, which sounds like a fault
 * rather than a cue. Sine at 660-880Hz also sits clear of the TTS voice's fundamental, so it
 * never reads as part of the spoken sentence.
 *
 * Never throws; a no-op where Web Audio is unavailable.
 */
export function playHoldCue(): void {
  try {
    const ctx = resumeCueContext()
    if (!ctx) return
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(880, t)
    osc.frequency.setValueAtTime(660, t + 0.1)
    // Envelope: silence -> note 1 -> dip (separates the notes) -> note 2 -> silence.
    // linearRamp throughout: exponentialRamp cannot target 0, and the tiny non-zero floor it
    // needs instead leaves a faint tail.
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(0.09, t + 0.012)
    gain.gain.linearRampToValueAtTime(0.09, t + 0.08)
    gain.gain.linearRampToValueAtTime(0.02, t + 0.1)
    gain.gain.linearRampToValueAtTime(0.09, t + 0.115)
    gain.gain.linearRampToValueAtTime(0.09, t + 0.17)
    gain.gain.linearRampToValueAtTime(0, t + 0.22)
    osc.connect(gain).connect(ctx.destination)
    osc.start(t)
    osc.stop(t + 0.23)
    // Nodes are single-use; drop the graph edge once it has rung so nothing accumulates.
    osc.onended = () => {
      try {
        osc.disconnect()
        gain.disconnect()
      } catch {
        /* already torn down */
      }
    }
  } catch {
    /* a cue that fails is never worth breaking the caller for */
  }
}
