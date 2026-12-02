// GET    /api/conversations/[id] — one conversation
// PATCH  /api/conversations/[id] — update title, pinned, model, system prompt…
// DELETE /api/conversations/[id] — delete it with its messages and audio files

import { withUser } from "@/lib/server/auth";
import { deleteConversation, getConversation, updateConversation } from "@/lib/server/store";
import { readJson } from "@/lib/server/validate";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(req, async (user) =>
    Response.json(await getConversation(user._id, id), { headers: { "Cache-Control": "no-store" } }),
  );
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(req, async (user) => Response.json(await updateConversation(user._id, id, await readJson(req))));
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withUser(req, async (user) => {
    await deleteConversation(user._id, id);
    return Response.json({ ok: true });
  });
}
