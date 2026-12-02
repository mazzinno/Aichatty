// POST /api/admin/providers/test — try a connection before saving it (admins only).
// Body: provider fields; if apiKey is omitted and `id` is given, the saved key is used.

import { withAdmin } from "@/lib/server/auth";
import { parseProviderInput } from "@/lib/server/admin";
import { decrypt } from "@/lib/server/crypto";
import { buildProvider } from "@/lib/server/providers";
import { getSettings } from "@/lib/server/settings";
import { listModels } from "@/lib/server/upstream";
import { readJson } from "@/lib/server/validate";
import type { ProviderTestResult } from "@/lib/types";

export async function POST(req: Request) {
  return withAdmin(req, async () => {
    const body = await readJson(req);
    const input = parseProviderInput(body);
    let key = input.apiKey || undefined;
    if (input.apiKey === undefined && typeof body.id === "string") {
      const saved = (await getSettings()).providers.find((p) => p.id === body.id);
      if (saved?.apiKeyEnc) key = decrypt(saved.apiKeyEnc);
    }
    const provider = buildProvider({ id: "test", ...input }, key);
    let result: ProviderTestResult;
    try {
      const models = await listModels(provider);
      result = { ok: true, models: models.map((m) => m.id) };
    } catch (err) {
      result = { ok: false, error: (err as Error).message };
    }
    return Response.json(result);
  });
}
