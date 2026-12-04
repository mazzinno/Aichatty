// Talking to OpenAI-compatible servers: list models, stream a chat
// completion, and run a short non-streamed completion (used for titles).

import type { ChatMessage, ModelInfo, StreamEvent } from "@/lib/types";
import type { Provider, Transcriber } from "./providers";
import { mockComplete, mockStream } from "./mock";
import { looksLikeVisionModel } from "@/lib/models";

export class UpstreamError extends Error {}

interface CompletionParams {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
}

/** Turn fetch/network failures into messages a user can act on. */
function describeFetchError(provider: { name: string }, err: unknown): string {
  if (err instanceof UpstreamError) return err.message;
  if (err instanceof Error) {
    if (err.name === "TimeoutError") return `${provider.name} did not respond in time.`;
    // Node's fetch puts the real reason in `cause` (an AggregateError when
    // several addresses were tried, e.g. IPv6 and IPv4 for "localhost").
    const cause = err.cause as { code?: string; message?: string; errors?: { code?: string }[] } | undefined;
    const code = cause?.code ?? cause?.errors?.find((e) => e.code)?.code;
    if (code === "ECONNREFUSED") return `${provider.name} refused the connection — is the server running?`;
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") return `${provider.name}'s address could not be resolved — check the URL.`;
    if (code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") return `${provider.name} did not respond in time.`;
    if (code) return `${provider.name} is unreachable (${code}).`;
    if (cause?.message) return `${provider.name} is unreachable (${cause.message}).`;
    return `${provider.name}: ${err.message}`;
  }
  return `${provider.name}: unknown error`;
}

function cutOffMessage(provider: { name: string }): string {
  return `${provider.name} closed the connection before the reply finished. The model server may have crashed or restarted, or the network link to it dropped. The text so far is kept.`;
}

/** A reply that broke off mid-stream (Node reports a dropped connection as "terminated"). */
function describeStreamError(provider: { name: string }, err: unknown): string {
  const cause = (err as { cause?: { code?: string } })?.cause;
  if (err instanceof Error && (err.message === "terminated" || cause?.code === "UND_ERR_SOCKET")) {
    return cutOffMessage(provider);
  }
  return `${provider.name}: the reply stream broke off (${err instanceof Error ? err.message : "unknown error"}). The text so far is kept.`;
}

async function errorFromResponse(provider: { name: string }, res: Response): Promise<UpstreamError> {
  const text = await res.text().catch(() => "");
  let detail = text.slice(0, 300);
  try {
    const json = JSON.parse(text);
    detail = json?.error?.message ?? (typeof json?.error === "string" ? json.error : detail);
  } catch {
    // not JSON — keep the raw text
  }
  if (res.status === 401 || res.status === 403) {
    detail = `authentication failed (${res.status}) — check the API key / credentials.`;
  } else if (res.status === 429) {
    detail = `rate limited (429). ${detail}`;
  } else {
    detail = `${res.status} ${detail}`.trim();
  }
  return new UpstreamError(`${provider.name}: ${detail}`);
}

async function getJson(provider: Provider, url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { headers: provider.headers, signal: AbortSignal.timeout(8000), cache: "no-store" });
  } catch (err) {
    throw new UpstreamError(describeFetchError(provider, err));
  }
  if (!res.ok) throw await errorFromResponse(provider, res);
  return res.json();
}

interface LmStudioModel {
  id?: string;
  type?: string; // "llm" | "vlm" | "embeddings"
  state?: string; // "loaded" | "not-loaded"
}

/**
 * LM Studio's OpenAI-compatible /v1/models lists every *downloaded* model
 * (picking one loads it on demand, which can take minutes). Its native
 * /api/v0/models says which are loaded and which accept images, so prefer that.
 * Returns null if the server doesn't have that API (not LM Studio, or too old).
 */
async function listLmStudioModels(provider: Provider, showUnloaded: boolean): Promise<ModelInfo[] | null> {
  const root = provider.baseURL.replace(/\/v1$/, "");
  let json: { data?: LmStudioModel[] };
  try {
    json = (await getJson(provider, `${root}/api/v0/models`)) as { data?: LmStudioModel[] };
  } catch (err) {
    // Unreachable server: report it. Anything else (404 etc.): fall back to /v1/models.
    if (err instanceof UpstreamError && /unreachable|refused|resolved|in time/.test(err.message)) throw err;
    return null;
  }
  if (!Array.isArray(json.data)) return null;

  const chat = json.data
    .filter((m): m is LmStudioModel & { id: string } => typeof m.id === "string")
    .filter((m) => (m.type === "llm" || m.type === "vlm") && !provider.hideModel(m.id))
    .map((m): ModelInfo => ({ id: m.id, loaded: m.state === "loaded", vision: m.type === "vlm" }));

  // Normally only loaded models. If nothing is loaded, list the downloaded
  // ones anyway (marked) so the app stays usable.
  const loaded = chat.filter((m) => m.loaded);
  return showUnloaded || loaded.length === 0 ? chat : loaded;
}

