// GET   /api/admin/settings — everything the Settings page shows (admins only)
// PATCH /api/admin/settings — { allowSignups }

import { withAdmin } from "@/lib/server/auth";
import { viewProviders } from "@/lib/server/admin";
import { encryptionReady } from "@/lib/server/crypto";
import { DEFAULT_BASE_URL, getTranscriber } from "@/lib/server/providers";
import { getSettings, updateSettings } from "@/lib/server/settings";
import { BadRequest, readJson } from "@/lib/server/validate";
import type { AdminSettings } from "@/lib/types";

async function view(): Promise<AdminSettings> {
  const settings = await getSettings();
  return {
    allowSignups: settings.allowSignups,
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
    if (typeof body.allowSignups !== "boolean") throw new BadRequest("allowSignups must be true or false");
    await updateSettings((s) => ({ ...s, allowSignups: body.allowSignups as boolean }));
    return Response.json(await view());
  });
}
