// Types shared between the browser and the API routes.

export type Role = "system" | "user" | "assistant";

/** OpenAI-style multimodal content: text plus images (as data: URLs). */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: Role;
  content: string | ContentPart[];
}

/** Response of GET /api/models. */
export interface ModelsResponse {
  providers: ProviderStatus[];
  /** Whether POST /api/transcribe has a speech-to-text backend configured. */
  transcription: boolean;
}

export interface ModelInfo {
  id: string;
  /** LM Studio only: false = downloaded but not in memory (slow first reply). */
  loaded?: boolean;
  /** Whether the model accepts images, when the provider says so. */
  vision?: boolean;
}

export interface ProviderStatus {
  id: string;
  name: string;
  online: boolean;
  models: ModelInfo[];
  /** Preferred model when starting a new chat, if the provider offers it. */
  defaultModel?: string;
  error?: string;
}

export interface ChatRequest {
  provider: string;
  model: string;
  messages: ChatMessage[];
  temperature?: number;
}

/** One line of the NDJSON stream returned by POST /api/chat. */
export type StreamEvent =
  | { type: "delta"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "done"; completionTokens?: number; finishReason?: string }
  | { type: "error"; message: string };

// --- Chat data (stored in MongoDB, scoped to the logged-in user) ---

export interface User {
  id: string;
  email: string;
  name: string;
  /** Can open the Settings page (role "admin" or listed in ADMIN_EMAILS). */
  isAdmin: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  /** False until the model-generated title has been applied. */
  titled: boolean;
  provider: string;
  model: string;
  systemPrompt: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

/** A file attached to a user message, processed in the browser before sending. */
export interface Attachment {
  id: string;
  kind: "image" | "document" | "audio";
  name: string;
  mimeType: string;
  /** Original file size in bytes. */
  size: number;
  /** image: resized JPEG as a data: URL (what gets sent to the model). */
  dataUrl?: string;
  /** document: extracted text. audio: transcript. */
  text?: string;
  /** True when the extracted text was cut to fit the size limit. */
  truncated?: boolean;
  /** audio: id of the original recording in storage (served by /api/files/[id]). */
  fileId?: string;
  /** audio, browser only: the recording before it has been uploaded. Never sent to the API. */
  blob?: Blob;
}

export interface StoredMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  attachments?: Attachment[];
  reasoning?: string;
  /** Which provider/model wrote this (assistant messages). */
  provider?: string;
  model?: string;
  tokensPerSec?: number;
  tokensEstimated?: boolean;
  /** Set when generation failed or was stopped; content may be partial. */
  error?: string;
  stopped?: boolean;
  createdAt: number;
}

// --- Admin settings ---

export type ProviderType = "groq" | "lmstudio" | "ollama" | "openai";

/** A provider as shown on the Settings page. API keys are never included, only a masked hint. */
export interface ProviderSettingView {
  id: string;
  name: string;
  type: ProviderType;
  baseURL: string;
  enabled: boolean;
  defaultModel?: string;
  showUnloaded?: boolean;
  /** e.g. "gsk_••••3f2a"; undefined when no key is stored. */
  keyHint?: string;
  /** "env": configured with environment variables (read-only in the UI). */
  source: "env" | "settings";
}

export interface AdminSettings {
  /** Private mode: only admins can log in or use the app. */
  adminsOnly: boolean;
  /** PRIVATE_MODE is set in the environment, so private mode can't be switched off here. */
  privateModeLocked: boolean;
  allowSignups: boolean;
  providers: ProviderSettingView[];
  /** False when ENCRYPTION_KEY is missing: API keys can't be saved. */
  encryptionReady: boolean;
  /** Name of the speech-to-text backend in use, if any. */
  transcription: string | null;
  defaultBaseURLs: Record<ProviderType, string>;
}

/** Body for creating/updating a provider. apiKey: undefined = keep, null or "" = remove. */
export interface ProviderInput {
  name: string;
  type: ProviderType;
  baseURL: string;
  apiKey?: string | null;
  enabled: boolean;
  defaultModel?: string;
  showUnloaded?: boolean;
}

export interface ProviderTestResult {
  ok: boolean;
  models?: string[];
  error?: string;
}
