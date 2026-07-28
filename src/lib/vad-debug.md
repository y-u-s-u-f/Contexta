# Tuning the ambient VAD

Every constant in `VAD_TUNING` (`src/lib/vad.ts`) is a defensible guess. **None has been
validated against a real clinic.** Suction, ventilation, a crying child and a conversation
through a shared wall will each break at least one assumption, and the failure modes are
asymmetric: a too-deaf detector loses a patient's answer silently, a too-eager one floods
the pipeline with door slams. Expect to retune, and retune against **recordings of the
actual room**, not against yourself saying "testing, one two" at a laptop.

This file is the shortest path from "it feels wrong" to "I changed the right number".

---

## Exercising the VAD standalone

`createVad` only needs a `MediaStream` and an `AudioContext` — it has no React dependency
and no dependency on the ambient controller. Drop this into a scratch component (or paste
the body into a `useEffect`) and you get a live plot of level, floor and thresholds with
the state machine's decisions overlaid.

```tsx
import { useEffect, useRef, useState } from 'react'
import { createVad, vadSupported, VAD_TUNING, type VadHandle } from './lib/vad'

export default function VadDebug() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const vadRef = useRef<VadHandle | null>(null)
  const [state, setState] = useState('idle')
  const [floor, setFloor] = useState(-75)
  const [segs, setSegs] = useState<string[]>([])

  useEffect(() => {
    if (!vadSupported) return setState('unsupported')
    let ctx: AudioContext | null = null
    let stream: MediaStream | null = null
    let dead = false

    // History of [db, floorDb] pairs, one per 100ms level message (~30s at 300 samples).
    const hist: Array<[number, number]> = []

    ;(async () => {
      // These constraints matter for tuning as much as for production. AGC OFF above all:
      // it pumps gain up during silence and down during loud speech, which is precisely the
      // signal the noise floor is trying to measure. With AGC on you are tuning the
      // browser's compressor, not the room.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false, channelCount: 1 },
      })
      ctx = new AudioContext()
      await ctx.resume()
      if (dead) return

      vadRef.current = await createVad(stream, ctx, {
        onReady: (sr) => console.log('[vad] ready @', sr, 'Hz — frame =', Math.round(sr * VAD_TUNING.FRAME_MS / 1000), 'samples'),
        onCalibrated: (db) => { setState('listening'); console.log('[vad] room floor', db.toFixed(1), 'dBFS') },
        onLevel: (db, floorDb, speaking) => {
          setFloor(floorDb)
          setState((s) => (s === 'idle' ? 'calibrating' : speaking ? 'speech' : 'listening'))
          hist.push([db, floorDb])
          if (hist.length > 300) hist.shift()
          draw(canvasRef.current, hist)
        },
        onSpeechStart: () => console.log('[vad] onset'),
        onSpeechEnd: (seg) => {
          // In the real path this goes to resample -> WAV -> /api/transcribe. Here, play it
          // back: hearing the clip is the single fastest way to spot a clipped first word
          // or a tail full of your own TTS.
          console.log('[vad] segment', seg.reason, seg.durationMs.toFixed(0) + 'ms',
                      'voiced', seg.voicedMs.toFixed(0) + 'ms')
          setSegs((s) => [`${seg.reason} ${seg.durationMs.toFixed(0)}ms (voiced ${seg.voicedMs.toFixed(0)}ms)`, ...s].slice(0, 12))
          const buf = ctx!.createBuffer(1, seg.pcm.length, seg.sampleRate)
          buf.copyToChannel(seg.pcm, 0)
          const src = ctx!.createBufferSource()
          src.buffer = buf
          src.connect(ctx!.destination)
          src.start()
        },
      })
    })()

    return () => {
      dead = true
      vadRef.current?.destroy()
      stream?.getTracks().forEach((t) => t.stop())
      void ctx?.close()
    }
  }, [])

  return (
    <div style={{ padding: 16, fontFamily: 'monospace' }}>
      <div>state: {state} · floor: {floor.toFixed(1)} dBFS · enter: {Math.max(floor + VAD_TUNING.ENTER_MARGIN_DB, VAD_TUNING.ABS_MIN_DB).toFixed(1)} dBFS</div>
      <canvas ref={canvasRef} width={900} height={220} style={{ border: '1px solid #999', width: '100%' }} />
      <div style={{ marginTop: 8 }}>
        <button onClick={() => vadRef.current?.setGate(true)}>gate on (fake TTS)</button>{' '}
        <button onClick={() => vadRef.current?.setGate(false)}>gate off</button>{' '}
        <button onClick={() => vadRef.current?.reset()}>reset / recalibrate</button>
      </div>
      <ol>{segs.map((s, i) => <li key={i}>{s}</li>)}</ol>
    </div>
  )
}

// db and floor as two traces, plus the enter/exit thresholds. -90..0 dBFS on the y axis.
function draw(c: HTMLCanvasElement | null, hist: Array<[number, number]>) {
  if (!c) return
  const g = c.getContext('2d')!
  const y = (db: number) => c.height - ((Math.max(-90, Math.min(0, db)) + 90) / 90) * c.height
  g.clearRect(0, 0, c.width, c.height)
  const trace = (pick: (p: [number, number]) => number, colour: string, dash: number[] = []) => {
    g.beginPath()
    g.setLineDash(dash)
    g.strokeStyle = colour
    hist.forEach((p, i) => {
      const x = (i / 300) * c.width
      i ? g.lineTo(x, y(pick(p))) : g.moveTo(x, y(pick(p)))
    })
    g.stroke()
  }
  trace((p) => p[0], '#0d9488')                                   // level
  trace((p) => p[1], '#64748b', [4, 4])                           // adaptive noise floor
  trace((p) => Math.max(p[1] + VAD_TUNING.ENTER_MARGIN_DB, VAD_TUNING.ABS_MIN_DB), '#dc2626')        // enter
  trace((p) => Math.max(p[1] + VAD_TUNING.ENTER_MARGIN_DB, VAD_TUNING.ABS_MIN_DB) - 4, '#f59e0b')    // exit
}
```

