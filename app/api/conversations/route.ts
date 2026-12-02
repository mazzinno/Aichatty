// GET  /api/conversations — the user's conversations, most recent first.
// POST /api/conversations — create one: { id, title, provider, model, systemPrompt? }

import { withUser } from "@/lib/server/auth";
import { createConversation, listConversations } from "@/lib/server/store";
import { readJson } from "@/lib/server/validate";

export async function GET(req: Request) {
  return withUser(req, async (user) =>
    Response.json(await listConversations(user._id), { headers: { "Cache-Control": "no-store" } }),
  );
}

export async function POST(req: Request) {
  return withUser(req, async (user) =>
    Response.json(await createConversation(user._id, await readJson(req)), { status: 201 }),
  );
}
