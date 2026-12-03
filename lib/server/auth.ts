// Email + password accounts with server-side sessions.
//
// - Passwords: scrypt (Node built-in) with a random salt per user.
// - Sessions: a random 32-byte token in an httpOnly cookie. MongoDB stores
//   only its SHA-256 hash, so a leaked database can't be used to log in.

import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { ObjectId } from "mongodb";
import { connection } from "next/server";
import { collections, DatabaseNotConfigured, type UserDoc } from "./mongo";
import { BadRequest } from "./validate";
import { rateLimit, RateLimited } from "./ratelimit";
import { EncryptionNotConfigured } from "./crypto";
import { getSettings } from "./settings";
import type { User } from "@/lib/types";

const COOKIE = "aichatty_session";
export const PRIVATE_MESSAGE = "This app is private: only its owner can log in.";
const SESSION_DAYS = 30;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function scryptAsync(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, N, r, p, salt, key] = stored.split("$");
  if (algo !== "scrypt") return false;
  const expected = Buffer.from(key, "base64");
  const actual = await scryptAsync(password, Buffer.from(salt, "base64"), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(actual, expected);
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("base64url");

/** Emails listed in ADMIN_EMAILS (comma-separated) are always admins. */
export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdmin(doc: UserDoc): boolean {
  return doc.role === "admin" || adminEmails().includes(doc.email);
}

export function toUser(doc: UserDoc): User {
  return { id: doc._id.toHexString(), email: doc.email, name: doc.name, isAdmin: isAdmin(doc) };
}

function isHttps(req: Request): boolean {
  const forwarded = req.headers.get("x-forwarded-proto");
  return forwarded ? forwarded.split(",")[0].trim() === "https" : new URL(req.url).protocol === "https:";
}

function cookieHeader(req: Request, value: string, maxAgeSeconds: number): string {
  return [
    `${COOKIE}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
    ...(isHttps(req) ? ["Secure"] : []),
  ].join("; ");
}

function readToken(req: Request): string | null {
  const header = req.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) return rest.join("=") || null;
  }
  return null;
}

/** Create a session and return the Set-Cookie header value. */
export async function startSession(req: Request, userId: ObjectId): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const { sessions } = await collections();
  await sessions.insertOne({
    _id: hashToken(token),
    userId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + SESSION_DAYS * 86_400_000),
  });
  return cookieHeader(req, token, SESSION_DAYS * 86_400);
}

/** Delete the current session and return a Set-Cookie header that clears it. */
export async function endSession(req: Request): Promise<string> {
  const token = readToken(req);
  if (token) {
    const { sessions } = await collections();
    await sessions.deleteOne({ _id: hashToken(token) });
  }
  return cookieHeader(req, "", 0);
}

export async function currentUser(req: Request): Promise<UserDoc | null> {
  const token = readToken(req);
  if (!token) return null;
  const { sessions, users } = await collections();
  const session = await sessions.findOne({ _id: hashToken(token), expiresAt: { $gt: new Date() } });
  if (!session) return null;
  return users.findOne({ _id: session.userId });
}

export class NotFound extends Error {}

/**
 * Run a route handler for the logged-in user. Answers 401 when there is no
 * valid session, and turns known errors into JSON error responses.
 */
export async function withUser(req: Request, handler: (user: UserDoc) => Promise<Response>): Promise<Response> {
  // Per-user responses are never prerendered. Declaring that up front (outside
  // the try) also keeps Next's internal prerender signal out of our error handling.
  await connection();
  try {
    const user = await currentUser(req);
    if (!user) return Response.json({ error: "Not logged in" }, { status: 401 });
    // Private mode: anyone who isn't an admin is treated as logged out, even
    // with a session that was opened before private mode was switched on.
    if (!isAdmin(user) && (await getSettings()).adminsOnly) {
      return Response.json(
        { error: PRIVATE_MESSAGE },
        { status: 401, headers: { "Set-Cookie": await endSession(req) } },
      );
    }
    return await handler(user);
  } catch (err) {
    return errorResponse(err);
  }
}

export class Forbidden extends Error {}

/** Like withUser, but only for admins (403 otherwise). */
export async function withAdmin(req: Request, handler: (user: UserDoc) => Promise<Response>): Promise<Response> {
  return withUser(req, async (user) => {
    if (!isAdmin(user)) throw new Forbidden("Only admins can do this");
    return handler(user);
  });
}

/** Per-user limits for expensive endpoints (model calls). Admins are exempt. */
export async function limitUser(user: UserDoc, action: string, perMinute: number, perDay: number) {
  if (isAdmin(user)) return;
  const key = `${action}:${user._id.toHexString()}`;
  await rateLimit(key, perMinute, 60, `${action} requests`);
  await rateLimit(key, perDay, 86_400, `${action} requests today`);
}

export function errorResponse(err: unknown): Response {
  if (err instanceof BadRequest) return Response.json({ error: err.message }, { status: 400 });
  if (err instanceof Forbidden) return Response.json({ error: err.message || "Forbidden" }, { status: 403 });
  if (err instanceof NotFound) return Response.json({ error: err.message || "Not found" }, { status: 404 });
  if (err instanceof RateLimited) {
    return Response.json(
      { error: err.message },
      { status: 429, headers: { "Retry-After": String(err.retryAfterSeconds) } },
    );
  }
  if (err instanceof EncryptionNotConfigured) return Response.json({ error: err.message }, { status: 503 });
  if (err instanceof DatabaseNotConfigured) return Response.json({ error: err.message }, { status: 503 });
  if (err instanceof Error && /ServerSelection|ECONNREFUSED|querySrv|Authentication failed|bad auth/i.test(`${err.name} ${err.message}`)) {
    console.error("[db]", err);
    return Response.json({ error: `Can't reach the database: ${err.message.split("\n")[0]}` }, { status: 503 });
  }
  console.error("[api]", err);
  return Response.json({ error: "Internal server error" }, { status: 500 });
}

export { ObjectId };
