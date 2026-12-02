// Browser-side calls to our own API routes.

import type { ChatRequest, ModelsResponse, StreamEvent } from "@/lib/types";

async function errorMessage(res: Response): Promise<string> {
  try {
    const json = await res.json();
    if (json?.error) return json.error;
  } catch {
    // ignore
  }
  return `Request failed (${res.status})`;
}

export async function fetchProviders(): Promise<ModelsResponse> {
  const res = await fetch("/api/models", { cache: "no-store" });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json();
}

/** Upload audio to /api/transcribe and return the recognised text. */
export async function transcribeAudio(audio: Blob, filename: string): Promise<string> {
  const form = new FormData();
  form.append("file", audio, filename);
  let res: Response;
  try {
    res = await fetch("/api/transcribe", { method: "POST", body: form });
  } catch {
    throw new Error("Couldn't reach the server to transcribe audio");
  }
  if (!res.ok) throw new Error(await errorMessage(res));
  return ((await res.json()).text ?? "").trim();
}

/** POST /api/chat and call onEvent for each streamed event. */
export async function streamChat(
  body: ChatRequest,
  signal: AbortSignal,
  onEvent: (e: StreamEvent) => void,
): Promise<void> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(await errorMessage(res));

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.trim()) onEvent(JSON.parse(line) as StreamEvent);
    }
  }
}

export async function generateTitle(provider: string, model: string, text: string): Promise<string | null> {
  try {
    const res = await fetch("/api/title", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, model, text }),
    });
    if (!res.ok) return null;
    return (await res.json()).title ?? null;
  } catch {
    return null;
  }
}