Mount it behind a query param (`?vad=1`) rather than a route, so it can be turned on in a
real clinic on a real device without a rebuild — which is where the numbers that matter
will actually be measured.

**Two things to check that a plot will not tell you:**

1. **Play every segment back.** A clipped first phoneme and a tail carrying your own TTS
   are both invisible on a level trace and obvious in one second of listening.
2. **Test on a loudspeaker at clinic volume, not headphones.** The self-hearing failure
   only exists on a speaker. On headphones the gate looks perfect and proves nothing.

---

## The constants

Source of truth: `VAD_TUNING` in `src/lib/vad.ts`. It is passed to the worklet as
`processorOptions`, so changing it there is the only edit needed — `vad-processor.js` keeps
an identical `DEFAULTS` block purely so it can be run standalone.

| Constant | Default | What it does |
|---|---|---|
| `FRAME_MS` | 20 | Analysis frame. Sample count derived from the context rate. |
| `CALIBRATION_MS` | 300 | Room measurement before any speech decision is made. |
| `NOISE_ADAPT_DOWN` | 0.25 | How fast the floor follows a room going quiet. |
| `NOISE_ADAPT_UP` | 0.0035 | How fast it creeps up. Deliberately ~70x slower. |
| `NOISE_FLOOR_MIN_DB` / `MAX_DB` | −75 / −35 | Clamps. The upper one stops a slammed door desensitising the detector. |
| `ENTER_MARGIN_DB` | +10 | dB above the floor to start speech. |
| `EXIT_MARGIN_DB` | +6 | dB above the floor to stay in speech. The 4dB gap is the hysteresis. |
| `ABS_MIN_DB` | −55 | Absolute threshold floor, whatever the noise floor says. |
| `MIN_SPEECH_MS` / `SPEECH_WINDOW_MS` | 250 / 400 | Onset test, as 13-of-20 frames. |
| `SILENCE_HANGOVER_MS` | 900 | Silence that ends an utterance. |
| `RESUME_FRAMES` | 3 | Consecutive voiced frames needed to cancel a hangover. |
| `PREROLL_MS` / `TAIL_MS` | 300 / 200 | Audio kept before onset and after the last voiced frame. |
| `MIN_VOICED_MS` | 400 | Below this the segment is dropped in the worklet. |
| `HARD_MAX_MS` | 20000 | Force-cut and re-arm. |
| `RING_MS` | 21500 | Must exceed `HARD_MAX + PREROLL + TAIL`. 4.1MB at 48kHz. |
| `LEVEL_EVERY_FRAMES` | 5 | Level-message throttle (100ms). |

