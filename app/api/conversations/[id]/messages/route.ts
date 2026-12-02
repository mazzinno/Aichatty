// GET  /api/conversations/[id]/messages — all messages, oldest first
// POST /api/conversations/[id]/messages — append one message

import { withUser } from "@/lib/server/auth";
import { addMessage, listMessages } from "@/lib/server/store";
import { readJson } from "@/lib/server/validate";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(req, async (user) =>
    Response.json(await listMessages(user._id, id), { headers: { "Cache-Control": "no-store" } }),
  );
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(req, async (user) =>
    Response.json(await addMessage(user._id, id, await readJson(req)), { status: 201 }),
  );
}
