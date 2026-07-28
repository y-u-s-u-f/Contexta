/**
 * Ambient voice-activity detection, running on the audio render thread.
 *
 * Plain JS on purpose: an AudioWorklet module is fetched and evaluated by the browser's
 * audio thread at runtime, not bundled through the normal import graph, so it must be
 * shippable as-is. (`tsconfig.json` has no `allowJs`, so this file is invisible to `tsc`
 * — every contract it has with `vad.ts` is by convention, which is why the message
 * protocol is spelled out below rather than inferred from types.)
 *
 * Why a worklet and not an AnalyserNode polled from the main thread: `requestAnimationFrame`
 * stops entirely on a hidden tab and `setInterval` throttles to ~1Hz, so a clinician who
 * tabs to the EMR would silently stop the endpointer while the UI still reads "listening".
 * A worklet runs at a fixed 128-sample quantum and is never throttled. It also owns the
 * ring buffer, so exactly one message per utterance crosses the thread boundary and the
 * PCM is transferred rather than copied.
 *
 * Everything here works in dBFS. Linear RMS thresholds are meaningless across devices —
 * the same voice at the same distance lands two orders of magnitude apart depending on
 * the mic's gain, whereas "10dB above the room's own noise" is stable.
 *
 * ── Message protocol ────────────────────────────────────────────────────────────────
 * worklet -> main:
 *   { type: 'ready',      sampleRate }
 *   { type: 'calibrated', noiseFloorDb }
 *   { type: 'level',      db, floorDb, speaking }   // every LEVEL_EVERY_FRAMES; UI meter only
 *   { type: 'speech_start', at }                    // ctx currentTime, seconds
 *   { type: 'speech_end', pcm, sampleRate, durationMs, voicedMs,
 *                         reason: 'silence' | 'maxlen' | 'gate' }
 *                                          // pcm is an ArrayBuffer, TRANSFERRED (zero-copy),
 *                                          // sliced [start - PREROLL, end + TAIL] from the ring
 * main -> worklet:
 *   { type: 'gate', on: boolean }                   // true while our own TTS is playing
 *   { type: 'reset' }
 */

// Defaults only. `vad.ts` owns the real numbers and passes them through
// `processorOptions`; these exist so the worklet is runnable standalone in a scratch page.
// See `vad-debug.md` for what to turn when a room is too trigger-happy or too deaf.
const DEFAULTS = {
  FRAME_MS: 20,
  CALIBRATION_MS: 300,
  NOISE_ADAPT_DOWN: 0.25,
  NOISE_ADAPT_UP: 0.0035,
  NOISE_FLOOR_MIN_DB: -75,
  NOISE_FLOOR_MAX_DB: -35,
  ENTER_MARGIN_DB: 10,
  EXIT_MARGIN_DB: 6,
  ABS_MIN_DB: -55,
  MIN_SPEECH_MS: 250,
  SPEECH_WINDOW_MS: 400,
  SILENCE_HANGOVER_MS: 900,
  RESUME_FRAMES: 3,
  PREROLL_MS: 300,
  TAIL_MS: 200,
  MIN_VOICED_MS: 400,
  HARD_MAX_MS: 20000,
  RING_MS: 21500,
  LEVEL_EVERY_FRAMES: 5,
}

// Floor for the log so a digitally silent frame yields ~-180dB instead of -Infinity.
const EPS = 1e-9

class VadProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    const C = { ...DEFAULTS, ...((options && options.processorOptions) || {}) }
    this.C = C

    const ms = (v) => Math.max(1, Math.round((v / 1000) * sampleRate))

    // Frame size is derived, never hardcoded: `sampleRate` is whatever the OS handed the
    // AudioContext (44.1k on a lot of Windows hardware, 48k elsewhere), so a literal 960
    // would silently change the frame duration — and every ms-denominated constant with it.
    this.frameSamples = ms(C.FRAME_MS)
    this.frameMs = (this.frameSamples / sampleRate) * 1000
    this.prerollSamples = ms(C.PREROLL_MS)
    this.tailSamples = ms(C.TAIL_MS)
    this.hardMaxSamples = ms(C.HARD_MAX_MS)

    // 21.5s at 48kHz x 4 bytes = 4.1MB. Trivial next to holding a MediaStream open, and it
    // is what makes pre-roll possible at all: by the time we are confident someone is
    // speaking, the first phoneme is already several hundred ms in the past.
    this.ringLen = ms(C.RING_MS)
    this.ring = new Float32Array(this.ringLen)
    this.written = 0 // absolute sample count; ring index is `written % ringLen`
    this.framePos = 0 // absolute index of the next unprocessed frame boundary

    // Sliding-window speech onset. MIN_SPEECH_MS is evaluated as N-of-M frames rather than
    // N consecutive: real speech has stop-consonant gaps (the closure in "hospital" is a
    // genuine 40-80ms of near-silence), so a consecutive-frames rule either rejects normal
    // speech or has to be set so low it accepts a cough. At the defaults this is 13-of-20.
    this.windowFrames = Math.max(1, Math.round(C.SPEECH_WINDOW_MS / this.frameMs))
    this.minSpeechFrames = Math.max(1, Math.ceil(C.MIN_SPEECH_MS / this.frameMs))
    this.hangoverFrames = Math.max(1, Math.round(C.SILENCE_HANGOVER_MS / this.frameMs))
    this.calibFrames = Math.max(1, Math.round(C.CALIBRATION_MS / this.frameMs))

    this.winVoiced = new Uint8Array(this.windowFrames)
    this.winStart = new Float64Array(this.windowFrames) // absolute sample index of each frame
    this.winIdx = 0
    this.winCount = 0 // number of voiced entries currently in the window

    this.gated = false
    // Absolute sample index at which the TTS gate was last released. Pre-roll is clamped to
    // it so a segment starting just after playback ends cannot reach back into audio that is
    // our own voice leaking through imperfect AEC.
    this.gateReleasedAt = 0

    this.reset()
    this.port.onmessage = (e) => this.onMessage(e.data)
    this.port.postMessage({ type: 'ready', sampleRate })
  }

  reset() {
    this.calibrating = true
    this.calibCount = 0
    this.calibSum = 0
    this.noiseFloorDb = this.C.NOISE_FLOOR_MIN_DB
    this.inSpeech = false
    this.speechStart = 0
    this.lastVoicedEnd = 0
    this.voicedFrames = 0
    this.silentFrames = 0
    this.voicedRun = 0
    this.frameCount = 0
    this.winVoiced.fill(0)
    this.winCount = 0
    this.winIdx = 0
  }

  onMessage(msg) {
    if (!msg) return
    if (msg.type === 'gate') {
      const on = !!msg.on
      if (on === this.gated) return
      this.gated = on
      if (on) {
        // Flush whatever was in flight before muting. The alternative — dropping it — loses
        // a real utterance whenever the clinician starts talking over the end of playback.
        if (this.inSpeech) this.endSpeech('gate', this.lastVoicedEnd + this.tailSamples)
        this.clearOnset()
      } else {
        this.gateReleasedAt = this.written
        this.clearOnset()
      }
    } else if (msg.type === 'reset') {
      this.reset()
    }
  }

  clearOnset() {
    this.winVoiced.fill(0)
    this.winCount = 0
    this.winIdx = 0
    this.voicedRun = 0
  }

  // Enter/exit thresholds in dBFS.
  //
  // ABS_MIN_DB is a floor on the *threshold*, not on the floor estimate: in a genuinely
  // quiet room the noise floor collapses toward -75dB, at which point a laptop fan sitting
  // 12dB above it would classify as speech. Nothing below -55dBFS is a person talking into
  // a mic in the same room.
  //
  // The hysteresis gap is preserved after clamping (`enter - 4dB`) rather than clamping
  // both margins independently. Clamping both would collapse enter and exit onto the same
  // value in a quiet room, and the endpointer would flap on every syllable boundary.
  enterDb() {
    return Math.max(this.noiseFloorDb + this.C.ENTER_MARGIN_DB, this.C.ABS_MIN_DB)
  }

  exitDb() {
    return this.enterDb() - (this.C.ENTER_MARGIN_DB - this.C.EXIT_MARGIN_DB)
  }

  adaptFloor(db) {
    // Rule 1, fatal to omit: freeze *upward* adaptation while inSpeech. A ten-second
    // explanation is a continuous stream of frames well above the floor; let those pull the
    // floor up and it climbs into the speech level, the exit threshold climbs with it, and
    // the endpointer never fires. That is the classic energy-VAD failure mode, and it
    // presents as "it recorded for the whole visit and never sent anything".
    //
    // Rule 2, also fatal: while the TTS gate is engaged the mic is hearing us, not the room.
    // Adapting to our own playback leaves the floor 20dB too high once playback stops, so
    // the patient's reply lands below threshold and the app goes deaf right after speaking.
    // (`process()` never calls this while gated; the guard is here as belt and braces.)
    if (this.gated) return
    const a = db < this.noiseFloorDb ? this.C.NOISE_ADAPT_DOWN : this.inSpeech ? 0 : this.C.NOISE_ADAPT_UP
    if (a === 0) return
    // Asymmetric by design: follow a room that goes quiet quickly (a closing door, a stopped
    // suction unit) but creep upward slowly, so a single loud transient can't desensitise us.
    const next = this.noiseFloorDb + a * (db - this.noiseFloorDb)
    this.noiseFloorDb = Math.min(
      this.C.NOISE_FLOOR_MAX_DB,
      Math.max(this.C.NOISE_FLOOR_MIN_DB, next),
    )
  }

  /** Copy `[start, end)` out of the ring into a fresh Float32Array (never a view on it). */
  slice(start, end) {
    const len = end - start
    const out = new Float32Array(len)
    const ri = ((start % this.ringLen) + this.ringLen) % this.ringLen
    const first = Math.min(len, this.ringLen - ri)
    out.set(this.ring.subarray(ri, ri + first), 0)
    if (first < len) out.set(this.ring.subarray(0, len - first), first)
    return out
  }

  endSpeech(reason, endSample) {
    const voicedMs = this.voicedFrames * this.frameMs
    const wasInSpeech = this.inSpeech
    this.inSpeech = false
    this.voicedFrames = 0
    this.silentFrames = 0
    this.voicedRun = 0
    this.clearOnset()
    if (!wasInSpeech) return

    // Segments below MIN_VOICED_MS die here, in the worklet: a throat-clear or a "hm" that
    // cleared the onset window is not worth a thread hop, a resample, an upload and a
    // Whisper call — and Whisper hallucinates confidently on sub-second noise.
    if (voicedMs < this.C.MIN_VOICED_MS) return

    let start = this.speechStart - this.prerollSamples
    // Clamp: never before the gate release, never older than the ring, never negative.
    start = Math.max(start, this.gateReleasedAt, this.written - this.ringLen, 0)
    const end = Math.min(endSample, this.written)
    if (end <= start) return

    const pcm = this.slice(start, end)
    const durationMs = ((end - start) / sampleRate) * 1000
    this.port.postMessage(
      { type: 'speech_end', pcm: pcm.buffer, sampleRate, durationMs, voicedMs, reason },
      [pcm.buffer], // transferred: zero-copy, and the worklet's reference is neutered
    )
  }

  /** One 20ms frame, already resident in the ring at `[from, from + frameSamples)`. */
  handleFrame(from) {
    const end = from + this.frameSamples
    let sum = 0
    const ri = ((from % this.ringLen) + this.ringLen) % this.ringLen
    for (let i = 0; i < this.frameSamples; i++) {
      const s = this.ring[(ri + i) % this.ringLen]
      sum += s * s
    }
    const db = 20 * Math.log10(Math.sqrt(sum / this.frameSamples) + EPS)
    this.frameCount++

    // UI meter only — nothing downstream may make a decision from this. Throttled to 100ms
    // because the alternative is 50 structured-clone messages per second feeding a React
    // render, for a bar nobody reads that closely. Posted on every path, including during
    // calibration and while gated, so the debug visualizer never has a blind stretch.
    //
    // `speaking` here is the authoritative in-speech state for the UI. `speech_start` is a
    // hint that may never be followed by a `speech_end`: sub-MIN_VOICED_MS segments are
    // dropped silently in `endSpeech`, so anything latching purely on `speech_start` would
    // sit on "speech" forever after a cough.
    if (this.frameCount % this.C.LEVEL_EVERY_FRAMES === 0) {
      this.port.postMessage({
        type: 'level',
        db,
        floorDb: this.noiseFloorDb,
        speaking: this.inSpeech && !this.gated,
      })
    }

    if (this.calibrating) {
      // Measure the room before making any speech decision. 300ms is short enough that
      // arming feels instant and long enough to average out one HVAC cycle; if someone is
      // already talking when ambient mode arms, the MIN/MAX clamps keep the damage bounded.
      this.calibSum += db
      if (++this.calibCount >= this.calibFrames) {
        this.noiseFloorDb = Math.min(
          this.C.NOISE_FLOOR_MAX_DB,
          Math.max(this.C.NOISE_FLOOR_MIN_DB, this.calibSum / this.calibCount),
        )
        this.calibrating = false
        this.port.postMessage({ type: 'calibrated', noiseFloorDb: this.noiseFloorDb })
      }
      return
    }

    // While gated every frame is silence by fiat and the floor tracker is frozen. This is
    // the primary defence against transcribing our own TTS: browser AEC only cancels audio
    // the browser itself rendered to a matching device, so a Bluetooth or external speaker
    // defeats it entirely. Assume the echo leaks and refuse to listen instead.
    if (this.gated) return

    this.adaptFloor(db)

    if (!this.inSpeech) {
      const voiced = db > this.enterDb()
      // Ring-buffer the onset window, keeping a running count so the N-of-M test is O(1).
      this.winCount += (voiced ? 1 : 0) - this.winVoiced[this.winIdx]
      this.winVoiced[this.winIdx] = voiced ? 1 : 0
      this.winStart[this.winIdx] = from
      this.winIdx = (this.winIdx + 1) % this.windowFrames

      if (this.winCount >= this.minSpeechFrames) {
        // Onset is confirmed *late* by construction — up to a whole window after the person
        // actually started. Back-date the segment to the earliest voiced frame still in the
        // window, then PREROLL_MS on top of that, or the first word is clipped every time.
        let earliest = from
        for (let i = 0; i < this.windowFrames; i++) {
          if (this.winVoiced[i] && this.winStart[i] < earliest) earliest = this.winStart[i]
        }
        this.inSpeech = true
        this.speechStart = earliest
        this.lastVoicedEnd = end
        this.voicedFrames = this.winCount
        this.silentFrames = 0
        this.voicedRun = 0
        this.clearOnset()
        this.port.postMessage({ type: 'speech_start', at: currentTime })
      }
    } else {
      if (db > this.exitDb()) {
        this.voicedFrames++
        this.lastVoicedEnd = end
        // RESUME_FRAMES: a single voiced frame must not reset an 800ms-old hangover. A lip
        // smack, a chair creak or the patient's "mm" while the clinician thinks would
        // otherwise hold the segment open indefinitely.
        if (++this.voicedRun >= this.C.RESUME_FRAMES) this.silentFrames = 0
      } else {
        this.voicedRun = 0
        this.silentFrames++
      }

      if (end - this.speechStart >= this.hardMaxSamples) {
        // Force-cut at HARD_MAX and re-arm on the very next sample. Never drop audio: a
        // clinician mid-explanation is exactly when the content matters most, so the segment
        // is split rather than truncated. The second half re-applies PREROLL_MS, which makes
        // the two clips overlap by 300ms — deliberate, so a word straddling the cut survives
        // in at least one of them instead of being halved into nonsense in both.
        this.endSpeech('maxlen', end)
        this.inSpeech = true
        this.speechStart = end
        this.lastVoicedEnd = end
        this.voicedFrames = 0
        this.silentFrames = 0
        this.voicedRun = 0
      } else if (this.silentFrames >= this.hangoverFrames) {
        // End of utterance. The slice stops TAIL_MS after the last voiced frame, not after
        // the full hangover — otherwise every clip carries ~900ms of trailing room tone,
        // which is both wasted upload and prime material for a Whisper hallucination.
        this.endSpeech('silence', this.lastVoicedEnd + this.tailSamples)
      }
    }
  }

  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0) return true
    const channels = input.length
    const n = input[0] ? input[0].length : 0
    if (n === 0) return true

    // We ask for mono via `channelCount: 1, channelCountMode: 'explicit'`, but a
    // getUserMedia track whose constraints were only advisory can still arrive as stereo on
    // some Android and Bluetooth stacks. Averaging is cheap; assuming input[0] and getting a
    // half-amplitude single channel is a 6dB error straight into the threshold maths.
    const base = this.written % this.ringLen
    if (channels === 1) {
      const ch = input[0]
      for (let i = 0; i < n; i++) this.ring[(base + i) % this.ringLen] = ch[i]
    } else {
      for (let i = 0; i < n; i++) {
        let s = 0
        for (let c = 0; c < channels; c++) {
          const ch = input[c]
          s += ch && ch.length === n ? ch[i] : 0
        }
        this.ring[(base + i) % this.ringLen] = s / channels
      }
    }
    this.written += n

    // The render quantum (128) and the frame size (960 at 48kHz) are unrelated, so frames
    // are drained on their own boundaries rather than one-per-process call.
    while (this.written - this.framePos >= this.frameSamples) {
      this.handleFrame(this.framePos)
      this.framePos += this.frameSamples
    }
    return true
  }
}

registerProcessor('vad-processor', VadProcessor)
