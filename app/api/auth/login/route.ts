// POST /api/auth/login — { email, password } → sets the session cookie.

import { collections } from "@/lib/server/mongo";
import { errorResponse, hashPassword, isAdmin, PRIVATE_MESSAGE, startSession, toUser, verifyPassword } from "@/lib/server/auth";
import { getSettings } from "@/lib/server/settings";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";
import { readJson } from "@/lib/server/validate";

// Compared against when the email doesn't exist, so the response time doesn't
// reveal which emails have accounts.
let dummyHash: Promise<string> | undefined;

export async function POST(req: Request) {
  try {
    const body = await readJson(req);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";

    // Slow down password guessing: per network and per account.
    await rateLimit(`login-ip:${clientIp(req)}`, 30, 900, "login attempts");
    if (email) await rateLimit(`login:${email}`, 10, 900, "login attempts for this account");

    const { users } = await collections();
    const user = email ? await users.findOne({ email }) : null;
    dummyHash ??= hashPassword("not-a-real-password");
    const ok = await verifyPassword(password, user?.passwordHash ?? (await dummyHash));
    if (!user || !ok) return Response.json({ error: "Wrong email or password" }, { status: 401 });
    if (!isAdmin(user) && (await getSettings()).adminsOnly) {
      return Response.json({ error: PRIVATE_MESSAGE }, { status: 403 });
    }

    const cookie = await startSession(req, user._id);
    return Response.json({ user: toUser(user) }, { headers: { "Set-Cookie": cookie } });
  } catch (err) {
    return errorResponse(err);
  }
}
