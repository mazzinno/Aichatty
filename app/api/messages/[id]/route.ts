// DELETE /api/messages/[id] — remove one message (used by "regenerate").

import { withUser } from "@/lib/server/auth";
import { deleteMessage } from "@/lib/server/store";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return withUser(req, async (user) => {
    await deleteMessage(user._id, id);
    return Response.json({ ok: true });
  });
}
