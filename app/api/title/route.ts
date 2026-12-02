// POST /api/title — ask the conversation's model for a short title.
// The client falls back to the first words of the message if this fails.

import { limitUser, withUser } from "@/lib/server/auth";

import { getProvider } from "@/lib/server/providers";
import { complete } from "@/lib/server/upstream";
import * as v from "@/lib/server/validate";

const INSTRUCTION =
  "Write a short title (at most 6 words) for a conversation that starts with the user's message below. " +
  "Reply with the title only: no quotes, no trailing punctuation, no explanation.";

function cleanTitle(raw: string): string | null {
  // Reasoning models may wrap their thinking in <think> tags; drop it.
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, "");
  if (/<think>/i.test(text)) return null; // ran out of tokens while thinking
  text = text.trim().split("\n")[0].replace(/^["'`*#\s]+|["'`*.\s]+$/g, "").replace(/^title:\s*/i, "");
  if (!text) return null;
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

async function parse(req: Request) {
  const body = await v.readJson(req);
  const providerId = v.str(body.provider, "provider");
  const provider = await getProvider(providerId);
  if (!provider) throw new v.BadRequest(`Unknown or disabled provider "${providerId}"`);
  return {
    provider,
    model: v.str(body.model, "model"),
    text: v.str(body.text, "text", 100_000).slice(0, 2000),
  };
}

async function handle(req: Request) {
  let parsed;
  try {
    parsed = await parse(req);
  } catch (err) {
    return v.badRequest(err);
  }
  const { provider, model, text } = parsed;

  try {
    const raw = await complete(
      provider,
      {
        model,
        messages: [
          { role: "system", content: INSTRUCTION },
          { role: "user", content: text },
        ],
        temperature: 0.3,
        maxTokens: 300,
      },
      AbortSignal.any([req.signal, AbortSignal.timeout(60_000)]),
    );
    return Response.json({ title: cleanTitle(raw) });
  } catch (err) {
    return Response.json({ title: null, error: (err as Error).message });
  }
}

/** Requires a logged-in user: the app's API keys must not be usable by anyone on the internet. */
export async function POST(req: Request) {
  return withUser(req, async (user) => {
    await limitUser(user, "title", 30, 1000);
    return handle(req);
  });
}
