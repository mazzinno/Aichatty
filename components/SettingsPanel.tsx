"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { CircleCheck, CircleExclamationPoint, LoaderCircle, Pencil, Plus, Trash, TriangleExclamationPoint, X } from "lucide-react";
import { removeProvider, saveProvider, setAllowSignups, setPrivateMode, testProvider, useAdminSettings } from "@/lib/client/store";
import type { AdminSettings, ProviderInput, ProviderSettingView, ProviderTestResult, ProviderType } from "@/lib/types";

const TYPE_LABELS: Record<ProviderType, string> = {
  groq: "Groq",
  lmstudio: "LM Studio",
  ollama: "Ollama",
  openai: "OpenAI-compatible",
};

function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed ${checked ? "bg-accent" : "bg-raised ring-1 ring-line"}`}
    >
      <span className={`inline-block size-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-5.5" : "translate-x-0.5"}`} />
    </button>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-medium">{title}</h3>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>
      {children}
    </section>
  );
}

const field =
  "w-full rounded-xl border border-line bg-canvas px-3 py-2 text-sm outline-none transition focus:border-accent/60 focus:ring-4 focus:ring-accent/10";

function ProviderForm({
  settings,
  existing,
  onDone,
}: {
  settings: AdminSettings;
  existing?: ProviderSettingView;
  onDone: () => void;
}) {
  const [type, setType] = useState<ProviderType>(existing?.type ?? "lmstudio");
  const [name, setName] = useState(existing?.name ?? TYPE_LABELS.lmstudio);
  const [baseURL, setBaseURL] = useState(existing?.baseURL ?? "");
  const [apiKey, setApiKey] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [defaultModel, setDefaultModel] = useState(existing?.defaultModel ?? "");
  const [showUnloaded, setShowUnloaded] = useState(existing?.showUnloaded ?? false);
  const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [test, setTest] = useState<ProviderTestResult | "running" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const input = (): ProviderInput => ({
    name,
    type,
    baseURL,
    // undefined = keep the saved key; "" = remove it
    apiKey: apiKey.trim() ? apiKey.trim() : removeKey ? "" : existing ? undefined : "",
    enabled,
    defaultModel,
    showUnloaded,
  });

  const runTest = async () => {
    setTest("running");
    setError(null);
    try {
      setTest(await testProvider({ ...input(), id: existing?.id }));
    } catch (err) {
      setTest({ ok: false, error: (err as Error).message });
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await saveProvider(existing?.id ?? null, input());
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const foundModels = test && test !== "running" && test.ok ? (test.models ?? []) : [];

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl border border-accent/40 bg-surface p-4">
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(TYPE_LABELS) as ProviderType[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              if (!existing && name === TYPE_LABELS[type]) setName(TYPE_LABELS[t]);
              setType(t);
              setTest(null);
            }}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${
              type === t ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:text-fg"
            }`}
          >
            {TYPE_LABELS[t]}
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="font-medium">Name</span>
          <input className={field} value={name} onChange={(e) => setName(e.target.value)} required maxLength={40} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="font-medium">Server address</span>
          <input
            className={field}
            value={baseURL}
            onChange={(e) => setBaseURL(e.target.value)}
            placeholder={settings.defaultBaseURLs[type] || "https://your-server/v1"}
          />
        </label>
      </div>

      <label className="block space-y-1 text-sm">
        <span className="font-medium">API key {type !== "groq" && <span className="font-normal text-muted">(if the server needs one)</span>}</span>
        <input
          className={field}
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={existing?.keyHint ? `Saved (${existing.keyHint}). Leave empty to keep it` : type === "groq" ? "gsk_…" : ""}
          disabled={!settings.encryptionReady}
        />
        {existing?.keyHint && (
          <label className="flex items-center gap-2 pt-1 text-xs text-muted">
            <input type="checkbox" checked={removeKey} onChange={(e) => setRemoveKey(e.target.checked)} /> Remove the saved key
          </label>
        )}
        {!settings.encryptionReady && (
          <span className="text-xs text-amber-700 dark:text-amber-400">Set ENCRYPTION_KEY on the server to store API keys.</span>
        )}
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="font-medium">
            Default model <span className="font-normal text-muted">(optional)</span>
          </span>
          <input className={field} value={defaultModel} onChange={(e) => setDefaultModel(e.target.value)} list="found-models" />
          <datalist id="found-models">
            {foundModels.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </label>
        <div className="space-y-2 pt-6 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Enabled
          </label>
          {type === "lmstudio" && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={showUnloaded} onChange={(e) => setShowUnloaded(e.target.checked)} /> Also list models that
              aren&apos;t loaded
            </label>
          )}
        </div>
      </div>

      {test === "running" && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <LoaderCircle size={15} className="animate-spin" /> Connecting…
        </p>
      )}
      {test && test !== "running" && (
        <p className={`flex items-start gap-2 text-sm ${test.ok ? "text-emerald-700 dark:text-emerald-400" : "text-danger"}`}>
          {test.ok ? <CircleCheck size={16} className="mt-0.5 shrink-0" /> : <CircleExclamationPoint size={16} className="mt-0.5 shrink-0" />}
          <span>
            {test.ok
              ? `Connected: ${test.models?.length ?? 0} model(s)${test.models?.length ? `: ${test.models.slice(0, 5).join(", ")}${test.models.length > 5 ? "…" : ""}` : ""}`
              : test.error}
          </span>
        </p>
      )}
      {error && <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className="soft-btn mr-auto" onClick={runTest} disabled={test === "running"}>
          Test connection
        </button>
        <button type="button" className="soft-btn" onClick={onDone}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
        >
          {saving && <LoaderCircle size={14} className="animate-spin" />}
          {existing ? "Save changes" : "Add provider"}
        </button>
      </div>
    </form>
  );
}

function ProviderRow({ p, onEdit }: { p: ProviderSettingView; onEdit: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
      <span className={`size-2 shrink-0 rounded-full ${p.enabled ? "bg-emerald-500" : "bg-muted/50"}`} title={p.enabled ? "Enabled" : "Disabled"} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{p.name}</span>
          <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] text-muted">{TYPE_LABELS[p.type]}</span>
          {p.source === "env" && (
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] text-accent">environment variable</span>
          )}
        </div>
        <div className="truncate text-xs text-muted" title={p.baseURL}>
          {p.baseURL}
          {p.keyHint && ` · key ${p.keyHint}`}
        </div>
      </div>
      {p.source === "settings" ? (
        <div className="flex shrink-0">
          <button type="button" className="icon-btn" title="Edit" onClick={onEdit}>
            <Pencil size={15} />
          </button>
          <button
            type="button"
            className="icon-btn hover:!text-danger"
            title="Delete"
            disabled={busy}
            onClick={async () => {
              if (!confirm(`Remove "${p.name}"? Chats that used it stay, but can't continue with its models.`)) return;
              setBusy(true);
              await removeProvider(p.id).catch((err: Error) => alert(err.message));
              setBusy(false);
            }}
          >
            <Trash size={15} />
          </button>
        </div>
      ) : (
        <span className="shrink-0 text-xs text-muted" title="Change it in the server's environment variables">
          read-only
        </span>
      )}
    </div>
  );
}

