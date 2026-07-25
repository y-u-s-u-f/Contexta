import { useCallback, useEffect, useRef, useState } from 'react'
import type { Lang } from './types'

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

// Encode a decoded AudioBuffer as 16-bit PCM mono WAV. WAV starts cleanly at t=0, unlike
// the raw MediaRecorder WebM whose decoder Whisper mishandles.
function encodeWav(buffer: AudioBuffer): Blob {
  const len = buffer.length
  const rate = buffer.sampleRate
  const mono = new Float32Array(len)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < len; i++) mono[i] += data[i] / buffer.numberOfChannels
  }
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
    const s = Math.max(-1, Math.min(1, mono[i]))
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true)
    off += 2
  }
  return new Blob([view], { type: 'audio/wav' })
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
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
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
          try {
            const decoded = await decodeToMono16k(blob)
            clip = encodeWav(decoded)
            clipDuration = decoded.duration
            format = 'wav'
          } catch {
            // Fall back to the raw recording if local decoding isn't available.
            clip = blob
            format = pickMime().format
          }
          // Raw binary upload — no base64 inflation, no JSON envelope. Metadata rides in
          // query params; Content-Type keeps the audio/* family the server's raw parser wants.
          const res = await fetch(
            `/api/transcribe?format=${encodeURIComponent(format)}&lang=${encodeURIComponent(langRef.current)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': clip.type || 'audio/wav' },
              body: clip,
            },
          )
          if (!res.ok) {
            const body = await res.json().catch(() => ({}))
            throw new Error(body?.error || `Transcription failed (${res.status}).`)
          }
          const { text } = await res.json()
          if (typeof text === 'string' && text.trim()) {
            const audioUrl = URL.createObjectURL(clip)
            callbackRef.current(text.trim(), { audioUrl, audioStart: 0, audioEnd: clipDuration })
          }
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

/**
 * Speak `text` aloud via the server's TTS (Gemini voice), replacing the browser's own
 * speech synthesis whose bundled French voices are poor. Returns a stop function.
 * `lang` is forwarded to the server so it can select a per-language voice. Consults the
 * prefetch cache first so a warmed clip plays with no network round-trip.
 */
export function speak(text: string, lang: Lang, onEnd?: () => void) {
  if (!speechOutputSupported || !text.trim()) {
    onEnd?.()
    return () => {}
  }
  const audio = new Audio()
  let cancelled = false
  // Only set when we created a throwaway URL (cache misses). Cached URLs are owned by the
  // cache and must NOT be revoked here — eviction revokes them.
  let ownedUrl = ''
  const cleanup = () => {
    if (ownedUrl) URL.revokeObjectURL(ownedUrl)
    ownedUrl = ''
  }
  const attachAndPlay = async (url: string, owned: boolean) => {
    if (cancelled) {
      if (owned) URL.revokeObjectURL(url)
      return
    }
    if (owned) ownedUrl = url
    audio.src = url
    audio.onended = () => {
      cleanup()
      onEnd?.()
    }
    audio.onerror = () => {
      cleanup()
      onEnd?.()
    }
    await audio.play()
  }

  const cached = getCachedTts(text, lang)
  if (cached) {
    attachAndPlay(cached, false).catch(() => {
      cleanup()
      onEnd?.()
    })
  } else {
    fetchTts(text, lang)
      .then((blob) => attachAndPlay(URL.createObjectURL(blob), true))
      .catch(() => {
        cleanup()
        onEnd?.()
      })
  }
  return () => {
    cancelled = true
    audio.pause()
    cleanup()
    onEnd?.()
  }
}
