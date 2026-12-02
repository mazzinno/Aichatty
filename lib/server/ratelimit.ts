// Fixed-window rate limiting backed by MongoDB, so limits hold across all
// server instances (e.g. several Vercel functions at once).

import { collections } from "./mongo";

export class RateLimited extends Error {
  constructor(
    message: string,
    public retryAfterSeconds: number,
  ) {
    super(message);
  }
}

function describeWait(seconds: number): string {
  if (seconds < 90) return `${seconds} seconds`;
  if (seconds < 5400) return `${Math.ceil(seconds / 60)} minutes`;
  return `${Math.ceil(seconds / 3600)} hours`;
}

/**
 * Count one hit for `key` in the current window; throws RateLimited when the
 * count goes over `limit`.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number, what = "requests") {
  const now = Date.now();
  const window = Math.floor(now / 1000 / windowSeconds);
  const windowEnd = (window + 1) * windowSeconds * 1000;
  const { rateLimits } = await collections();
  const doc = await rateLimits.findOneAndUpdate(
    { _id: `${key}|${windowSeconds}|${window}` },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(windowEnd + 60_000) } },
    { upsert: true, returnDocument: "after" },
  );
  if (doc && doc.count > limit) {
    const retry = Math.max(1, Math.ceil((windowEnd - now) / 1000));
    throw new RateLimited(`Too many ${what}. Try again in ${describeWait(retry)}.`, retry);
  }
}

/** Best-effort client IP (Vercel and most proxies set x-forwarded-for). */
export function clientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    "local"
  );
}

const num = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

/** Limits per user (admins are exempt). Overridable with env vars. */
export const LIMITS = {
  chatPerMinute: () => num("CHAT_LIMIT_PER_MINUTE", 20),
  chatPerDay: () => num("CHAT_LIMIT_PER_DAY", 500),
  transcribePerMinute: () => num("TRANSCRIBE_LIMIT_PER_MINUTE", 10),
  transcribePerDay: () => num("TRANSCRIBE_LIMIT_PER_DAY", 200),
  /** Per IP address. */
  signupsPerHour: () => num("SIGNUP_LIMIT_PER_HOUR", 5),
};
