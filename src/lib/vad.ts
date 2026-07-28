/**
 * Main-thread wrapper around `vad-processor.js`.
 *
 * Deliberately policy-free: it wires the audio graph, forwards messages, and tears down.
 * Every decision about what counts as speech lives in the worklet (on the render thread,
 * where the samples are); every decision about what to *do* with a segment lives in the
 * ambient controller above this. Keeping this layer dumb is what makes the VAD testable in
 * isolation — see `vad-debug.md`.
 */

/**
 * The tuning constants, in one place, passed to the worklet as `processorOptions`.
 *
 * **All of these are defensible guesses, none is validated against a real clinic.** A room
 * with suction, ventilation, a crying child or a conversation through a shared wall will
 * break at least one assumption. `vad-debug.md` documents which knob to turn for a room
 * that is too trigger-happy versus one that is too deaf; expect to retune.
 */
export const VAD_TUNING = {
  /** Analysis frame. Sample count is derived from the context rate, never hardcoded. */
  FRAME_MS: 20,
  /** Measure the room before making any speech decision. */
  CALIBRATION_MS: 300,
  /** Asymmetric floor tracking: follow a quieting room fast, creep upward slowly. */
  NOISE_ADAPT_DOWN: 0.25,
  NOISE_ADAPT_UP: 0.0035,
  /** The upper clamp stops a slammed door from raising the floor above normal speech. */
  NOISE_FLOOR_MIN_DB: -75,
  NOISE_FLOOR_MAX_DB: -35,
  /** Hysteresis. The 4dB gap between them is what stops flapping at the tail of a word. */
  ENTER_MARGIN_DB: 10,
  EXIT_MARGIN_DB: 6,
  /** Absolute threshold floor: in a silent room the noise floor collapses and a fan
   *  becomes "12dB above floor". Nothing quieter than this is a person in the room. */
  ABS_MIN_DB: -55,
  /** Onset test, evaluated as a sliding N-of-M window (13-of-20 at these defaults) rather
   *  than N consecutive frames — speech has stop-consonant gaps. Rejects cough/door/keyboard. */
  MIN_SPEECH_MS: 250,
  SPEECH_WINDOW_MS: 400,
  /**
   * End of utterance.
   *
   * This used to be the single biggest term in the perceived latency budget, which is why it
   * was set aggressively short. It no longer is: translation now starts the moment a segment
   * is transcribed and runs concurrently with every other turn (see `ambient.ts`), so a longer
   * window costs a little time-to-first-word and buys back the thing clinicians actually
   * noticed — being cut off mid-sentence at a natural pause. A patient describing a symptom
   * pauses to think far longer than 900ms, and a truncated utterance is not merely slower, it
   * is a *different sentence*, translated without its second half.
   */
  SILENCE_HANGOVER_MS: 1400,
  /** Consecutive voiced frames needed to cancel an in-progress hangover (lip smack guard). */
  RESUME_FRAMES: 3,
  /** Confirmation is late by construction; without pre-roll the first phoneme is always gone. */
  PREROLL_MS: 300,
  TAIL_MS: 200,
  /** Drop "hmm" in the worklet, before any thread hop or network cost. */
  MIN_VOICED_MS: 400,
  /** Force-cut and re-arm; audio is split, never dropped. */
  HARD_MAX_MS: 20000,
  /** Must exceed HARD_MAX + PREROLL + TAIL. 21.5s x 48kHz x 4B = 4.1MB. */
  RING_MS: 21500,
  /** Level messages are throttled to every 5 frames (100ms) — UI meter only. */
  LEVEL_EVERY_FRAMES: 5,
}

export interface VadSegment {
  pcm: Float32Array
  sampleRate: number
  durationMs: number
  voicedMs: number
  reason: string
}

export interface VadHandle {
  /**
   * Hard-mute the detector while our own TTS plays. While gated every frame classifies as
   * silence *and the noise-floor tracker freezes* — without the freeze, playback drags the
   * floor up and the mic is effectively deaf for seconds after the clip ends.
   *
   * The caller must guard this with a generation counter: a stale `onEnd` from a superseded
   * playback releasing the gate 250ms into the *next* clip is exactly the hole the feedback
   * loop gets through.
   */
  setGate(on: boolean): void
  /** Drop any in-progress utterance and re-run calibration (e.g. after a device change). */
  reset(): void
  destroy(): void
}

