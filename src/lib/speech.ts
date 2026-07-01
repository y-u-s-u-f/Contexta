import { useCallback, useEffect, useRef, useState } from 'react'
import type { Lang } from './types'

const SPEECH_LANG: Record<Lang, string> = { en: 'en-US', fr: 'fr-FR' }

type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start: () => void
  stop: () => void
  abort: () => void
  onresult: ((event: any) => void) | null
  onend: (() => void) | null
  onerror: ((event: any) => void) | null
}

function getRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as any
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export const speechInputSupported = typeof window !== 'undefined' && getRecognitionCtor() !== null

/**
 * Push-to-talk speech input. `start(lang)` begins listening; `stop()` ends it.
 * Interim transcripts stream through `onTranscript(text, isFinal)`.
 */
export function useSpeechInput(onTranscript: (text: string, isFinal: boolean) => void) {
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const [listening, setListening] = useState(false)
  const callbackRef = useRef(onTranscript)
  callbackRef.current = onTranscript

  const stop = useCallback(() => {
    recognitionRef.current?.stop()
  }, [])

  // Immediate teardown that also discards any late final result — used on submit so a
  // trailing onresult can't repopulate the composer with already-sent text.
  const cancel = useCallback(() => {
    const rec = recognitionRef.current
    if (!rec) return
    rec.onresult = null
    rec.abort()
  }, [])

  const start = useCallback((lang: Lang) => {
    const Ctor = getRecognitionCtor()
    if (!Ctor) return
    // A previous instance may still be winding down (stop() -> onend is async);
    // tear it down so a rapid re-press starts a fresh session instead of being lost.
    const old = recognitionRef.current
    if (old) {
      old.onresult = null
      old.onend = null
      old.onerror = null
      old.abort()
      recognitionRef.current = null
    }
    const rec = new Ctor()
    rec.lang = SPEECH_LANG[lang]
    rec.continuous = true
    rec.interimResults = true
    rec.onresult = (event: any) => {
      let interim = ''
      let final = ''
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i]
        if (result.isFinal) final += result[0].transcript
        else interim += result[0].transcript
      }
      const text = (final + interim).trim()
      if (text) callbackRef.current(text, false)
      if (final && !interim) callbackRef.current(final.trim(), true)
    }
    rec.onerror = () => {
      setListening(false)
      recognitionRef.current = null
    }
    rec.onend = () => {
      setListening(false)
      recognitionRef.current = null
    }
    recognitionRef.current = rec
    setListening(true)
    rec.start()
  }, [])

  useEffect(() => () => recognitionRef.current?.abort(), [])

  return { start, stop, cancel, listening, supported: speechInputSupported }
}

let voicesCache: SpeechSynthesisVoice[] = []
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  const load = () => {
    voicesCache = window.speechSynthesis.getVoices()
  }
  load()
  window.speechSynthesis.onvoiceschanged = load
}

function pickVoice(lang: Lang): SpeechSynthesisVoice | null {
  const exact = SPEECH_LANG[lang]
  const candidates = voicesCache.filter((v) => v.lang.replace('_', '-').startsWith(lang))
  if (!candidates.length) return null
  return (
    candidates.find((v) => v.lang.replace('_', '-') === exact && v.localService) ??
    candidates.find((v) => v.lang.replace('_', '-') === exact) ??
    candidates[0]
  )
}

export const speechOutputSupported = typeof window !== 'undefined' && 'speechSynthesis' in window

/** Speak `text` aloud in `lang`, cancelling any ongoing speech. Returns a stop function. */
export function speak(text: string, lang: Lang, onEnd?: () => void) {
  if (!speechOutputSupported) return () => {}
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = SPEECH_LANG[lang]
  const voice = pickVoice(lang)
  if (voice) utterance.voice = voice
  utterance.rate = 0.95
  utterance.onend = () => onEnd?.()
  utterance.onerror = () => onEnd?.()
  window.speechSynthesis.speak(utterance)
  return () => {
    window.speechSynthesis.cancel()
    onEnd?.()
  }
}
