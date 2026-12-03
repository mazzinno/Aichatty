// App settings stored in MongoDB (editable by admins from the Settings page,
// no redeploy needed). Cached briefly so every request doesn't hit the DB.
//
// PRIVATE_MODE=1 in the environment forces private mode on, whatever the
// stored setting says, so a fresh deployment is private from its first second.

import { collections, DatabaseNotConfigured, type SettingsDoc } from "./mongo";

const DEFAULTS: SettingsDoc = { _id: "app", allowSignups: true, adminsOnly: false, providers: [] };
const CACHE_MS = 10_000;

let cache: { at: number; value: SettingsDoc } | null = null;

/** True when PRIVATE_MODE is set in the environment (the Settings switch is then locked on). */
export function privateModeForced(): boolean {
  return /^(1|true|yes|on)$/i.test(process.env.PRIVATE_MODE?.trim() ?? "");
}

/** Settings exactly as stored in the database. */
async function storedSettings(): Promise<SettingsDoc> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  try {
    const { settings } = await collections();
    const doc = await settings.findOne({ _id: "app" });
    const value: SettingsDoc = { ...DEFAULTS, ...doc, providers: doc?.providers ?? [] };
    cache = { at: Date.now(), value };
    return value;
  } catch (err) {
    // Without a database the app still lists env-configured providers.
    if (err instanceof DatabaseNotConfigured) return DEFAULTS;
    throw err;
  }
}

/** Effective settings: stored values plus environment overrides. */
export async function getSettings(): Promise<SettingsDoc> {
  const stored = await storedSettings();
  return privateModeForced() ? { ...stored, adminsOnly: true } : stored;
}

/** Apply a change and drop the cache so this server sees it immediately. */
export async function updateSettings(change: (current: SettingsDoc) => SettingsDoc): Promise<SettingsDoc> {
  cache = null;
  const next = change(await storedSettings());
  const { settings } = await collections();
  await settings.replaceOne({ _id: "app" }, next, { upsert: true });
  cache = { at: Date.now(), value: next };
  return getSettings();
}
