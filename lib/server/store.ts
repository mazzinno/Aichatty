// Conversations and messages in MongoDB. Every query is scoped to a userId,
// so one account can never read or change another account's data.

import { ObjectId } from "mongodb";
import { collections, type ConversationDoc, type MessageDoc } from "./mongo";
import { NotFound } from "./auth";
import { BadRequest } from "./validate";
import type { Attachment, Conversation, StoredMessage } from "@/lib/types";

// ---------- validation helpers ----------

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_MESSAGE_BYTES = 12 * 1024 * 1024; // stay well under MongoDB's 16 MB document limit

function id(value: unknown, field = "id"): string {
  if (typeof value !== "string" || !ID.test(value)) throw new BadRequest(`Invalid ${field}`);
  return value;
}
function str(value: unknown, field: string, max: number, allowEmpty = true): string {
  if (typeof value !== "string" || value.length > max || (!allowEmpty && !value.trim())) {
    throw new BadRequest(`Invalid ${field}`);
  }
  return value;
}
function optStr(value: unknown, field: string, max: number): string | undefined {
  return value === undefined || value === null ? undefined : str(value, field, max);
}
function bool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new BadRequest(`Invalid ${field}`);
  return value;
}
function optNum(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new BadRequest(`Invalid ${field}`);
  return value;
}

// The API never exposes userId: drop it and rename _id → id.
function toConversation(doc: ConversationDoc): Conversation {
  const { _id, ...rest } = doc;
  delete (rest as Partial<ConversationDoc>).userId;
  return { id: _id, ...rest };
}
function toMessage(doc: MessageDoc): StoredMessage {
  const { _id, ...rest } = doc;
  delete (rest as Partial<MessageDoc>).userId;
  return { id: _id, ...rest };
}

// ---------- conversations ----------

export async function listConversations(userId: ObjectId): Promise<Conversation[]> {
  const { conversations } = await collections();
  const docs = await conversations.find({ userId }).sort({ updatedAt: -1 }).limit(500).toArray();
  return docs.map(toConversation);
}

export async function getConversation(userId: ObjectId, conversationId: string): Promise<Conversation> {
  const { conversations } = await collections();
  const doc = await conversations.findOne({ _id: id(conversationId), userId });
  if (!doc) throw new NotFound("Conversation not found");
  return toConversation(doc);
}

export async function createConversation(userId: ObjectId, body: Record<string, unknown>): Promise<Conversation> {
  const now = Date.now();
  const doc: ConversationDoc = {
    _id: id(body.id),
    userId,
    title: str(body.title, "title", 200, false),
    titled: false,
    provider: str(body.provider, "provider", 50, false),
    model: str(body.model, "model", 200, false),
    systemPrompt: str(body.systemPrompt ?? "", "systemPrompt", 20_000),
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };
  const { conversations } = await collections();
  try {
    await conversations.insertOne(doc);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new BadRequest("Conversation id already exists");
    throw err;
  }
  return toConversation(doc);
}

export async function updateConversation(
  userId: ObjectId,
  conversationId: string,
  body: Record<string, unknown>,
): Promise<Conversation> {
  const set: Partial<ConversationDoc> = {};
  if ("title" in body) set.title = str(body.title, "title", 200, false);
  if ("titled" in body) set.titled = bool(body.titled, "titled");
  if ("pinned" in body) set.pinned = bool(body.pinned, "pinned");
  if ("provider" in body) set.provider = str(body.provider, "provider", 50, false);
  if ("model" in body) set.model = str(body.model, "model", 200, false);
  if ("systemPrompt" in body) set.systemPrompt = str(body.systemPrompt, "systemPrompt", 20_000);
  const { conversations } = await collections();
  const doc = await conversations.findOneAndUpdate(
    { _id: id(conversationId), userId },
    { $set: set },
    { returnDocument: "after" },
  );
  if (!doc) throw new NotFound("Conversation not found");
  return toConversation(doc);
}

export async function deleteConversation(userId: ObjectId, conversationId: string): Promise<void> {
  const { conversations, messages, files } = await collections();
  const convId = id(conversationId);
  const result = await conversations.deleteOne({ _id: convId, userId });
  if (result.deletedCount === 0) throw new NotFound("Conversation not found");
  // Remove stored audio files belonging to this conversation's messages.
  const msgs = await messages.find({ conversationId: convId, userId }, { projection: { attachments: 1 } }).toArray();
  const fileIds = msgs.flatMap((m) => m.attachments ?? []).flatMap((a) => (a.fileId ? [a.fileId] : []));
  await Promise.all(fileIds.map((f) => files.delete(new ObjectId(f)).catch(() => {})));
  await messages.deleteMany({ conversationId: convId, userId });
}