export async function listModels(provider: Provider): Promise<ModelInfo[]> {
  if (provider.mock) return [{ id: "mock-echo", vision: true }];
  if (provider.configError) throw new UpstreamError(provider.configError);

  let models: ModelInfo[] | null = null;
  if (provider.lmStudio) models = await listLmStudioModels(provider, provider.lmStudio.showUnloaded);
  if (!models) {
    const json = (await getJson(provider, `${provider.baseURL}/models`)) as { data?: { id?: unknown }[] };
    models = (json.data ?? [])
      .map((m) => m.id)
      .filter((id): id is string => typeof id === "string" && !provider.hideModel(id))
      .map((id) => ({ id, vision: looksLikeVisionModel(id) }));
  }
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

/** POST /chat/completions, aborting if no response headers arrive in time. */
async function post(provider: Provider, body: object, signal: AbortSignal): Promise<Response> {
  if (provider.configError) throw new UpstreamError(provider.configError);
  // The timeout only covers the wait for response headers. It must not be an
  // AbortSignal.timeout() passed to fetch: that keeps running while the body
  // streams and would cut off any reply that takes longer to generate.
  const timeout = new AbortController();
  const timer = setTimeout(
    () => timeout.abort(new DOMException("The operation timed out.", "TimeoutError")),
    provider.firstByteTimeoutMs,
  );
  let res: Response;
  try {
    res = await fetch(`${provider.baseURL}/chat/completions`, {
      method: "POST",
      headers: { ...provider.headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, timeout.signal]),
      cache: "no-store",
    });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new UpstreamError(describeFetchError(provider, err));
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw await errorFromResponse(provider, res);
  return res;
}

interface ChunkJson {
  error?: { message?: string } | string;
  choices?: {
    delta?: { content?: string | null; reasoning?: string | null; reasoning_content?: string | null };
    finish_reason?: string | null;
  }[];
  usage?: { completion_tokens?: number } | null;
  x_groq?: { usage?: { completion_tokens?: number } };
}

/** Stream a chat completion as normalised events. Throws UpstreamError on failure. */
export async function* streamCompletion(
  provider: Provider,
  params: CompletionParams,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  if (provider.mock) {
    yield* mockStream(params.messages, signal);
    return;
  }

  const res = await post(
    provider,
    {
      model: params.model,
      messages: params.messages,
      stream: true,
      ...(params.temperature !== undefined && { temperature: params.temperature }),
      ...(params.maxTokens !== undefined && { max_tokens: params.maxTokens }),
    },
    signal,
  );
  if (!res.body) throw new UpstreamError(`${provider.name}: empty response body`);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let completionTokens: number | undefined;
  let finishReason: string | undefined;

  try {
    while (true) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (signal.aborted) throw err;
        throw new UpstreamError(describeStreamError(provider, err));
      }
      const { value, done } = chunk;
      if (done) break;
      buffer += value;

      let newline: number;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("data:")) continue; // comments, event names, keep-alives
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          yield { type: "done", completionTokens, finishReason };
          return;
        }

        let chunk: ChunkJson;
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        if (chunk.error) {
          const msg = typeof chunk.error === "string" ? chunk.error : chunk.error.message;
          throw new UpstreamError(`${provider.name}: ${msg ?? "stream error"}`);
        }

        const choice = chunk.choices?.[0];
        const reasoning = choice?.delta?.reasoning ?? choice?.delta?.reasoning_content;
        if (reasoning) yield { type: "reasoning", text: reasoning };
        if (choice?.delta?.content) yield { type: "delta", text: choice.delta.content };
        if (choice?.finish_reason) finishReason = choice.finish_reason;

        const usage = chunk.usage ?? chunk.x_groq?.usage;
        if (usage?.completion_tokens) completionTokens = usage.completion_tokens;
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }

  // Some servers close the stream without sending [DONE], but every finished
  // reply carries a finish_reason. With neither, the stream was cut off.
  if (!finishReason) {
    throw new UpstreamError(
      cutOffMessage(provider),
    );
  }
  yield { type: "done", completionTokens, finishReason };
}

/** A short, non-streamed completion. Returns the message content. */
export async function complete(
  provider: Provider,
  params: CompletionParams,
  signal: AbortSignal,
): Promise<string> {
  if (provider.mock) return mockComplete(params.messages);
  const res = await post(
    provider,
    {
      model: params.model,
      messages: params.messages,
      stream: false,
      ...(params.temperature !== undefined && { temperature: params.temperature }),
      ...(params.maxTokens !== undefined && { max_tokens: params.maxTokens }),
    },
    signal,
  );
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return json.choices?.[0]?.message?.content ?? "";
}

/** Send audio to a Whisper-compatible /audio/transcriptions endpoint. */
export async function transcribe(stt: Transcriber, file: File, signal: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append("file", file, file.name || "audio.webm");
  form.append("model", stt.model);
  form.append("response_format", "json");

  let res: Response;
  try {
    res = await fetch(`${stt.baseURL}/audio/transcriptions`, {
      method: "POST",
      headers: stt.headers, // fetch sets the multipart Content-Type itself
      body: form,
      signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
      cache: "no-store",
    });
  } catch (err) {
    if (signal.aborted) throw err;
    throw new UpstreamError(describeFetchError(stt, err));
  }
  if (!res.ok) throw await errorFromResponse(stt, res);
  const json = (await res.json()) as { text?: string };
  return (json.text ?? "").trim();
}
