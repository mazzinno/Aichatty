// PATCH  /api/admin/providers/[id] — edit a connection (apiKey omitted = keep, "" = remove)
// DELETE /api/admin/providers/[id] — remove it
// Only connections added in Settings can be changed; env-configured ones are read-only.

import { NotFound, withAdmin } from "@/lib/server/auth";
import { applyInput, parseProviderInput } from "@/lib/server/admin";
import { getSettings, updateSettings } from "@/lib/server/settings";
import { readJson } from "@/lib/server/validate";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withAdmin(req, async () => {
    const existing = (await getSettings()).providers.find((p) => p.id === id);
    if (!existing) throw new NotFound("Provider not found (providers set in environment variables can't be edited here)");
    const updated = applyInput(parseProviderInput(await readJson(req)), existing);
    await updateSettings((s) => ({ ...s, providers: s.providers.map((p) => (p.id === id ? updated : p)) }));
    return Response.json({ id });
  });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return withAdmin(req, async () => {
    if (!(await getSettings()).providers.some((p) => p.id === id)) throw new NotFound("Provider not found");
    await updateSettings((s) => ({ ...s, providers: s.providers.filter((p) => p.id !== id) }));
    return Response.json({ ok: true });
  });
}
