import { AMBIENT_TUNING } from '../lib/ambient'

/**
 * The hands-free ("ambient") toggle and its live state.
 *
 * Two things this bar has to get right, both of them safety rather than polish:
 *
 *  - **Off must look normal, not degraded.** Tap-to-talk is the default and the fallback. A
 *    clinician who never turns this on should see a quiet affordance, never a warning.
 *  - **On must be unmistakable.** There is a patient in the room. Ambiguity about whether the
 *    room is being listened to is a consent problem, not a UX nitpick — hence the explicit
 *    "Mic live" wording, the pulsing indicator, and a stop control that is always visible.
 *
 * Props are all read-only projections of `useAmbient()` plus the two handlers, so `App.tsx`
 * can forward the hook's return value straight through.
 */
interface Props {
  /** `useAmbient().supported` — false hides the toggle entirely (see below). */
  supported: boolean
  active: boolean
  /** dBFS from the VAD's level messages (~10Hz). */
  level: number
  speaking: boolean
  calibrating: boolean
  /** Deliberately deaf because Contexta is speaking. */
  gated: boolean
  queueDepth: number
  error: string | null
  /** Read translations aloud as they arrive. Persisted by the app. */
  autoSpeak: boolean
  onToggleAutoSpeak: () => void
  /** A translation is sounding, or one is queued behind it. */
  speakingOut: boolean
  /** Translations waiting behind the one being read. */
  speakWaiting: number
  /** Silence the current clip and drop the read-aloud backlog. Leaves `autoSpeak` alone. */
  onStopSpeaking: () => void
  onStart: () => void
  onStop: () => void
  /**
   * Blocks turning ambient mode ON (e.g. a same-language session, or an unhealthy server).
   * Never blocks turning it OFF — a live mic must always be stoppable.
   */
  disabled?: boolean
}

/**
 * Map dBFS onto a 0..1 meter. -55dBFS is the VAD's absolute floor for "a person in this
 * room" (`VAD_TUNING.ABS_MIN_DB`) and -20dBFS is a normal speaking voice at desk distance, so
 * that span is what the meter resolves; quieter is simply empty rather than a jittery stub.
 */
function meterFraction(db: number): number {
  const f = (db + 55) / 35
  return f < 0 ? 0 : f > 1 ? 1 : f
}

const SEGMENTS = 8

