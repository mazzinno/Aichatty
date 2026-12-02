// GET /api/auth/me — the logged-in user, or 401.

import { toUser, withUser } from "@/lib/server/auth";

export async function GET(req: Request) {
  return withUser(req, async (user) =>
    Response.json({ user: toUser(user) }, { headers: { "Cache-Control": "no-store" } }),
  );
}