### The room is too trigger-happy

Symptoms: a door, a cough, keyboard noise or a conversation next door starts a turn; short
junk segments reach `/api/transcribe`; Whisper returns "Thank you." or "。" from nothing.

Turn these, roughly in this order:

1. **`ENTER_MARGIN_DB` → +12 or +14.** The first thing to try. Directly raises the bar
   relative to the room's own noise, and costs nothing except a slightly later onset on
   quiet speech.
2. **`MIN_VOICED_MS` → 500–600.** Kills short transients after detection instead of before,
   with zero effect on real sentences. The cheapest win in the table — nothing leaves the
   device.
3. **`MIN_SPEECH_MS` → 300** (i.e. 15-of-20). Rejects impulsive noise, which is loud but
   brief. Do not go beyond ~17-of-20: at that point you are also rejecting speech with
   normal stop-consonant gaps.
4. **`ABS_MIN_DB` → −50.** Only if the room is quiet and the offender is a *steady* hum
   that the floor tracker has adapted to. Raising it too far makes a soft-spoken patient
   inaudible to the detector — this is the knob most likely to cause the opposite complaint.
5. **`NOISE_ADAPT_UP` → 0.006.** If a persistent new noise source (a fan switching on)
   keeps triggering for a minute before the floor catches up.

### The room is too deaf

Symptoms: someone speaks and nothing happens; the first word is missing; a long explanation
never ends; the app goes deaf right after speaking.

Diagnose before turning anything — these have four different causes:

- **Nothing triggers at all.** Watch the plot: is the level trace ever above the red enter
  line? If not, lower `ENTER_MARGIN_DB` to +8. If the *floor* trace is riding up with the
  speech, that is the upward-adaptation freeze failing — a bug, not a tuning problem.
- **The first word is clipped.** Raise `PREROLL_MS` to 400–500. Onset confirmation is late
  by construction (up to a full 400ms window), and pre-roll is the only thing that recovers
  it. Cheap: it is already in the ring buffer.
- **A long explanation never ends.** The floor has drifted up into the speech level. Check
  `adaptFloor` is still freezing upward adaptation while `inSpeech` — this is rule 1 in the
  worklet and its failure looks exactly like this.
- **Deaf immediately after our own TTS.** The floor adapted to playback. Check the gate is
  actually being engaged (`setGate(true)` before `speak()`, released 250ms after `onended`,
  guarded by a generation counter) — this is rule 2, and its failure is the one that also
  opens the self-translation feedback loop.
- **A soft-spoken patient is missed while the clinician is picked up fine.** Lower
  `ABS_MIN_DB` to −60 and `ENTER_MARGIN_DB` to +8, and check `autoGainControl` really is
  off — AGC riding up during the pause before the patient answers is a common cause.

### Latency feels wrong

`SILENCE_HANGOVER_MS` (900) is the largest single term in mouth-stops-to-audio-starts, and
it trades directly against segment fragmentation: shorten it and a person who pauses
mid-sentence produces two exchanges, two playbacks and two verification round-trips. Do not
shorten it below ~700ms until the merge window in the ambient controller is proven to
recombine those, and measure the fragmentation rate before and after — the failure is not a
crash, it is a subtly worse conversation.

`RESUME_FRAMES` interacts here: a shorter hangover with `RESUME_FRAMES` at 3 means a lip
smack 600ms into a pause holds the segment open for another full hangover.

## Sanity checks after any change

Nothing here needs the network or the rest of the app.

- One normal sentence with a 500ms mid-sentence pause → **one** segment, not two.
- Two sentences 1.5s apart → **two** segments.
- A cough → `onSpeechStart` may fire, but **no** `onSpeechEnd`.
- 25s of continuous speech → a `maxlen` segment then a `silence` segment, and the floor
  (logged on `onCalibrated`, watched on the plot) must not have drifted upward.
- `setGate(true)`, make noise, `setGate(false)` → no segment, and the floor unchanged.
- Play a segment back and listen for the first phoneme.
