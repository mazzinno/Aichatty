// GET /api/models — which providers are enabled, which are reachable right
// now, what models each one offers, and whether speech-to-text is available.

import { withUser } from "@/lib/server/auth";
import { connection } from "next/server";
import { getProviders, getTranscriber } from "@/lib/server/providers";
import { listModels } from "@/lib/server/upstream";
import type { ModelsResponse, ProviderStatus } from "@/lib/types";

async function handle() {
  await connection(); // always run at request time; provider status is live

  const providers: ProviderStatus[] = await Promise.all(
    (await getProviders()).map(async (p) => {
      try {
        const models = await listModels(p);
        const defaultModel = p.defaultModels.find((d) => models.some((m) => m.id === d));
        return { id: p.id, name: p.name, online: true, models, defaultModel };
      } catch (err) {
        return { id: p.id, name: p.name, online: false, models: [], error: (err as Error).message };
      }
    }),
  );

  const body: ModelsResponse = { providers, transcription: (await getTranscriber()) !== null };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: Request) {
  return withUser(req, () => handle());
}
