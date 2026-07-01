/**
 * Audio helpers — push-to-talk recording, live level metering, and TTS playback.
 *
 * These are the low-level primitives the mic button and control-bar waveform
 * build on. They wrap the browser MediaRecorder / Web Audio APIs and the typed
 * API client (api.stt / api.tts). Everything degrades gracefully: mic-permission
 * denial and unreachable-backend errors surface as thrown Errors the UI can show
 * (this sandbox blocks OpenRouter egress, so live STT/TTS will reject at runtime
 * — that is an environment limit, handled, not a code bug).
 */

import { stt, tts } from "./api";

/** Pick a MediaRecorder mime type the browser actually supports. */
function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  return candidates.find((t) => MediaRecorder.isTypeSupported?.(t));
}

/** Map a recorder mime type to a filename extension the backend can read. */
function extensionFor(mimeType: string): string {
  if (mimeType.includes("webm")) return "webm";
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("mp4")) return "mp4";
  return "webm";
}

/**
 * A live push-to-talk recording session.
 *
 * Holds the MediaRecorder plus an optional Web Audio AnalyserNode so a waveform
 * can read the input level (0..1) in real time. Call `stop()` once to finalize
 * the clip; it resolves with the recorded Blob.
 */
export interface Recording {
  /** Current input level 0..1 (RMS), for driving the waveform. 0 if unavailable. */
  level(): number;
  /** Stop recording, release the mic + audio graph, and resolve the clip. */
  stop(): Promise<Blob>;
}

/**
 * Request the mic and start recording. Rejects if permission is denied or the
 * browser lacks the APIs. The returned handle exposes a live `level()` meter and
 * a `stop()` that finalizes the clip.
 */
export async function startRecording(): Promise<Recording> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    throw new Error("Microphone is not available in this browser.");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error(
      "Microphone permission denied. Enable mic access to use voice input.",
    );
  }

  const mimeType = pickMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(
      stream,
      mimeType ? { mimeType } : undefined,
    );
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("Recording is not supported in this browser.");
  }

  const chunks: Blob[] = [];
  recorder.addEventListener("dataavailable", (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  });

  // Optional analyser for the live waveform. If Web Audio is unavailable we
  // still record fine; the meter just reports 0.
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let timeData: Uint8Array | null = null;
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (Ctor) {
      audioCtx = new Ctor();
      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      timeData = new Uint8Array(analyser.fftSize);
    }
  } catch {
    audioCtx = null;
    analyser = null;
  }

  recorder.start();

  return {
    level(): number {
      if (!analyser || !timeData) return 0;
      analyser.getByteTimeDomainData(timeData);
      let sumSquares = 0;
      for (let i = 0; i < timeData.length; i++) {
        const v = (timeData[i] - 128) / 128; // -1..1
        sumSquares += v * v;
      }
      const rms = Math.sqrt(sumSquares / timeData.length);
      // Light gain so normal speech fills most of the meter; clamp to 0..1.
      return Math.min(1, rms * 2.5);
    },
    stop(): Promise<Blob> {
      return new Promise<Blob>((resolve) => {
        const finalize = () => {
          stream.getTracks().forEach((t) => t.stop());
          if (audioCtx) audioCtx.close().catch(() => {});
          const type = recorder.mimeType || mimeType || "audio/webm";
          resolve(new Blob(chunks, { type }));
        };
        recorder.addEventListener("stop", finalize, { once: true });
        if (recorder.state !== "inactive") {
          recorder.stop();
        } else {
          finalize();
        }
      });
    },
  };
}

/**
 * Transcribe a recorded clip via POST /stt. Derives the filename extension from
 * the blob's mime type so the backend picks the right decoder.
 */
export async function transcribe(clip: Blob): Promise<string> {
  const ext = extensionFor(clip.type || "audio/webm");
  const { text } = await stt(clip, { filename: `clip.${ext}` });
  return text;
}

/**
 * Synthesize `text` via POST /tts and play it back. Resolves when playback ends
 * (or rejects on backend/egress failure). Revokes the object URL when done.
 */
export async function playTts(
  text: string,
  options?: { voice?: string },
): Promise<void> {
  const blob = await tts(text, options);
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  try {
    await new Promise<void>((resolve, reject) => {
      audio.addEventListener("ended", () => resolve(), { once: true });
      audio.addEventListener(
        "error",
        () => reject(new Error("Audio playback failed.")),
        { once: true },
      );
      audio.play().catch(reject);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
