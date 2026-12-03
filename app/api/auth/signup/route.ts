// POST /api/auth/signup — { email, password, name? } → creates the account and logs in.
//
// - Emails in ADMIN_EMAILS become admins. If ADMIN_EMAILS is empty, the very
//   first account does instead.
// - When an admin turns sign-ups off in Settings, only those can still register.
// - At most 5 sign-ups per hour from one IP address (SIGNUP_LIMIT_PER_HOUR).

import { ObjectId } from "mongodb";
import { collections, type UserDoc } from "@/lib/server/mongo";
import { adminEmails, errorResponse, Forbidden, hashPassword, PRIVATE_MESSAGE, startSession, toUser } from "@/lib/server/auth";
import { clientIp, LIMITS, rateLimit } from "@/lib/server/ratelimit";
import { getSettings } from "@/lib/server/settings";
import { BadRequest, readJson } from "@/lib/server/validate";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  try {
    const body = await readJson(req);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
    if (!EMAIL.test(email) || email.length > 200) throw new BadRequest("Enter a valid email address");
    if (password.length < 8) throw new BadRequest("Password must be at least 8 characters");
    if (password.length > 200) throw new BadRequest("Password is too long");

    const { users } = await collections();
    // With ADMIN_EMAILS set, only those emails can be admins. Without it, the
    // first account becomes admin (handy for a fresh local install).
    const isFirstUser = adminEmails().length === 0 && (await users.estimatedDocumentCount()) === 0;
    const isEnvAdmin = adminEmails().includes(email);
    const settings = await getSettings();
    if (!isFirstUser && !isEnvAdmin && settings.adminsOnly) throw new Forbidden(PRIVATE_MESSAGE);
    if (!isFirstUser && !isEnvAdmin && !settings.allowSignups) {
      throw new Forbidden("Sign-ups are closed. Ask the admin for an account.");
    }
    await rateLimit(`signup:${clientIp(req)}`, LIMITS.signupsPerHour(), 3600, "sign-ups from this network");

    const doc: UserDoc = {
      _id: new ObjectId(),
      email,
      name: name || email.split("@")[0],
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
      role: isFirstUser || isEnvAdmin ? "admin" : "user",
    };
    try {
      await users.insertOne(doc);
    } catch (err) {
      if ((err as { code?: number }).code === 11000) throw new BadRequest("An account with this email already exists");
      throw err;
    }
    const cookie = await startSession(req, doc._id);
    return Response.json({ user: toUser(doc) }, { status: 201, headers: { "Set-Cookie": cookie } });
  } catch (err) {
    return errorResponse(err);
  }
}
