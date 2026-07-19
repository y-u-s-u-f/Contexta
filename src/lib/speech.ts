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

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunk = 0x8000 // avoid arg-count limits on String.fromCharCode
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

// Encode a decoded AudioBuffer as 16-bit PCM mono WAV. We re-encode rather than send the
// raw MediaRecorder WebM because that container (single cluster, no duration, Opus
// codec-delay) makes Whisper's decoder skip the first few seconds. WAV starts cleanly at t=0.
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
          // Decode locally and re-encode to WAV so Whisper gets a clean stream from t=0
          // instead of the MediaRecorder WebM whose start its decoder drops.
          let audio: string
          let format: string
          // `clip` is the exact blob we transcribe; we hand a URL of it back for replay.
          // `clipDuration` is derived from the decoded buffer (exact), 0 if decode failed.
          let clip: Blob = blob
          let clipDuration = 0
          try {
            const AC = window.AudioContext || (window as any).webkitAudioContext
            const ac = new AC()
            const decoded = await ac.decodeAudioData(await blob.arrayBuffer())
            ac.close()
            clip = encodeWav(decoded)
            clipDuration = decoded.duration
            audio = await blobToBase64(clip)
            format = 'wav'
          } catch {
            // Fall back to the raw recording if local decoding isn't available.
            clip = blob
            audio = await blobToBase64(blob)
            format = pickMime().format
          }
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audio, format, lang: langRef.current }),
          })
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

/**
 * Speak `text` aloud via the server's TTS (Gemini voice), replacing the browser's own
 * speech synthesis whose bundled French voices are poor. Returns a stop function.
 * `lang` is forwarded to the server so it can select a per-language voice.
 */
export function speak(text: string, lang: Lang, onEnd?: () => void) {
  if (!speechOutputSupported || !text.trim()) {
    onEnd?.()
    return () => {}
  }
  const audio = new Audio()
  let cancelled = false
  let url = ''
  const cleanup = () => {
    if (url) URL.revokeObjectURL(url)
    url = ''
  }
  fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, lang }),
  })
    .then(async (res) => {
      if (!res.ok) throw new Error('TTS request failed')
      const blob = await res.blob()
      if (cancelled) return
      url = URL.createObjectURL(blob)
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
    })
    .catch(() => {
      cleanup()
      onEnd?.()
    })
  return () => {
    cancelled = true
    audio.pause()
    cleanup()
    onEnd?.()
  }
}
