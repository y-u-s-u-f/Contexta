/**
 * Typed API client for the Contexta FastAPI backend.
 *
 * Base URL is configurable via NEXT_PUBLIC_API_URL (default http://localhost:8000).
 * Every non-2xx response throws an `ApiError` the UI can surface. These are REAL
 * calls — no fake data. (In this sandbox, translate/STT/TTS reach OpenRouter and
 * will fail on egress; that is an environment limit, not a client bug.)
 */

import {
  ApiError,
  Mode,
  Session,
  SttResult,
  TranslationResult,
} from "./types";

const BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

/** Parse a FastAPI error body ({"detail": ...}) into a readable message. */
async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
    if (Array.isArray(body?.detail)) {
      // Pydantic validation errors.
      return body.detail
        .map((e: { msg?: string }) => e.msg ?? JSON.stringify(e))
        .join("; ");
    }
    return JSON.stringify(body);
  } catch {
    return res.statusText || "request failed";
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, init);
  } catch (err) {
    // Network / DNS / CORS failures never reach a status code.
    throw new ApiError(0, err instanceof Error ? err.message : "network error");
  }
  if (!res.ok) {
    throw new ApiError(res.status, await readError(res));
  }
  return (await res.json()) as T;
}

/** POST /sessions — create a session. */
export async function createSession(params?: {
  sourceLang?: string;
  targetLang?: string;
  specialty?: string | null;
}): Promise<Session> {
  return requestJson<Session>("/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source_lang: params?.sourceLang ?? "en",
      target_lang: params?.targetLang ?? "fr",
      specialty: params?.specialty ?? null,
    }),
  });
}

/** GET /sessions/{id} — session + ordered translation history. */
export async function getSession(sessionId: number): Promise<Session> {
  return requestJson<Session>(`/sessions/${sessionId}`);
}

/** POST /sessions/{id}/translate — run the A->B->C chain, get the scored contract. */
export async function translate(
  sessionId: number,
  text: string,
  mode: Mode,
): Promise<TranslationResult> {
  return requestJson<TranslationResult>(`/sessions/${sessionId}/translate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, mode }),
  });
}

/** POST /stt — transcribe one push-to-talk audio clip. */
export async function stt(
  audio: Blob,
  options?: { filename?: string; language?: string },
): Promise<SttResult> {
  const form = new FormData();
  // Backend derives format from the filename extension; default to webm
  // (MediaRecorder's common output).
  form.append("file", audio, options?.filename ?? "clip.webm");
  if (options?.language) form.append("language", options.language);
  return requestJson<SttResult>("/stt", { method: "POST", body: form });
}

/**
 * POST /tts — synthesize speech. The backend streams RAW audio bytes (not JSON),
 * so this returns a Blob the UI can point an <audio> element at.
 */
export async function tts(
  text: string,
  options?: { voice?: string },
): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice: options?.voice ?? null }),
    });
  } catch (err) {
    throw new ApiError(0, err instanceof Error ? err.message : "network error");
  }
  if (!res.ok) {
    throw new ApiError(res.status, await readError(res));
  }
  return res.blob();
}
