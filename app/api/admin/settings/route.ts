// GET   /api/admin/settings — everything the Settings page shows (admins only)
// PATCH /api/admin/settings — { allowSignups?, adminsOnly? }

import { withAdmin } from "@/lib/server/auth";
import { viewProviders } from "@/lib/server/admin";
import { encryptionReady } from "@/lib/server/crypto";
import { DEFAULT_BASE_URL, getTranscriber } from "@/lib/server/providers";
import { getSettings, privateModeForced, updateSettings } from "@/lib/server/settings";
import { BadRequest, readJson } from "@/lib/server/validate";
import type { AdminSettings } from "@/lib/types";

async function view(): Promise<AdminSettings> {
  const settings = await getSettings();
  return {
    allowSignups: settings.allowSignups,
    adminsOnly: settings.adminsOnly === true,
    privateModeLocked: privateModeForced(),
    providers: viewProviders(settings),
    encryptionReady: encryptionReady(),
    transcription: (await getTranscriber())?.name ?? null,
    defaultBaseURLs: DEFAULT_BASE_URL,
  };
}

export async function GET(req: Request) {
  return withAdmin(req, async () => Response.json(await view(), { headers: { "Cache-Control": "no-store" } }));
}

export async function PATCH(req: Request) {
  return withAdmin(req, async () => {
    const body = await readJson(req);
    const change: { allowSignups?: boolean; adminsOnly?: boolean } = {};
    for (const key of ["allowSignups", "adminsOnly"] as const) {
      if (key in body) {
        if (typeof body[key] !== "boolean") throw new BadRequest(`${key} must be true or false`);
        change[key] = body[key] as boolean;
      }
    }
    if (Object.keys(change).length === 0) throw new BadRequest("Nothing to change");
    await updateSettings((s) => ({ ...s, ...change }));
    return Response.json(await view());
  });
}
