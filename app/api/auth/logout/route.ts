// POST /api/auth/logout — ends the session and clears the cookie.

import { endSession, errorResponse } from "@/lib/server/auth";

export async function POST(req: Request) {
  try {
    const cookie = await endSession(req);
    return Response.json({ ok: true }, { headers: { "Set-Cookie": cookie } });
  } catch (err) {
    return errorResponse(err);
  }
}
