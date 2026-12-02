// App settings stored in MongoDB (editable by admins from the Settings page,
// no redeploy needed). Cached briefly so every request doesn't hit the DB.

import { collections, DatabaseNotConfigured, type SettingsDoc } from "./mongo";

const DEFAULTS: SettingsDoc = { _id: "app", allowSignups: true, providers: [] };
const CACHE_MS = 10_000;

let cache: { at: number; value: SettingsDoc } | null = null;

export async function getSettings(): Promise<SettingsDoc> {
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

/** Apply a change and drop the cache so this server sees it immediately. */
export async function updateSettings(change: (current: SettingsDoc) => SettingsDoc): Promise<SettingsDoc> {
  cache = null;
  const next = change(await getSettings());
  const { settings } = await collections();
  await settings.replaceOne({ _id: "app" }, next, { upsert: true });
  cache = { at: Date.now(), value: next };
  return next;
}
