// POST /api/chat — proxy a streamed chat completion to the chosen provider.
// Responds with NDJSON: one StreamEvent per line.

import { limitUser, withUser } from "@/lib/server/auth";
import { LIMITS } from "@/lib/server/ratelimit";
import { getProvider } from "@/lib/server/providers";
import { streamCompletion, UpstreamError } from "@/lib/server/upstream";
import * as v from "@/lib/server/validate";
import type { StreamEvent } from "@/lib/types";

async function parse(req: Request) {
  const body = await v.readJson(req);
  const providerId = v.str(body.provider, "provider");
  const provider = await getProvider(providerId);
  if (!provider) throw new v.BadRequest(`Unknown or disabled provider "${providerId}"`);
  return {
    provider,
    model: v.str(body.model, "model"),
    messages: v.messages(body.messages),
    temperature: v.temperature(body.temperature),
  };
}

async function handle(req: Request) {
  let parsed;
  try {
    parsed = await parse(req);
  } catch (err) {
    return v.badRequest(err);
  }
  const { provider, model, messages, temperature } = parsed;

  const events = streamCompletion(provider, { model, messages, temperature }, req.signal);
  const encoder = new TextEncoder();
  const line = (e: StreamEvent) => encoder.encode(JSON.stringify(e) + "\n");

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await events.next();
        if (done) controller.close();
        else controller.enqueue(line(value));
      } catch (err) {
        if (req.signal.aborted) {
          controller.close();
          return;
        }
        const message =
          err instanceof UpstreamError ? err.message : `${provider.name}: ${(err as Error).message}`;
        if (!(err instanceof UpstreamError)) console.error("[api/chat]", err);
        controller.enqueue(line({ type: "error", message }));
        controller.close();
      }
    },
    async cancel() {
      await events.return(undefined);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

/** Requires a logged-in user: the app's API keys must not be usable by anyone on the internet. */
export async function POST(req: Request) {
  return withUser(req, async (user) => {
    await limitUser(user, "chat", LIMITS.chatPerMinute(), LIMITS.chatPerDay());
    return handle(req);
  });
}