export default function AmbientBar({
  supported,
  active,
  level,
  speaking,
  calibrating,
  gated,
  queueDepth,
  error,
  autoSpeak,
  onToggleAutoSpeak,
  speakingOut,
  speakWaiting,
  onStopSpeaking,
  onStart,
  onStop,
  disabled = false,
}: Props) {
  // Where the browser can't run the AudioWorklet there is no ambient mode and no fallback
  // detector by design — so render an explanation, never a toggle that cannot work. It is
  // phrased as a fact about the browser, not a fault, because tap-to-talk is fully capable.
  if (!supported) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4">
        <p className="pb-1 text-center text-[10.5px] text-slate-500 dark:text-slate-400">
          Hands-free listening isn’t available in this browser — tap the mic to speak.
        </p>
      </div>
    )
  }

  const starting = !active && calibrating
  const lit = Math.round(meterFraction(level) * SEGMENTS)

  // One sentence for the live region. Concise on purpose: it is announced on every change,
  // so it carries state transitions only — never the level, which changes ten times a second.
  const status = !active
    ? starting
      ? 'Starting hands-free listening'
      : 'Hands-free listening off. Use the mic button to speak.'
    : calibrating
      ? 'Measuring the room'
      : gated
        ? 'Paused while Contexta speaks'
        : speaking
          ? 'Hearing speech'
          : autoSpeak
            ? 'Listening'
            : 'Listening. Translations are not being read aloud.'

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-2">
      {active ? (
        <div className="flex items-center gap-2.5 rounded-2xl bg-white px-3 py-2 ring-1 ring-teal-600/25 dark:bg-slate-800 dark:ring-teal-400/30">
          {/* Live-mic indicator. Rose, and pulsing, because "the room is being recorded" is
              the one thing on this bar that must never be mistaken for decoration. The pulse
              is the only motion here, and it is dropped under prefers-reduced-motion. */}
          <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden>
            {!gated && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-500/60 motion-reduce:hidden" />
            )}
            <span
              className={`relative inline-flex h-2.5 w-2.5 rounded-full ${gated ? 'bg-slate-400 dark:bg-slate-500' : 'bg-rose-500'}`}
            />
          </span>

          <span className="shrink-0 text-[11.5px] font-bold text-ink">
            {gated ? 'Mic paused' : 'Mic live'}
          </span>

          {/* Level meter. Segmented rather than a continuous bar: eight discrete blocks read
              as "sound is arriving" at a glance and don't animate a width on every message. */}
          <span
            className="flex flex-1 items-center gap-[3px]"
            aria-hidden
            title={`Input level ${Math.round(level)} dBFS`}
          >
            {Array.from({ length: SEGMENTS }, (_, i) => (
              <span
                key={i}
                className={`h-3 flex-1 rounded-[2px] transition-colors duration-100 motion-reduce:transition-none ${
                  gated || calibrating
                    ? 'bg-slate-200 dark:bg-slate-700'
                    : i < lit
                      ? speaking
                        ? 'bg-teal-600 dark:bg-teal-400'
                        : 'bg-teal-600/40 dark:bg-teal-400/40'
                      : 'bg-slate-200 dark:bg-slate-700'
                }`}
              />
            ))}
          </span>

          <span className="shrink-0 text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
            {calibrating
              ? 'Measuring the room…'
              : gated
                ? 'Contexta is speaking'
                : speaking
                  ? 'Hearing speech'
                  : 'Listening'}
          </span>

          {queueDepth > 0 && (
            <span
              className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-bold text-amber-700 ring-1 ring-amber-500/25 dark:bg-amber-400/10 dark:text-amber-300 dark:ring-amber-400/30"
              title={`${queueDepth} captured ${queueDepth === 1 ? 'utterance is' : 'utterances are'} still being transcribed. Each one starts translating as soon as it is ready; nothing is discarded${queueDepth >= AMBIENT_TUNING.MAX_QUEUE ? ' until the backlog exceeds ' + AMBIENT_TUNING.MAX_QUEUE : ''}.`}
            >
              {queueDepth} transcribing
            </span>
          )}

          {/* Stop reading aloud. Rendered only while there is something to stop, so the bar
              isn't carrying a permanently dead control — and it silences the backlog too, not
              just the sentence in progress, because "stop" said in front of a patient means
              stop. Auto-read is left on: the next turn still gets spoken. */}
          {speakingOut && (
            <button
              type="button"
              onClick={onStopSpeaking}
              title={
                speakWaiting > 0
                  ? `Stop reading aloud, and drop the ${speakWaiting} translation${speakWaiting === 1 ? '' : 's'} waiting behind it`
                  : 'Stop reading this translation aloud'
              }
              className="flex shrink-0 items-center gap-1 rounded-full bg-slate-900/5 px-2.5 py-1 text-[11px] font-bold text-ink transition hover:bg-slate-900/10 dark:bg-white/10 dark:hover:bg-white/20"
            >
              <svg viewBox="0 0 24 24" className="h-3 w-3" fill="currentColor" aria-hidden>
                <rect x="6" y="6" width="12" height="12" rx="2" />
              </svg>
              Silence
              {speakWaiting > 0 && <span className="font-semibold opacity-70">+{speakWaiting}</span>}
            </button>
          )}

          {/* Auto-read toggle. Some clinicians run the visit with the translation on screen
              and speak it themselves; others are in a room where a synthetic voice is the
              wrong register entirely. Turning it off does not turn off translation — the
              transcript and the verification chain are unaffected. */}
          <button
            type="button"
            onClick={onToggleAutoSpeak}
            role="switch"
            aria-checked={autoSpeak}
            aria-label="Read translations aloud"
            title={
              autoSpeak
                ? 'Translations are read aloud automatically. Click to stop reading them aloud — they still appear on screen.'
                : 'Translations are not read aloud. Click to have each one spoken automatically.'
            }
            className={`shrink-0 rounded-full p-1.5 transition ${
              autoSpeak
                ? 'bg-teal-600/10 text-teal-700 hover:bg-teal-600/20 dark:bg-teal-400/15 dark:text-teal-300 dark:hover:bg-teal-400/25'
                : 'bg-slate-900/5 text-slate-500 hover:bg-slate-900/10 dark:bg-white/10 dark:text-slate-400 dark:hover:bg-white/20'
            }`}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M11 5 6 9H2v6h4l5 4V5z" />
              {autoSpeak ? (
                <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
              ) : (
                <path d="M22 9l-6 6M16 9l6 6" />
              )}
            </svg>
          </button>

          <button
            type="button"
            onClick={onStop}
            aria-pressed={true}
            title="Stop hands-free listening and release the microphone"
            className="shrink-0 rounded-full bg-slate-900/5 px-3 py-1 text-[11px] font-bold text-ink transition hover:bg-slate-900/10 dark:bg-white/10 dark:hover:bg-white/20"
          >
            Stop
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={onStart}
            aria-pressed={false}
            disabled={disabled || starting}
            title={
              disabled
                ? 'Hands-free listening is unavailable right now'
                : 'Listen continuously and translate each turn automatically — no button press per sentence'
            }
            className="flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-slate-500 ring-1 ring-slate-900/10 transition hover:text-slate-700 hover:ring-slate-900/20 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-slate-800 dark:text-slate-400 dark:ring-white/10 dark:hover:text-slate-200 dark:hover:ring-white/20"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M4 10v3M8 7v9M12 4v15M16 7v9M20 10v3" />
            </svg>
            {starting ? 'Starting hands-free…' : 'Hands-free listening'}
          </button>
        </div>
      )}

      {/* State changes are announced here rather than from the visual labels above, so a
          screen reader gets one short sentence per transition instead of a meter's worth of
          churn. Always mounted: a live region added at the same moment its text appears is
          frequently not announced at all. */}
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>

      {error && (
        <p role="alert" className="pt-1 text-center text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  )
}
