// Provider registry. Every provider speaks the OpenAI-compatible API
// (`/v1/models`, `/v1/chat/completions`), so a provider is just config.
// A provider is enabled only when its env vars are set, and base URLs come
// only from env — never from the request — so the server can't be used to
// reach arbitrary hosts.

export interface Provider {
  id: string;
  name: string;
  /** Base URL ending in /v1 (no trailing slash). Empty for the mock provider. */
  baseURL: string;
  headers: Record<string, string>;
  /** Preferred models for new chats, best first; the first one the provider lists wins. */
  defaultModels: string[];
  /** How long to wait for the upstream to start responding. */
  firstByteTimeoutMs: number;
  /** Hide non-chat models (embeddings, speech, guard models) from the picker. */
  hideModel: (id: string) => boolean;
  mock?: boolean;
  /**
   * LM Studio: ask its native API (/api/v0/models) which models are actually
   * loaded, instead of listing every downloaded model.
   */
  lmStudio?: { showUnloaded: boolean };
}

const NON_CHAT = /embed|whisper|tts|guard|orpheus|playai|rerank/i;

function withV1(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  return /\/v1$/.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

/**
 * A self-hosted OpenAI-compatible server (LM Studio, Ollama, vLLM, …),
 * configured with `<PREFIX>_BASE_URL` and optionally `<PREFIX>_API_KEY`
 * (sent as a Bearer token) or `<PREFIX>_BASIC_AUTH` ("user:pass", e.g. for an
 * ngrok tunnel started with --basic-auth). Basic auth wins if both are set.
 */
function authHeaders(prefix: string): Record<string, string> {
  const headers: Record<string, string> = {
    // Skips ngrok's browser-warning interstitial on free tunnels; ignored elsewhere.
    "ngrok-skip-browser-warning": "true",
  };
  const basic = process.env[`${prefix}_BASIC_AUTH`];
  const key = process.env[`${prefix}_API_KEY`];
  if (basic) headers.Authorization = `Basic ${Buffer.from(basic).toString("base64")}`;
  else if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function selfHosted(prefix: string, id: string, defaultName: string): Provider | null {
  const baseURL = process.env[`${prefix}_BASE_URL`];
  if (!baseURL) return null;

  return {
    id,
    name: process.env[`${prefix}_NAME`] || defaultName,
    baseURL: withV1(baseURL),
    headers: authHeaders(prefix),
    defaultModels: process.env[`${prefix}_DEFAULT_MODEL`] ? [process.env[`${prefix}_DEFAULT_MODEL`]!] : [],
    // Self-hosted servers may load the model into memory on the first request.
    firstByteTimeoutMs: 180_000,
    hideModel: (m) => NON_CHAT.test(m),
  };
}

export function getProviders(): Provider[] {
  const providers: Provider[] = [];

  if (process.env.GROQ_API_KEY) {
    providers.push({
      id: "groq",
      name: "Groq",
      baseURL: "https://api.groq.com/openai/v1",
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      // Groq's lineup changes over time, so try a few strong general-purpose models.
      defaultModels: process.env.GROQ_DEFAULT_MODEL
        ? [process.env.GROQ_DEFAULT_MODEL]
        : ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b", "qwen/qwen3-32b"],
      firstByteTimeoutMs: 30_000,
      hideModel: (m) => NON_CHAT.test(m),
    });
  }

  const lmStudio = selfHosted("LMSTUDIO", "lmstudio", "LM Studio");
  if (lmStudio) lmStudio.lmStudio = { showUnloaded: process.env.LMSTUDIO_SHOW_UNLOADED === "1" };

  for (const p of [lmStudio, selfHosted("OLLAMA", "ollama", "Ollama")]) {
    if (p) providers.push(p);
  }

  // The mock provider streams canned replies with no model behind it. It is on
  // when explicitly requested, or when nothing else is configured so a fresh
  // clone still works.
  if (process.env.MOCK_PROVIDER === "1" || providers.length === 0) {
    providers.push({
      id: "mock",
      name: "Mock (no model)",
      baseURL: "",
      headers: {},
      defaultModels: [],
      firstByteTimeoutMs: 0,
      hideModel: () => false,
      mock: true,
    });
  }

  return providers;
}

export function getProvider(id: string): Provider | undefined {
  return getProviders().find((p) => p.id === id);
}

/** A speech-to-text backend speaking OpenAI's /v1/audio/transcriptions API. */
export interface Transcriber {
  name: string;
  baseURL: string;
  headers: Record<string, string>;
  model: string;
}

/**
 * `STT_BASE_URL` (+ `STT_API_KEY` / `STT_BASIC_AUTH`, `STT_MODEL`) selects any
 * Whisper-compatible server, e.g. one running in a Colab notebook. Otherwise,
 * if a Groq key is set, Groq's hosted Whisper is used.
 */
export function getTranscriber(): Transcriber | null {
  if (process.env.STT_BASE_URL) {
    return {
      name: "Speech-to-text server",
      baseURL: withV1(process.env.STT_BASE_URL),
      headers: authHeaders("STT"),
      model: process.env.STT_MODEL || "whisper-1",
    };
  }
  if (process.env.GROQ_API_KEY) {
    return {
      name: "Groq Whisper",
      baseURL: "https://api.groq.com/openai/v1",
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      model: process.env.STT_MODEL || "whisper-large-v3-turbo",
    };
  }
  return null;
}
