import { prefetchSpeech, setExternalOutputActive, speak } from './speech'
import type { Lang } from './types'

/**
 * Ordered read-aloud queue for ambient mode.
 *
 * ## What this replaces
 *
 * Ambient mode used to be half-duplex end to end: one utterance was translated *and spoken*
 * before the next one was even handed to the app. That made the room's second sentence wait
 * for the first sentence's entire round trip — translate, back-translate, judge, synthesize,
 * play — before its own translation could start. In a real consultation, where two people
 * trade short turns, the backlog compounds and the interpreter falls further behind the room
 * with every exchange.
 *
 * The fix splits the two things that were conflated. **Translation is concurrent** — every
 * captured utterance starts its own pipeline the moment it is transcribed, because those are
 * independent network round trips and nothing is gained by serializing them. **Playback is
 * serial**, because there is one loudspeaker and one room: two translations spoken at once is
 * not a degraded experience, it is unintelligible.
 *
 * This module is the serial half. It is deliberately framework-free (no React) so the ordering
 * rules can be read in one place without hunting through effects and refs.
 *
 * ## Order is reserved, not first-come
 *
 * A slot is reserved when the utterance is *submitted*, not when its translation is ready.
 * That is the whole point: turn 2's translation frequently lands before turn 1's (shorter
 * sentence, warmer cache, luckier queue), and playing it first would replay the consultation
 * out of order — the patient answering a question the clinician has not been heard to ask yet.
 * So an unfilled head blocks the queue, exactly like the transcription queue in `ambient.ts`.
 *
 * The blocking is bounded. A head that never fills (a hung stream that neither errors nor
 * completes) would otherwise mute the rest of the visit, so it is dropped after
 * `HEAD_STALL_MS`. Every normal failure path — error, abort, a verdict that gates the turn —
 * calls `cancel()` long before that timer matters.
 */
export const PLAYBACK_TUNING = {
  /**
   * Silence between consecutive utterances. Not padding for its own sake: back-to-back TTS
   * clips with a hard zero gap read as one run-on sentence, and these are usually two
   * different *people* speaking. Short enough that the queue still feels immediate.
   */
  GAP_MS: 150,
  /**
   * How long an unfilled head may block everything behind it. Generous — well past the
   * slowest real translation — because dropping a turn that was about to arrive is worse
   * than a long pause. This is a deadlock breaker, not a latency control.
   */
  HEAD_STALL_MS: 25000,
}

interface Item {
  id: string
  /** Null until `fill()`; a null head is what blocks the queue. */
  text: string | null
  lang: Lang | null
}

export interface PlaybackQueue {
  /** Claim this exchange's place in speech order. Call at submit time. */
  reserve(id: string): void
  /** Supply the translation. Starts playback if this is the head; warms TTS if it is not. */
  fill(id: string, text: string, lang: Lang): void
  /**
   * Drop this exchange from the queue, stopping it if it is mid-sentence. Used for errors,
   * aborts, and — the important one — a verdict that lands while the turn is still queued.
   */
  cancel(id: string): void
  /** Stop everything now and forget the backlog. */
  stopAll(): void
  /** True while a clip is sounding or one is waiting to. */
  isActive(): boolean
}

export interface PlaybackHandlers {
  /** A clip has started. Fires once per utterance, at the moment it becomes audible. */
  onPlay(id: string): void
  /** A clip has stopped — finished, superseded, cancelled or failed. Always paired with onPlay. */
  onEnd(id: string): void
  /** Queue length changed (excludes the clip currently playing). */
  onWaitingChange(waiting: number): void
}