// ---------- messages ----------

export async function listMessages(userId: ObjectId, conversationId: string): Promise<StoredMessage[]> {
  await getConversation(userId, conversationId); // 404 if not theirs
  const { messages } = await collections();
  const docs = await messages.find({ conversationId, userId }).sort({ createdAt: 1 }).toArray();
  return docs.map(toMessage);
}

async function attachment(userId: ObjectId, value: unknown, i: number): Promise<Attachment> {
  const a = (value ?? {}) as Record<string, unknown>;
  const kind = a.kind;
  if (kind !== "image" && kind !== "document" && kind !== "audio") throw new BadRequest(`attachments[${i}].kind`);
  const out: Attachment = {
    id: id(a.id, `attachments[${i}].id`),
    kind,
    name: str(a.name, "attachment name", 300, false),
    mimeType: str(a.mimeType ?? "", "attachment type", 200),
    size: optNum(a.size, "attachment size") ?? 0,
  };
  const dataUrl = optStr(a.dataUrl, "image", 6_000_000);
  if (dataUrl !== undefined) {
    if (!dataUrl.startsWith("data:image/")) throw new BadRequest("Images must be data: URLs");
    out.dataUrl = dataUrl;
  }
  const text = optStr(a.text, "attachment text", 100_000);
  if (text !== undefined) out.text = text;
  if (a.truncated === true) out.truncated = true;
  if (a.fileId !== undefined) {
    const fileId = str(a.fileId, "fileId", 24);
    if (!ObjectId.isValid(fileId)) throw new BadRequest("Invalid fileId");
    const { files } = await collections();
    const owned = await files.find({ _id: new ObjectId(fileId), "metadata.userId": userId }).limit(1).hasNext();
    if (!owned) throw new BadRequest("Unknown fileId");
    out.fileId = fileId;
  }
  return out;
}

export async function addMessage(
  userId: ObjectId,
  conversationId: string,
  body: Record<string, unknown>,
): Promise<StoredMessage> {
  await getConversation(userId, conversationId); // 404 if not theirs
  const role = body.role;
  if (role !== "user" && role !== "assistant") throw new BadRequest("Invalid role");
  const rawAttachments = body.attachments ?? [];
  if (!Array.isArray(rawAttachments) || rawAttachments.length > 8) throw new BadRequest("Invalid attachments");

  const doc: MessageDoc = {
    _id: id(body.id),
    userId,
    conversationId,
    role,
    content: str(body.content ?? "", "content", 400_000),
    createdAt: Date.now(),
  };
  if (rawAttachments.length) doc.attachments = await Promise.all(rawAttachments.map((a, i) => attachment(userId, a, i)));
  const reasoning = optStr(body.reasoning, "reasoning", 400_000);
  if (reasoning) doc.reasoning = reasoning;
  const provider = optStr(body.provider, "provider", 50);
  if (provider) doc.provider = provider;
  const model = optStr(body.model, "model", 200);
  if (model) doc.model = model;
  const tps = optNum(body.tokensPerSec, "tokensPerSec");
  if (tps !== undefined) doc.tokensPerSec = tps;
  if (body.tokensEstimated === true) doc.tokensEstimated = true;
  const error = optStr(body.error, "error", 2000);
  if (error) doc.error = error;
  if (body.stopped === true) doc.stopped = true;

  if (JSON.stringify(doc).length > MAX_MESSAGE_BYTES) throw new BadRequest("Message is too large");

  const { messages, conversations } = await collections();
  try {
    await messages.insertOne(doc);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new BadRequest("Message id already exists");
    throw err;
  }
  await conversations.updateOne({ _id: conversationId, userId }, { $set: { updatedAt: doc.createdAt } });
  return toMessage(doc);
}

export async function deleteMessage(userId: ObjectId, messageId: string): Promise<void> {
  const { messages, files } = await collections();
  const doc = await messages.findOneAndDelete({ _id: id(messageId), userId });
  if (!doc) throw new NotFound("Message not found");
  for (const a of doc.attachments ?? []) {
    if (a.fileId) await files.delete(new ObjectId(a.fileId)).catch(() => {});
  }
}
