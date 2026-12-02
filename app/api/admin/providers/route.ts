// POST /api/admin/providers — add a provider connection (admins only).

import { withAdmin } from "@/lib/server/auth";
import { applyInput, parseProviderInput } from "@/lib/server/admin";
import { updateSettings } from "@/lib/server/settings";
import { readJson } from "@/lib/server/validate";

export async function POST(req: Request) {
  return withAdmin(req, async () => {
    const config = applyInput(parseProviderInput(await readJson(req)));
    await updateSettings((s) => ({ ...s, providers: [...s.providers, config] }));
    return Response.json({ id: config.id }, { status: 201 });
  });
}