export function createPlaybackQueue(handlers: PlaybackHandlers): PlaybackQueue {
  const queue: Item[] = []
  let playingId: string | null = null
  let stopCurrent: () => void = () => {}
  /**
   * One `setExternalOutputActive` lease held for the whole *run*, not per clip.
   *
   * The VAD's gate polls `isSpeaking()`, which reads the audio element, so it would go false
   * in the GAP_MS between two clips. The gate's own release delay would probably cover it,
   * but "probably" is the wrong standard for the guard that stops our own voice being
   * transcribed as the patient's. A lease held across the entire run removes the question.
   */
  let leaseHeld = false
  let stallTimer: ReturnType<typeof setTimeout> | null = null
  let gapTimer: ReturnType<typeof setTimeout> | null = null

  const notify = () => handlers.onWaitingChange(queue.length)

  const acquireLease = () => {
    if (leaseHeld) return
    leaseHeld = true
    setExternalOutputActive(true)
  }
  const releaseLease = () => {
    if (!leaseHeld) return
    leaseHeld = false
    setExternalOutputActive(false)
  }

  const clearStall = () => {
    if (!stallTimer) return
    clearTimeout(stallTimer)
    stallTimer = null
  }

  /**
   * Advance the queue. Never called reentrantly from a clip's own `onEnd`: that path goes
   * through the gap timer, which also makes `speak()`'s synchronous failure paths (empty
   * text, an immediate autoplay rejection) safe to recurse through.
   */
  const pump = () => {
    if (playingId !== null) return

    const head = queue[0]
    if (!head) {
      clearStall()
      releaseLease()
      return
    }

    if (head.text === null) {
      // Head is still translating. Everything behind it waits — see the ordering note above.
      if (!stallTimer) {
        stallTimer = setTimeout(() => {
          stallTimer = null
          const stalled = queue[0]
          if (!stalled || stalled.text !== null) return
          queue.shift()
          notify()
          pump()
        }, PLAYBACK_TUNING.HEAD_STALL_MS)
      }
      return
    }

    clearStall()
    queue.shift()
    notify()
    acquireLease()

    const { id, text, lang } = head
    playingId = id
    handlers.onPlay(id)
    const stop = speak(text, lang as Lang, () => {
      // `speak()` guarantees this fires exactly once, including when superseded or stopped.
      if (playingId !== id) return
      playingId = null
      stopCurrent = () => {}
      handlers.onEnd(id)
      if (gapTimer) clearTimeout(gapTimer)
      gapTimer = setTimeout(() => {
        gapTimer = null
        pump()
      }, PLAYBACK_TUNING.GAP_MS)
    })
    // Only adopt the stop handle if this clip is still the current one. `speak()` can settle
    // synchronously (a rejected play, nothing to say), in which case the callback above has
    // already run and stored a stop function for a clip that is over — calling that later
    // would bump the shared element's generation out from under a newer clip.
    if (playingId === id) stopCurrent = stop
  }

  return {
    reserve(id) {
      if (playingId === id || queue.some((i) => i.id === id)) return
      queue.push({ id, text: null, lang: null })
      notify()
    },

    fill(id, text, lang) {
      const trimmed = text.trim()
      const item = queue.find((i) => i.id === id)
      if (!item) return // cancelled, already played, or never reserved (tap-to-talk)
      if (!trimmed) {
        // Nothing to say. Don't let an empty translation wedge the head.
        queue.splice(queue.indexOf(item), 1)
        notify()
        pump()
        return
      }
      item.text = trimmed
      item.lang = lang
      // Warm the clip while the turns ahead of it play, so "next" starts on the gap timer
      // rather than on a TTS round trip. No-op for the head, which is about to fetch anyway.
      if (queue[0] !== item) prefetchSpeech(trimmed, lang)
      pump()
    },

    cancel(id) {
      if (playingId === id) {
        stopCurrent() // fires onEnd -> schedules the gap -> pumps
        return
      }
      const i = queue.findIndex((item) => item.id === id)
      if (i < 0) return
      queue.splice(i, 1)
      notify()
      if (i === 0) pump() // the blocking head just left
    },

    stopAll() {
      queue.length = 0
      clearStall()
      if (gapTimer) {
        clearTimeout(gapTimer)
        gapTimer = null
      }
      const wasPlaying = playingId
      // Clear the id BEFORE stopping so the onEnd this triggers takes its early return and
      // cannot schedule another pump against the queue we just emptied.
      playingId = null
      const stop = stopCurrent
      stopCurrent = () => {}
      stop()
      if (wasPlaying) handlers.onEnd(wasPlaying)
      releaseLease()
      notify()
    },

    isActive() {
      return playingId !== null || queue.length > 0
    },
  }
}