export interface VadHandlers {
  onReady?(sampleRate: number): void
  onCalibrated?(noiseFloorDb: number): void
  /** Every 100ms. `speaking` is the authoritative in-speech state for the UI (see below). */
  onLevel?(db: number, floorDb: number, speaking: boolean): void
  /**
   * A *hint*, not a promise. Segments below `MIN_VOICED_MS` are dropped inside the worklet,
   * so a cough can produce an `onSpeechStart` with no matching `onSpeechEnd` — anything that
   * latches on this alone will sit on "speech" forever. Drive UI state from `onLevel`'s
   * `speaking` flag and use this only for things that are safe to fire spuriously.
   */
  onSpeechStart?(): void
  onSpeechEnd?(seg: VadSegment): void
}

/**
 * Ambient mode is offered only where this is true. There is deliberately **no AnalyserNode
 * fallback**: a main-thread polling loop stops on a hidden tab and can't reconstruct
 * pre-roll, so it would be a different and worse detector wearing the same UI. Tap-to-talk
 * is already the fallback, and two VAD implementations is one too many to keep honest.
 */
export const vadSupported = ((): boolean => {
  if (typeof AudioWorkletNode === 'undefined' || typeof AudioContext === 'undefined') return false
  // `in` rather than reading `AudioContext.prototype.audioWorklet`: WebIDL attribute getters
  // brand-check their receiver, so reading it off the bare prototype throws "Illegal
  // invocation" in Chromium — a feature test that crashes on the browsers it should pass.
  try {
    return 'audioWorklet' in AudioContext.prototype
  } catch {
    return false
  }
})()

type WorkletMessage =
  | { type: 'ready'; sampleRate: number }
  | { type: 'calibrated'; noiseFloorDb: number }
  | { type: 'level'; db: number; floorDb: number; speaking: boolean }
  | { type: 'speech_start'; at: number }
  | {
      type: 'speech_end'
      pcm: ArrayBuffer
      sampleRate: number
      durationMs: number
      voicedMs: number
      reason: string
    }

/**
 * Attach the VAD to `stream` on `ctx`. The caller owns both: `destroy()` unhooks the graph
 * but never stops the tracks or closes the context, because pausing ambient mode must keep
 * the track live (resuming is then instant and re-prompts nobody).
 */
export async function createVad(
  stream: MediaStream,
  ctx: AudioContext,
  handlers: VadHandlers,
): Promise<VadHandle> {
  // `new URL(..., import.meta.url)` is what makes Vite emit the worklet as its own asset and
  // rewrite this to the hashed URL; a bare string path would 404 in a production build.
  await ctx.audioWorklet.addModule(new URL('./vad-processor.js', import.meta.url))

  const node = new AudioWorkletNode(ctx, 'vad-processor', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: { ...VAD_TUNING },
  })

  const source = ctx.createMediaStreamSource(stream)
  // Zero-gain sink to `destination`. The worklet emits nothing, so this connection is
  // inaudible — but some browsers won't pull a node whose output terminates nowhere, and a
  // VAD that stops being scheduled looks exactly like a room that went quiet. Cheap insurance.
  const sink = ctx.createGain()
  sink.gain.value = 0
  source.connect(node)
  node.connect(sink)
  sink.connect(ctx.destination)

  const onMessage = (e: MessageEvent<WorkletMessage>) => {
    const msg = e.data
    switch (msg.type) {
      case 'ready':
        handlers.onReady?.(msg.sampleRate)
        break
      case 'calibrated':
        handlers.onCalibrated?.(msg.noiseFloorDb)
        break
      case 'level':
        handlers.onLevel?.(msg.db, msg.floorDb, msg.speaking)
        break
      case 'speech_start':
        handlers.onSpeechStart?.()
        break
      case 'speech_end':
        handlers.onSpeechEnd?.({
          pcm: new Float32Array(msg.pcm), // a view on the transferred buffer, no copy
          sampleRate: msg.sampleRate,
          durationMs: msg.durationMs,
          voicedMs: msg.voicedMs,
          reason: msg.reason,
        })
        break
    }
  }

  node.port.addEventListener('message', onMessage)
  node.port.start() // required with addEventListener; the `onmessage` setter would imply it

  let destroyed = false
  return {
    setGate(on: boolean) {
      if (!destroyed) node.port.postMessage({ type: 'gate', on })
    },
    reset() {
      if (!destroyed) node.port.postMessage({ type: 'reset' })
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      node.port.removeEventListener('message', onMessage)
      node.port.close()
      source.disconnect()
      node.disconnect()
      sink.disconnect()
    },
  }
}
