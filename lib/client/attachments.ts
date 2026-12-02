// Turning dropped/picked files into attachments, and attachments into model
// input. Everything except audio transcription happens in the browser, so
// documents never need to be uploaded to our server just to be read.

import { newId } from "./ids";
import type { Attachment, ContentPart, StoredMessage } from "@/lib/types";


export const LIMITS = {
  files: 8, // per message
  imageBytes: 20 * 1024 * 1024,
  documentBytes: 20 * 1024 * 1024,
  audioBytes: 25 * 1024 * 1024, // Groq Whisper's limit
  /** Extracted text kept per document (~15k tokens). */
  documentChars: 60_000,
  /** Longest side of images sent to the model. */
  imagePixels: 1280,
};

const TEXT_EXT =
  /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|css|scss|js|jsx|mjs|ts|tsx|py|ipynb|java|kt|c|cc|cpp|h|hpp|cs|go|rs|rb|php|swift|dart|r|sql|sh|bash|ps1|bat|ya?ml|toml|ini|cfg|conf|log|env|vue|svelte|tex|srt|vtt)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|ogg|oga|opus|flac|webm|mpga|mpeg|aac)$/i;

export type AttachmentKind = Attachment["kind"];

export function classify(file: File): AttachmentKind | null {
  const type = file.type;
  if (type.startsWith("image/") && type !== "image/svg+xml") return "image";
  if (type.startsWith("audio/") || AUDIO_EXT.test(file.name)) return "audio";
  if (type === "application/pdf" || /\.pdf$/i.test(file.name)) return "document";
  if (/\.docx$/i.test(file.name)) return "document";
  if (type.startsWith("text/") || type === "application/json" || TEXT_EXT.test(file.name) || type === "image/svg+xml") {
    return "document";
  }
  return null;
}

/** Rough token count (~4 characters per token for English text). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Downscale to at most LIMITS.imagePixels and re-encode as JPEG. */
async function resizeImage(file: File): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This image format can't be read by the browser (try PNG or JPEG).");
  }
  const scale = Math.min(1, LIMITS.imagePixels / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable");
  ctx.fillStyle = "#fff"; // transparent PNGs would otherwise turn black in JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

async function extractPdf(file: File): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

async function extractDocx(file: File): Promise<string> {
  const mod = await import("mammoth");
  const mammoth = mod.default ?? mod;
  const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return value;
}

async function extractDocument(file: File): Promise<string> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return extractPdf(file);
  if (/\.docx$/i.test(file.name)) return extractDocx(file);
  return file.text();
}

/**
 * Process a file into an attachment. Throws an Error with a user-facing
 * message if the file is unsupported, too big, or unreadable.
 */
export async function processFile(
  file: File,
  transcribe: (audio: Blob, filename: string) => Promise<string>,
): Promise<Attachment> {
  const kind = classify(file);
  if (!kind) throw new Error("Unsupported file type");
  const base = { id: newId(), kind, name: file.name || kind, mimeType: file.type, size: file.size };

  if (kind === "image") {
    if (file.size > LIMITS.imageBytes) throw new Error(`Images must be under ${formatBytes(LIMITS.imageBytes)}`);
    return { ...base, dataUrl: await resizeImage(file) };
  }

  if (kind === "audio") {
    if (file.size > LIMITS.audioBytes) throw new Error(`Audio must be under ${formatBytes(LIMITS.audioBytes)}`);
    const text = await transcribe(file, file.name || "audio.webm");
    if (!text) throw new Error("No speech was recognised in this audio");
    return { ...base, text, blob: file };
  }

  if (file.size > LIMITS.documentBytes) throw new Error(`Documents must be under ${formatBytes(LIMITS.documentBytes)}`);
  let text: string;
  try {
    text = (await extractDocument(file)).replace(/\u0000/g, "").trim();
  } catch (err) {
    console.error(err);
    throw new Error("Couldn't read this document");
  }
  if (!text) throw new Error("No text found (scanned PDFs need OCR, which isn't supported yet)");
  const truncated = text.length > LIMITS.documentChars;
  return { ...base, text: truncated ? text.slice(0, LIMITS.documentChars) : text, truncated };
}

/** File names go inside name="…" attributes; keep them on one line without quotes. */
function safeName(name: string): string {
  return name.replace(/["\n\r<>]/g, "_");
}

/** Heuristic: does this model name look like it accepts images? */
export function looksLikeVisionModel(model: string): boolean {
  return /(^|[-_/.])(vl|vision|llava|bakllava|pixtral|moondream|minicpm-v|llama-4|gemma-3|qwen2\.5-omni|gpt-4o|mistral-small-3)/i.test(model);
}

/**
 * What the model sees for a user message. Documents and transcripts are
 * inlined as tagged text blocks ahead of the message. Images are sent as
 * image parts only when `includeImages` is true (the most recent message
 * with images); older ones become a short note, so history stays small.
 */
export function toModelContent(msg: StoredMessage, includeImages: boolean): string | ContentPart[] {
  const blocks: string[] = [];
  const images: string[] = [];
  for (const a of msg.attachments ?? []) {
    if (a.kind === "document") {
      const note = a.truncated ? "\n[…truncated: the file was longer than the app's limit]" : "";
      blocks.push(`<file name="${safeName(a.name)}">\n${a.text ?? ""}${note}\n</file>`);
    } else if (a.kind === "audio") {
      blocks.push(`<audio_transcript name="${safeName(a.name)}">\n${a.text ?? ""}\n</audio_transcript>`);
    } else if (a.kind === "image" && a.dataUrl) {
      if (includeImages) images.push(a.dataUrl);
      else blocks.push(`[Image "${safeName(a.name)}" was shared earlier in the conversation]`);
    }
  }
  const text = [...blocks, msg.content].filter((s) => s.trim()).join("\n\n");
  if (images.length === 0) return text;
  return [
    { type: "text", text: text || "(image attached)" },
    ...images.map((url): ContentPart => ({ type: "image_url", image_url: { url } })),
  ];
}

/** Text used to name a conversation whose first message may be only files. */
export function describeForTitle(msg: Pick<StoredMessage, "content" | "attachments">): string {
  if (msg.content.trim()) return msg.content;
  const audio = msg.attachments?.find((a) => a.kind === "audio")?.text;
  if (audio) return audio;
  return (msg.attachments ?? []).map((a) => a.name).join(", ");
}
