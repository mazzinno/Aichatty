// Admin settings: validating provider connections and presenting them safely.

import { randomBytes } from "node:crypto";
import { encrypt, keyHint } from "./crypto";
import { DEFAULT_BASE_URL, envProviders } from "./providers";
import { BadRequest } from "./validate";
import type { ProviderConfig, SettingsDoc } from "./mongo";
import type { ProviderInput, ProviderSettingView, ProviderType } from "@/lib/types";

const TYPES: ProviderType[] = ["groq", "lmstudio", "ollama", "openai"];

function text(value: unknown, field: string, max: number, required = false): string {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string" || value.length > max) throw new BadRequest(`Invalid ${field}`);
  const v = value.trim();
  if (required && !v) throw new BadRequest(`${field} is required`);
  return v;
}

/** Validate a create/update body. */
export function parseProviderInput(body: Record<string, unknown>): ProviderInput {
  const type = body.type as ProviderType;
  if (!TYPES.includes(type)) throw new BadRequest("Choose a provider type");
  const name = text(body.name, "Name", 40, true);
  let baseURL = text(body.baseURL, "Server address", 300) || DEFAULT_BASE_URL[type];
  if (!baseURL) throw new BadRequest("Server address is required");
  try {
    const url = new URL(baseURL);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
    baseURL = url.toString().replace(/\/+$/, "");
  } catch {
    throw new BadRequest("Server address must be a full http(s) URL, e.g. https://example.com/v1");
  }
  if (body.apiKey !== undefined && body.apiKey !== null && typeof body.apiKey !== "string") {
    throw new BadRequest("Invalid API key");
  }
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : body.apiKey === null ? null : undefined;
  if (apiKey && apiKey.length > 500) throw new BadRequest("API key is too long");
  return {
    name,
    type,
    baseURL,
    apiKey,
    enabled: body.enabled !== false,
    defaultModel: text(body.defaultModel, "Default model", 200) || undefined,
    showUnloaded: body.showUnloaded === true,
  };
}

/** Apply validated input to a stored config (new or existing). */
export function applyInput(input: ProviderInput, existing?: ProviderConfig): ProviderConfig {
  const now = Date.now();
  const slug = input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "provider";
  const cfg: ProviderConfig = {
    id: existing?.id ?? `${slug}-${randomBytes(3).toString("hex")}`,
    name: input.name,
    type: input.type,
    baseURL: input.baseURL,
    enabled: input.enabled,
    defaultModel: input.defaultModel,
    showUnloaded: input.type === "lmstudio" ? input.showUnloaded : undefined,
    apiKeyEnc: existing?.apiKeyEnc,
    keyHint: existing?.keyHint,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  if (input.apiKey) {
    cfg.apiKeyEnc = encrypt(input.apiKey); // throws EncryptionNotConfigured without ENCRYPTION_KEY
    cfg.keyHint = keyHint(input.apiKey);
  } else if (input.apiKey === null || input.apiKey === "") {
    delete cfg.apiKeyEnc;
    delete cfg.keyHint;
  }
  return cfg;
}

export function viewProviders(settings: SettingsDoc): ProviderSettingView[] {
  const fromEnv: ProviderSettingView[] = envProviders().map((p) => ({
    id: p.id,
    name: p.name,
    type: p.type as ProviderType,
    baseURL: p.baseURL,
    enabled: true,
    source: "env",
    keyHint: p.headers.Authorization ? "set in environment" : undefined,
  }));
  const fromSettings: ProviderSettingView[] = settings.providers.map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
    baseURL: c.baseURL,
    enabled: c.enabled,
    defaultModel: c.defaultModel,
    showUnloaded: c.showUnloaded,
    keyHint: c.keyHint,
    source: "settings",
  }));
  return [...fromEnv, ...fromSettings];
}
