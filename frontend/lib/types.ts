/**
 * Shared types — the fixed contract every component and the API client build to.
 *
 * The backend shapes below MIRROR the FastAPI serializers exactly:
 *   - Session / TranslationRecord  <- backend/app/sessions.py (session_to_dict,
 *     _translation_to_dict)
 *   - TranslationResult            <- backend/app/pipeline.py (TranslationResult.to_dict)
 *   - SttResult                    <- backend/app/api.py (POST /stt -> {"text": ...})
 *
 * Do NOT add speculative fields; if the backend changes, change it here first.
 */

// ---------------------------------------------------------------------------
// Backend contract
// ---------------------------------------------------------------------------

/** Translation mode. Backend: translation.MODES = ("direct", "refined"). */
export type Mode = "direct" | "refined";

/** Gate status. Backend: "ok" (score >= 90) | "confirm_required" (< 90). */
export type TranslationStatus = "ok" | "confirm_required";

/**
 * A stored translation turn, as returned inside GET /sessions/{id}.
 * Mirrors backend `_translation_to_dict`.
 */
export interface TranslationRecord {
  id: number;
  mode: Mode;
  original: string;
  translation: string;
  back_translation: string;
  score: number; // 0-100
  reason: string;
  status: TranslationStatus;
  created_at: string | null; // ISO 8601
}

/**
 * A session with its ordered translation history.
 * Mirrors backend `session_to_dict`.
 */
export interface Session {
  id: number;
  source_lang: string; // default "en"
  target_lang: string; // default "fr"
  specialty: string | null;
  created_at: string | null; // ISO 8601
  translations: TranslationRecord[];
}

/**
 * The scored contract returned by POST /sessions/{id}/translate.
 * Mirrors backend `TranslationResult.to_dict` — note it has `cache_hit` and does
 * NOT carry `id` / `created_at` (those live on the persisted TranslationRecord).
 */
export interface TranslationResult {
  original: string;
  translation: string;
  back_translation: string;
  score: number; // 0-100
  reason: string;
  mode: Mode;
  status: TranslationStatus;
  cache_hit: boolean;
}

/** POST /stt -> {"text": ...}. */
export interface SttResult {
  text: string;
}

/** Thrown by the API client on any non-2xx response. */
export class ApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string) {
    super(`API ${status}: ${detail}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

// ---------------------------------------------------------------------------
// Component prop contracts — fixed so parallel agents implement to spec.
// One interface per file under components/.
// ---------------------------------------------------------------------------

/** Visit types offered on the session-start screen. */
export interface VisitType {
  value: string; // sent as `specialty` to POST /sessions
  label: string;
}

/**
 * Session start — pick patient language + visit type/specialty, then create a
 * session. `onCreate` performs the POST /sessions call and routing.
 */
export interface SessionStartProps {
  /** Available visit types / specialties for the picker. */
  visitTypes?: VisitType[];
  /**
   * Called when the user starts a visit. Implementation creates the session and
   * navigates to /session/{id}.
   */
  onStart?: (params: { targetLang: string; specialty: string | null }) => void | Promise<void>;
}

/**
 * Patient panel (TOP, pink). Shows the CURRENT translated French line, large.
 * Minimal controls only: replay-audio + expand. The patient never operates the
 * session — no mic, no mode toggle here.
 */
export interface PatientPanelProps {
  /** Current French translation to display (null before first turn). */
  french: string | null;
  /** Expand/collapse state driven by the parent live screen. */
  expanded: boolean;
  onToggleExpand: () => void;
  /** Replay the TTS audio of the current French line. */
  onReplayAudio?: () => void;
  /** 180° face-to-face flip for reading across the table. */
  flipped?: boolean;
  /** Whether replay audio is currently playing (for control state). */
  isPlaying?: boolean;
}

/**
 * Doctor panel (BOTTOM, blue). Shows the CURRENT English line + ALL session
 * controls. The control bar is rendered here (doctor-only, structurally).
 */
export interface DoctorPanelProps {
  /** Current English utterance (typed or transcribed). */
  english: string;
  onEnglishChange: (value: string) => void;
  /** Selected translation mode + toggle. */
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  /** Submit the current English text for translation. */
  onTranslate: () => void;
  /** Push-to-talk STT lifecycle. */
  onMicStart?: () => void;
  onMicStop?: () => void;
  isRecording?: boolean;
  /** Open the phrase bank (doctor-only). */
  onOpenPhraseBank?: () => void;
  /** A translation is in flight. */
  isTranslating?: boolean;
  /** Expand/collapse state driven by the parent live screen. */
  expanded: boolean;
  onToggleExpand: () => void;
}

/**
 * Control bar — the ONLY glass surface. Lives inside the doctor panel. Hosts the
 * mic (primary action), Direct/Refined toggle, phrase-bank icon, waveform.
 */
export interface ControlBarProps {
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  isRecording?: boolean;
  onMicStart?: () => void;
  onMicStop?: () => void;
  onOpenPhraseBank?: () => void;
  onTranslate?: () => void;
  isTranslating?: boolean;
  /** Live input level 0..1 to drive the waveform while recording. */
  audioLevel?: number;
}

/**
 * Accuracy badge — sits on the TRANSLATION EVENT (not on a language bubble).
 * Green when score >= 90, amber when < 90.
 */
export interface AccuracyBadgeProps {
  score: number; // 0-100
  status: TranslationStatus;
  /** Whether this came from cache (optional secondary signal). */
  cacheHit?: boolean;
}

/**
 * High-stakes confirmation card — plain white/solid, NOT glass/tinted.
 * Triggered when a translation scores < 90 (status "confirm_required"). Shows
 * original + translation + back-translation + score and requires explicit
 * confirm before continuing.
 */
export interface HighStakesConfirmationCardProps {
  result: TranslationResult;
  /** Accept the translation and continue. */
  onConfirm: () => void;
  /** Reject / retry (e.g. re-record or edit). */
  onCancel: () => void;
}

/** A pre-translated phrase-bank entry (doctor-only, no live latency). */
export interface Phrase {
  en: string;
  fr: string;
}

/**
 * Phrase bank — pre-translated common questions, opened from the control bar
 * (doctor-only). Selecting a phrase pushes it as the current utterance.
 */
export interface PhraseBankProps {
  phrases?: Phrase[];
  open: boolean;
  onClose: () => void;
  onSelect: (phrase: Phrase) => void;
}

/**
 * Visit summary — end-of-visit recap in the patient's language, exportable.
 * Holds the FULL conversation history for the session.
 */
export interface VisitSummaryProps {
  session: Session;
  /** Export the summary (e.g. download / print). */
  onExport?: () => void;
}

/**
 * Mic button — push-to-talk (NOT always-on). Primary action, uses the accent.
 */
export interface MicButtonProps {
  isRecording: boolean;
  onStart: () => void;
  onStop: () => void;
  disabled?: boolean;
}

/**
 * Waveform — live audio visualization in the control bar while recording.
 */
export interface WaveformProps {
  /** Current input level 0..1. */
  level: number;
  active: boolean;
}
