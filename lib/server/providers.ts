// Provider registry. Every provider speaks the OpenAI-compatible API
// (`/v1/models`, `/v1/chat/completions`), so a provider is just config.
//
// Providers come from two places:
//   1. environment variables (GROQ_API_KEY, LMSTUDIO_BASE_URL, …), and
//   2. the admin Settings page, stored in MongoDB (keys encrypted).
// Base URLs never come from a chat request, so ordinary users can't make the
// server reach arbitrary hosts; only admins can add connections.

import { decrypt } from "./crypto";
import { getSettings } from "./settings";
import type { ProviderConfig, ProviderType } from "./mongo";

export interface Provider {
  id: string;
  name: string;
  type: ProviderType | "mock";
  /** Where it was configured: env vars or the Settings page. */
  source: "env" | "settings";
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
  /** Set when the stored config can't be used (e.g. API key can't be decrypted). */
  configError?: string;
}

const NON_CHAT = /embed|whisper|tts|guard|orpheus|playai|rerank/i;
const GROQ_URL = "https://api.groq.com/openai/v1";
const GROQ_DEFAULTS = ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b", "qwen/qwen3-32b"];

export function withV1(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  return /\/v1$/.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

/** Default server address for each provider type (shown in the Settings form). */
export const DEFAULT_BASE_URL: Record<ProviderType, string> = {
  groq: GROQ_URL,
  lmstudio: "http://localhost:1234/v1",
  ollama: "http://localhost:11434/v1",
  openai: "",
};

function headersFor(key?: string, basicAuth?: string): Record<string, string> {
  const headers: Record<string, string> = {
    // Skips ngrok's browser-warning interstitial on free tunnels; ignored elsewhere.
    "ngrok-skip-browser-warning": "true",
  };
  if (basicAuth) headers.Authorization = `Basic ${Buffer.from(basicAuth).toString("base64")}`;
  else if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

// ---------- from environment variables ----------

/**
 * A self-hosted OpenAI-compatible server (LM Studio, Ollama, vLLM, …),
 * configured with `<PREFIX>_BASE_URL` and optionally `<PREFIX>_API_KEY`
 * (sent as a Bearer token) or `<PREFIX>_BASIC_AUTH` ("user:pass", e.g. for an
 * ngrok tunnel started with --basic-auth). Basic auth wins if both are set.
 */
function selfHostedFromEnv(prefix: string, id: string, type: ProviderType, defaultName: string): Provider | null {
  const baseURL = process.env[`${prefix}_BASE_URL`];
  if (!baseURL) return null;
  const defaultModel = process.env[`${prefix}_DEFAULT_MODEL`];
  return {
    id,
    name: process.env[`${prefix}_NAME`] || defaultName,
    type,
    source: "env",
    baseURL: withV1(baseURL),
    headers: headersFor(process.env[`${prefix}_API_KEY`], process.env[`${prefix}_BASIC_AUTH`]),
    defaultModels: defaultModel ? [defaultModel] : [],
    // Self-hosted servers may load the model into memory on the first request.
    firstByteTimeoutMs: 180_000,
    hideModel: (m) => NON_CHAT.test(m),
    ...(type === "lmstudio" && { lmStudio: { showUnloaded: process.env[`${prefix}_SHOW_UNLOADED`] === "1" } }),
  };
}

export function envProviders(): Provider[] {
  const providers: Provider[] = [];
  if (process.env.GROQ_API_KEY) {
    providers.push({
      id: "groq",
      name: "Groq",
      type: "groq",
      source: "env",
      baseURL: GROQ_URL,
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      // Groq's lineup changes over time, so try a few strong general-purpose models.
      defaultModels: process.env.GROQ_DEFAULT_MODEL ? [process.env.GROQ_DEFAULT_MODEL] : GROQ_DEFAULTS,
      firstByteTimeoutMs: 30_000,
      hideModel: (m) => NON_CHAT.test(m),
    });
  }
  for (const p of [
    selfHostedFromEnv("LMSTUDIO", "lmstudio", "lmstudio", "LM Studio"),
    selfHostedFromEnv("OLLAMA", "ollama", "ollama", "Ollama"),
  ]) {
    if (p) providers.push(p);
  }
  return providers;
}

// ---------- from the Settings page ----------

/** Turn a stored connection into a usable provider (decrypting its key). */
export function fromConfig(cfg: ProviderConfig): Provider {
  let key: string | undefined;
  let configError: string | undefined;
  if (cfg.apiKeyEnc) {
    try {
      key = decrypt(cfg.apiKeyEnc);
    } catch {
      configError = `${cfg.name}: the saved API key can't be decrypted. Was ENCRYPTION_KEY changed? Re-enter the key in Settings.`;
    }
  }
  return buildProvider(cfg, key, configError);
}

/** A provider from settings fields plus a plaintext key (also used by "Test connection"). */
export function buildProvider(
  cfg: Pick<ProviderConfig, "id" | "name" | "type" | "baseURL" | "defaultModel" | "showUnloaded">,
  key?: string,
  configError?: string,
): Provider {
  return {
    id: cfg.id,
    name: cfg.name,
    type: cfg.type,
    source: "settings",
    baseURL: withV1(cfg.baseURL || DEFAULT_BASE_URL[cfg.type]),
    headers: headersFor(key),
    defaultModels: cfg.defaultModel ? [cfg.defaultModel] : cfg.type === "groq" ? GROQ_DEFAULTS : [],
    firstByteTimeoutMs: cfg.type === "groq" ? 30_000 : 180_000,
    hideModel: (m) => NON_CHAT.test(m),
    ...(cfg.type === "lmstudio" && { lmStudio: { showUnloaded: cfg.showUnloaded === true } }),
    configError,
  };
}

const MOCK: Provider = {
  id: "mock",
  name: "Mock (no model)",
  type: "mock",
  source: "env",
  baseURL: "",
  headers: {},
  defaultModels: [],
  firstByteTimeoutMs: 0,
  hideModel: () => false,
  mock: true,
};

/** All enabled providers: env first, then Settings, then the mock if needed. */
export async function getProviders(): Promise<Provider[]> {
  const settings = await getSettings();
  const providers = [...envProviders(), ...settings.providers.filter((c) => c.enabled).map(fromConfig)];
  // The mock streams canned replies with no model behind it: on when asked
  // for, or when nothing else is configured so a fresh install still works.
  if (process.env.MOCK_PROVIDER === "1" || providers.length === 0) providers.push(MOCK);
  return providers;
}

export async function getProvider(id: string): Promise<Provider | undefined> {
  return (await getProviders()).find((p) => p.id === id);
}

// ---------- speech-to-text ----------

/** A speech-to-text backend speaking OpenAI's /v1/audio/transcriptions API. */
export interface Transcriber {
  name: string;
  baseURL: string;
  headers: Record<string, string>;
  model: string;
}

/**
 * `STT_BASE_URL` (+ `STT_API_KEY` / `STT_BASIC_AUTH`, `STT_MODEL`) selects any
 * Whisper-compatible server, e.g. one running in a Colab notebook. Otherwise
 * Groq's hosted Whisper, with the Groq key from env or from Settings.
 */
export async function getTranscriber(): Promise<Transcriber | null> {
  if (process.env.STT_BASE_URL) {
    return {
      name: "Speech-to-text server",
      baseURL: withV1(process.env.STT_BASE_URL),
      headers: headersFor(process.env.STT_API_KEY, process.env.STT_BASIC_AUTH),
      model: process.env.STT_MODEL || "whisper-1",
    };
  }
  const groq =
    envProviders().find((p) => p.type === "groq") ??
    (await getSettings()).providers.filter((c) => c.enabled && c.type === "groq" && c.apiKeyEnc).map(fromConfig).find((p) => !p.configError);
  if (!groq) return null;
  return {
    name: "Groq Whisper",
    baseURL: groq.baseURL,
    headers: groq.headers,
    model: process.env.STT_MODEL || "whisper-large-v3-turbo",
  };
}
