// Request-body validation for the API routes.

import type { ChatMessage } from "@/lib/types";

const MAX_MESSAGES = 200;
const MAX_TOTAL_CHARS = 400_000;
const MAX_IMAGES = 8;
const MAX_IMAGE_CHARS = 6_000_000; // ~4.5 MB of base64; the browser resizes images well below this
const ROLES = new Set(["system", "user", "assistant"]);

export class BadRequest extends Error {}

export function str(value: unknown, field: string, max = 200): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    throw new BadRequest(`"${field}" must be a non-empty string`);
  }
  return value;
}

/**
 * Content is a string, or (for messages with images) an array of
 * { type: "text", text } and { type: "image_url", image_url: { url } } parts.
 * Images must be inline data: URLs, so the server never fetches remote URLs.
 */
function content(value: unknown, i: number, budget: { chars: number; images: number }): ChatMessage["content"] {
  if (typeof value === "string") {
    budget.chars += value.length;
    return value;
  }
  if (!Array.isArray(value) || value.length === 0) throw new BadRequest(`messages[${i}].content is invalid`);
  return value.map((part) => {
    if (part?.type === "text" && typeof part.text === "string") {
      budget.chars += part.text.length;
      return { type: "text", text: part.text };
    }
    const url = part?.image_url?.url;
    if (part?.type === "image_url" && typeof url === "string" && url.startsWith("data:image/")) {
      if (url.length > MAX_IMAGE_CHARS) throw new BadRequest("An image is too large");
      budget.images++;
      return { type: "image_url", image_url: { url } };
    }
    throw new BadRequest(`messages[${i}] has an invalid content part`);
  });
}

export function messages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MESSAGES) {
    throw new BadRequest(`"messages" must be an array of 1–${MAX_MESSAGES} items`);
  }
  const budget = { chars: 0, images: 0 };
  const out = value.map((m, i) => {
    if (!m || typeof m !== "object" || !ROLES.has(m.role)) {
      throw new BadRequest(`messages[${i}] must be { role, content }`);
    }
    return { role: m.role, content: content(m.content, i, budget) } as ChatMessage;
  });
  if (budget.chars > MAX_TOTAL_CHARS) throw new BadRequest("Conversation is too long");
  if (budget.images > MAX_IMAGES) throw new BadRequest(`At most ${MAX_IMAGES} images per request`);
  return out;
}

export function temperature(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !(value >= 0 && value <= 2)) {
    throw new BadRequest(`"temperature" must be a number between 0 and 2`);
  }
  return value;
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (body && typeof body === "object") return body;
  } catch {
    // fall through
  }
  throw new BadRequest("Body must be a JSON object");
}

export function badRequest(err: unknown): Response {
  if (err instanceof BadRequest) return Response.json({ error: err.message }, { status: 400 });
  throw err;
}
