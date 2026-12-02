"use client";

// Microphone recording with the browser's MediaRecorder API.

import { useCallback, useEffect, useRef, useState } from "react";

const MAX_SECONDS = 600; // 10 minutes keeps recordings well under the 25 MB upload limit

/** Pick a format this browser can record (Chrome/Firefox: webm, Safari: mp4). */
function pickMimeType(): { mimeType: string; ext: string } {
  for (const [mimeType, ext] of [
    ["audio/webm;codecs=opus", "webm"],
    ["audio/webm", "webm"],
    ["audio/mp4", "m4a"],
    ["audio/ogg;codecs=opus", "ogg"],
  ] as const) {
    if (MediaRecorder.isTypeSupported(mimeType)) return { mimeType, ext };
  }
  return { mimeType: "", ext: "webm" };
}

export interface Recording {
  blob: Blob;
  filename: string;
}

export function useRecorder(onFinished: (rec: Recording) => void) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const discardRef = useRef(false);
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  });

  const cleanup = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    recorderRef.current = null;
    setRecording(false);
  }, []);

  const stop = useCallback((discard = false) => {
    discardRef.current = discard;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }, []);

  /** Starts recording. Throws a user-facing Error if the mic is unavailable. */
  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access needs https or localhost.");
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error("Microphone permission was denied.");
    }
    const { mimeType, ext } = pickMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    recorder.onstop = () => {
      cleanup();
      if (discardRef.current || chunks.length === 0) return;
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
      onFinishedRef.current({ blob, filename: `recording-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.${ext}` });
    };
    recorderRef.current = recorder;
    discardRef.current = false;
    recorder.start();
    setSeconds(0);
    setRecording(true);
    const startedAt = Date.now();
    timerRef.current = setInterval(() => {
      const s = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) recorder.stop();
    }, 250);
  }, [cleanup]);

  // Release the microphone if the component unmounts mid-recording.
  useEffect(() => () => stop(true), [stop]);

  return { recording, seconds, start, stop };
}
