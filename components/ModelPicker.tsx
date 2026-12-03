"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Check, ChevronDown, Image as ImageIcon, Search } from "lucide-react";
import type { ModelInfo, ProviderStatus } from "@/lib/types";

export interface ModelChoice {
  provider: string;
  model: string;
}

interface Option {
  provider: ProviderStatus;
  model: ModelInfo;
}

function Badge({ children, title, tone }: { children: React.ReactNode; title: string; tone: "accent" | "muted" }) {
  return (
    <span
      title={title}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10.5px] leading-none font-medium ${
        tone === "accent" ? "bg-accent-soft text-accent" : "bg-raised text-muted"
      }`}
    >
      {children}
    </span>
  );
}

/**
 * Model menu: a pill showing the current model that opens a searchable list
 * grouped by provider. Keyboard: ↑/↓ to move, Enter to pick, Esc to close.
 */
export function ModelPicker({
  providers,
  value,
  onChange,
}: {
  providers: ProviderStatus[] | null;
  value: ModelChoice | null;
  onChange: (choice: ModelChoice) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** Highlighted option; null = follow the current model (also once the list finishes loading). */
  const [highlight, setHighlight] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = providers
    ?.find((p) => p.id === value?.provider && p.online)
    ?.models.find((m) => m.id === value?.model);
  const label = !providers ? "Loading models…" : !value ? "Choose a model" : selected ? value.model : `${value.model} (unavailable)`;

  const q = query.trim().toLowerCase();
  const groups = (providers ?? [])
    .map((p) => ({
      provider: p,
      models: p.online ? p.models.filter((m) => !q || m.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)) : [],
    }))
    .filter((g) => !q || g.models.length > 0);
  const options: Option[] = groups.flatMap((g) => g.models.map((model) => ({ provider: g.provider, model })));
  const isCurrent = (o: Option) => o.provider.id === value?.provider && o.model.id === value?.model;
  const active = highlight ?? Math.max(0, options.findIndex(isCurrent));

  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});

  const openMenu = () => {
    setQuery("");
    setHighlight(null);
    // The menu hangs from the button's right edge. On narrow screens, shift it
    // right so it never runs off the left edge (16 px margin on both sides).
    const rect = triggerRef.current?.getBoundingClientRect();
    const width = Math.min(368, window.innerWidth - 32);
    const overflowLeft = rect ? 16 - (rect.right - width) : 0;
    setPanelStyle({ width, right: overflowLeft > 0 ? -overflowLeft : 0 });
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };
  const choose = (o: Option | undefined) => {
    if (!o) return;
    onChange({ provider: o.provider.id, model: o.model.id });
    close();
  };

  // Close when clicking anywhere else.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      document.removeEventListener("mousedown", onDown);
      cancelAnimationFrame(frame);
    };
  }, [open]);

  // Keep the highlighted option visible while moving with the keyboard. Only
  // the list scrolls: element.scrollIntoView() would also scroll the page,
  // sliding another option under a still mouse pointer.
  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!open || !list || !el) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top - 6;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 6;
  }, [active, open]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight(Math.min(active + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight(Math.max(active - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(options[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      close(false);
    }
  };

  // Position of each group's first option in the flat list (for keyboard navigation).
  const offsets = groups.map((_, gi) => groups.slice(0, gi).reduce((sum, g) => sum + g.models.length, 0));

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        ref={triggerRef}
        type="button"
        title="Model"
        aria-label={`Model: ${label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            openMenu();
          }
        }}
        className={`inline-flex max-w-[46vw] min-w-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors outline-none hover:bg-raised hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/40 sm:max-w-72 ${
          open ? "bg-raised text-fg" : "text-muted"
        }`}
      >
        {selected?.vision && <ImageIcon size={13} className="shrink-0" aria-hidden />}
        <span className="truncate">{label}</span>
        <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          style={panelStyle}
          className="animate-rise absolute bottom-full z-30 mb-2 overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_16px_48px_-12px_rgb(0_0_0/0.35)]">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
            <Search size={15} className="shrink-0 text-muted" />
            <input
              ref={inputRef}
              role="combobox"
              aria-expanded
              aria-controls="model-listbox"
              aria-activedescendant={options[active] ? `model-option-${active}` : undefined}
              aria-label="Search models"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlight(null);
              }}
              onKeyDown={onKeyDown}
              placeholder="Search models"
              className="w-full bg-transparent text-sm outline-none placeholder:text-muted"
            />
          </div>

          <div ref={listRef} id="model-listbox" role="listbox" aria-label="Models" className="relative max-h-[min(24rem,55vh)] overflow-y-auto p-1.5">
            {!providers && <p className="px-3 py-3 text-sm text-muted">Loading models…</p>}
            {groups.map(({ provider, models }, gi) => (
              <div key={provider.id} role="group" aria-label={provider.name} className="pb-1">
                <div className="flex items-center gap-2 px-2.5 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase">
                  <span className={`size-1.5 rounded-full ${provider.online ? "bg-emerald-500" : "bg-muted/50"}`} />
                  {provider.name}
                  {!provider.online && <span className="normal-case">· offline</span>}
                </div>
                {!provider.online && provider.error && (
                  <p className="line-clamp-2 px-2.5 pb-2 text-xs text-muted" title={provider.error}>
                    {provider.error}
                  </p>
                )}
                {provider.online && provider.models.length === 0 && (
                  <p className="px-2.5 pb-2 text-xs text-muted">No models loaded.</p>
                )}
                {models.map((model, mi) => {
                  const i = offsets[gi] + mi;
                  const option = { provider, model };
                  const current = isCurrent(option);
                  return (
                    <div
                      key={model.id}
                      id={`model-option-${i}`}
                      data-index={i}
                      role="option"
                      aria-selected={current}
                      // mousemove, not mouseenter: options that scroll under a still pointer
                      // (keyboard navigation) must not steal the highlight.
                      onMouseMove={() => i !== active && setHighlight(i)}
                      onMouseDown={(e) => e.preventDefault()} // keep focus in the search box
                      onClick={() => choose(option)}
                      className={`flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-sm ${
                        i === active ? "bg-raised" : ""
                      } ${current ? "font-medium" : ""}`}
                    >
                      <span className="min-w-0 flex-1 truncate" title={model.id}>
                        {model.id}
                      </span>
                      {model.vision && (
                        <Badge tone="accent" title="Can read images">
                          <ImageIcon size={10} /> Vision
                        </Badge>
                      )}
                      {model.loaded === false && (
                        <Badge tone="muted" title="Not in memory on the server yet: the first reply loads it, which can take a minute or more">
                          Not loaded
                        </Badge>
                      )}
                      <Check size={15} className={`shrink-0 text-accent ${current ? "" : "invisible"}`} />
                    </div>
                  );
                })}
              </div>
            ))}
            {providers && options.length === 0 && q && <p className="px-3 py-3 text-sm text-muted">No models match “{query}”.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
