// POST /api/auth/signup — { email, password, name? } → creates the account and logs in.

import { collections } from "@/lib/server/mongo";
import { errorResponse, hashPassword, startSession, toUser } from "@/lib/server/auth";
import { BadRequest, readJson } from "@/lib/server/validate";
import { ObjectId } from "mongodb";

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
    const doc = {
      _id: new ObjectId(),
      email,
      name: name || email.split("@")[0],
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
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
