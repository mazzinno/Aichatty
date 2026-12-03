// MongoDB connection, shared across requests (and across hot reloads in dev).

import { GridFSBucket, MongoClient, type Db, type ObjectId } from "mongodb";
import type { Conversation, StoredMessage } from "@/lib/types";

export class DatabaseNotConfigured extends Error {}

export interface UserDoc {
  _id: ObjectId;
  email: string;
  name: string;
  passwordHash: string;
  createdAt: Date;
  /** Admins can open Settings. Emails in ADMIN_EMAILS are admins regardless. */
  role?: "admin" | "user";
}

export type { ProviderType } from "@/lib/types";
import type { ProviderType } from "@/lib/types";

/** A provider connection added from the Settings page (not from env vars). */
export interface ProviderConfig {
  id: string;
  name: string;
  type: ProviderType;
  baseURL: string;
  /** AES-GCM encrypted API key (see crypto.ts). */
  apiKeyEnc?: string;
  /** Masked key for display, e.g. "gsk_••••3f2a". */
  keyHint?: string;
  enabled: boolean;
  defaultModel?: string;
  /** LM Studio: also list downloaded-but-unloaded models. */
  showUnloaded?: boolean;
  createdAt: number;
  updatedAt: number;
}

/** App-wide settings, a single document with _id "app". */
export interface SettingsDoc {
  _id: "app";
  allowSignups: boolean;
  /** Private mode: only admins can log in or use the app. */
  adminsOnly?: boolean;
  providers: ProviderConfig[];
}

export interface RateLimitDoc {
  _id: string;
  count: number;
  expiresAt: Date;
}

export interface SessionDoc {
  /** SHA-256 of the session token; the token itself only lives in the cookie. */
  _id: string;
  userId: ObjectId;
  createdAt: Date;
  expiresAt: Date;
}

export type ConversationDoc = Omit<Conversation, "id"> & { _id: string; userId: ObjectId };
export type MessageDoc = Omit<StoredMessage, "id"> & { _id: string; userId: ObjectId };

const globalForMongo = globalThis as unknown as { aichattyMongo?: Promise<MongoClient> };

function databaseName(uri: string): string {
  if (process.env.MONGODB_DB) return process.env.MONGODB_DB;
  try {
    const path = new URL(uri).pathname.replace(/^\//, "");
    if (path) return decodeURIComponent(path);
  } catch {
    // unusual URI format — use the default
  }
  return "aichatty";
}

async function ensureIndexes(db: Db) {
  await Promise.all([
    db.collection<UserDoc>("users").createIndex({ email: 1 }, { unique: true }),
    // MongoDB deletes expired sessions automatically.
    db.collection<SessionDoc>("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection<ConversationDoc>("conversations").createIndex({ userId: 1, updatedAt: -1 }),
    db.collection<MessageDoc>("messages").createIndex({ conversationId: 1, createdAt: 1 }),
    // Rate-limit counters expire on their own.
    db.collection<RateLimitDoc>("rate_limits").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}

export async function getDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new DatabaseNotConfigured("Database isn't configured: set MONGODB_URI in .env.local.");

  globalForMongo.aichattyMongo ??= (async () => {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    await client.connect();
    await ensureIndexes(client.db(databaseName(uri)));
    return client;
  })().catch((err) => {
    globalForMongo.aichattyMongo = undefined; // retry on the next request
    throw err;
  });

  return (await globalForMongo.aichattyMongo).db(databaseName(uri));
}

export async function collections() {
  const db = await getDb();
  return {
    users: db.collection<UserDoc>("users"),
    sessions: db.collection<SessionDoc>("sessions"),
    conversations: db.collection<ConversationDoc>("conversations"),
    messages: db.collection<MessageDoc>("messages"),
    settings: db.collection<SettingsDoc>("settings"),
    rateLimits: db.collection<RateLimitDoc>("rate_limits"),
    /** Audio recordings (can exceed MongoDB's 16 MB document limit). */
    files: new GridFSBucket(db, { bucketName: "files" }),
  };
}