export function SettingsPanel({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const { data: settings, error, mutate } = useAdminSettings(true);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [signupError, setSignupError] = useState<string | null>(null);

  const done = () => {
    setEditing(null);
    onChanged(); // refresh the model picker
  };

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/30 backdrop-blur-[2px] sm:items-center sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className="max-h-dvh w-full max-w-2xl overflow-y-auto border-line bg-canvas shadow-2xl sm:max-h-[88vh] sm:rounded-3xl sm:border"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-canvas/95 px-6 py-4 backdrop-blur">
          <h2 className="font-serif text-2xl">Settings</h2>
          <button type="button" className="icon-btn" onClick={onClose} title="Close">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-8 px-6 py-6">
          {error && <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">{error.message}</p>}
          {!settings && !error && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <LoaderCircle size={15} className="animate-spin" /> Loading…
            </p>
          )}

          {settings && (
            <>
              <Section title="Access">
                <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface px-4 py-3">
                  <div>
                    <div className="text-sm font-medium">Private mode</div>
                    <div className="text-xs text-muted">
                      {settings.privateModeLocked
                        ? "Always on: PRIVATE_MODE is set in the server's environment."
                        : "Only admins can log in or use the app. Everyone else is logged out, including open sessions, and can't sign up. Your API keys and models stay yours alone."}
                    </div>
                  </div>
                  <Switch
                    label="Private mode"
                    checked={settings.adminsOnly}
                    disabled={settings.privateModeLocked}
                    onChange={async (v) => {
                      setSignupError(null);
                      mutate({ ...settings, adminsOnly: v }, { revalidate: false });
                      await setPrivateMode(v).catch((err: Error) => {
                        setSignupError(err.message);
                        mutate();
                      });
                    }}
                  />
                </div>
                <div
                  className={`flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface px-4 py-3 ${
                    settings.adminsOnly ? "opacity-50" : ""
                  }`}
                >
                  <div>
                    <div className="text-sm font-medium">Allow new sign-ups</div>
                    <div className="text-xs text-muted">
                      {settings.adminsOnly
                        ? "Not available in private mode."
                        : "When off, only admins (ADMIN_EMAILS) can create accounts. Existing users can still log in."}
                    </div>
                  </div>
                  <Switch
                    label="Allow new sign-ups"
                    checked={settings.allowSignups && !settings.adminsOnly}
                    disabled={settings.adminsOnly}
                    onChange={async (v) => {
                      setSignupError(null);
                      mutate({ ...settings, allowSignups: v }, { revalidate: false });
                      await setAllowSignups(v).catch((err: Error) => {
                        setSignupError(err.message);
                        mutate();
                      });
                    }}
                  />
                </div>
                {signupError && <p className="text-sm text-danger">{signupError}</p>}
              </Section>

              <Section
                title="Providers"
                description="Connections to model servers. Changes apply right away, with no redeploy. Keys are stored encrypted and never shown again."
              >
                {!settings.encryptionReady && (
                  <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                    <TriangleExclamationPoint size={16} className="mt-0.5 shrink-0" />
                    ENCRYPTION_KEY isn&apos;t set, so API keys can&apos;t be saved. Add it to the server&apos;s environment (at least 16 random
                    characters) and restart.
                  </p>
                )}
                <div className="space-y-2">
                  {settings.providers.map((p) =>
                    editing === p.id ? (
                      <ProviderForm key={p.id} settings={settings} existing={p} onDone={done} />
                    ) : (
                      <ProviderRow key={`${p.source}-${p.id}`} p={p} onEdit={() => setEditing(p.id)} />
                    ),
                  )}
                  {settings.providers.length === 0 && <p className="text-sm text-muted">No providers yet.</p>}
                </div>
                {editing === "new" ? (
                  <ProviderForm settings={settings} onDone={done} />
                ) : (
                  <button type="button" className="soft-btn" onClick={() => setEditing("new")}>
                    <Plus size={15} /> Add provider
                  </button>
                )}
              </Section>

              <Section title="Speech-to-text">
                <p className="rounded-2xl border border-line bg-surface px-4 py-3 text-sm">
                  {settings.transcription ? (
                    <>
                      Voice messages use <span className="font-medium">{settings.transcription}</span>.
                    </>
                  ) : (
                    <span className="text-muted">Not available: add a Groq provider with an API key to enable voice input.</span>
                  )}
                </p>
              </Section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
