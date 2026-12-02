"use client";

import { ChevronDown, Image as ImageIcon } from "lucide-react";
import type { ProviderStatus } from "@/lib/types";

export interface ModelChoice {
  provider: string;
  model: string;
}

const SEP = "::";

/** A native <select> (keyboard- and screen-reader-friendly) styled as a quiet pill. */
export function ModelPicker({
  providers,
  value,
  onChange,
}: {
  providers: ProviderStatus[] | null;
  value: ModelChoice | null;
  onChange: (choice: ModelChoice) => void;
}) {
  const current = value ? `${value.provider}${SEP}${value.model}` : "";
  const selected = providers
    ?.find((p) => p.id === value?.provider && p.online)
    ?.models.find((m) => m.id === value?.model);
  const label = !providers ? "Loading models…" : !value ? "No model" : selected ? value.model : `${value.model} (unavailable)`;

  // The visible pill is sized to the selected model's name; the real <select>
  // sits invisibly on top of it (a native select is as wide as its longest option).
  return (
    <span className="relative inline-flex max-w-[46vw] min-w-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-muted transition-colors focus-within:ring-2 focus-within:ring-accent/40 hover:bg-raised hover:text-fg sm:max-w-72">
      {selected?.vision && <ImageIcon size={13} className="shrink-0" aria-label="Accepts images" />}
      <span className="truncate">{label}</span>
      <ChevronDown size={14} className="shrink-0" />
      <select
        value={current}
        onChange={(e) => {
          const i = e.target.value.indexOf(SEP);
          onChange({ provider: e.target.value.slice(0, i), model: e.target.value.slice(i + SEP.length) });
        }}
        className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
        title="Model"
        aria-label="Model"
      >
        {!providers && <option value={current}>Loading models…</option>}
        {providers && !value && <option value="">No model available</option>}
        {providers && value && !selected && (
          <option value={current} disabled>
            {value.model} (unavailable)
          </option>
        )}
        {providers?.map((p) =>
          p.online ? (
            <optgroup key={p.id} label={p.name}>
              {p.models.length === 0 && <option disabled>No models loaded</option>}
              {p.models.map((m) => (
                <option key={m.id} value={`${p.id}${SEP}${m.id}`}>
                  {m.id}
                  {m.vision ? " · sees images" : ""}
                  {m.loaded === false ? " (not loaded: slow first reply)" : ""}
                </option>
              ))}
            </optgroup>
          ) : (
            <optgroup key={p.id} label={`${p.name} (offline)`} />
          ),
        )}
      </select>
    </span>
  );
}
