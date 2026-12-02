"use client";

import { useState } from "react";
import { ChevronRight, LogOut, PanelLeftClose, Settings, Pencil, Pin, PinOff, RefreshCw, Search, SquarePen, Trash, X } from "lucide-react";
import { deleteConversation, logout, updateConversation, useConversations } from "@/lib/client/store";
import type { Conversation, ProviderStatus, User } from "@/lib/types";
import { Logo } from "./Logo";

/** Show failed writes instead of failing silently (the list is re-fetched either way). */
const report = (p: Promise<unknown>) => p.catch((err: Error) => alert(err.message));

/** Group conversations the way chat apps do: pinned, then by recency. */
function groupConversations(list: Conversation[]): [string, Conversation[]][] {
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const day = 86_400_000;
  const groups: Record<string, Conversation[]> = { Pinned: [], Today: [], Yesterday: [], "Previous 7 days": [], Older: [] };
  for (const c of list) {
    if (c.pinned) groups.Pinned.push(c);
    else if (c.updatedAt >= startOfToday) groups.Today.push(c);
    else if (c.updatedAt >= startOfToday - day) groups.Yesterday.push(c);
    else if (c.updatedAt >= startOfToday - 7 * day) groups["Previous 7 days"].push(c);
    else groups.Older.push(c);
  }
  return Object.entries(groups).filter(([, items]) => items.length > 0);
}

function ConversationItem({
  conv,
  active,
  onSelect,
  onDeleted,
}: {
  conv: Conversation;
  active: boolean;
  onSelect: () => void;
  onDeleted: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(conv.title);

  const save = () => {
    const title = draft.trim();
    if (title && title !== conv.title) report(updateConversation(conv.id, { title, titled: true }));
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") setEditing(false);
        }}
        className="w-full rounded-lg border border-accent/50 bg-surface px-2.5 py-1.5 text-sm outline-none"
      />
    );
  }

  return (
    <div
      className={`group relative flex items-center rounded-lg text-sm transition-colors ${
        active ? "bg-raised font-medium" : "text-fg/85 hover:bg-raised/70"
      }`}
    >
      <button type="button" onClick={onSelect} className="min-w-0 flex-1 truncate px-2.5 py-1.5 text-left" title={conv.title}>
        {conv.title}
      </button>
      <div
        className={`absolute right-1 flex rounded-md bg-linear-to-l from-raised from-70% pl-4 ${
          active ? "" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
        }`}
      >
        <button
          type="button"
          className="icon-btn !p-1"
          title={conv.pinned ? "Unpin" : "Pin"}
          onClick={() => report(updateConversation(conv.id, { pinned: !conv.pinned }))}
        >
          {conv.pinned ? <PinOff size={14} /> : <Pin size={14} />}
        </button>
        <button
          type="button"
          className="icon-btn !p-1"
          title="Rename"
          onClick={() => {
            setDraft(conv.title);
            setEditing(true);
          }}
        >
          <Pencil size={14} />
        </button>
        <button
          type="button"
          className="icon-btn !p-1 hover:!text-danger"
          title="Delete"
          onClick={async () => {
            if (!confirm(`Delete "${conv.title}"? This can't be undone.`)) return;
            onDeleted();
            await report(deleteConversation(conv.id));
          }}
        >
          <Trash size={14} />
        </button>
      </div>
    </div>
  );
}

/** Compact provider health: coloured dots, details on demand. */
function ProviderStatusPanel({ providers, onRefresh }: { providers: ProviderStatus[] | null; onRefresh: () => void }) {
  const [open, setOpen] = useState(false);
  const offline = providers?.filter((p) => !p.online) ?? [];
  return (
    <div className="px-2 pb-1 text-xs">
      <div className="flex items-center">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-muted hover:bg-raised/70 hover:text-fg"
        >
          <ChevronRight size={13} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
          <span>Providers</span>
          <span className="flex gap-1">
            {providers?.map((p) => (
              <span key={p.id} className={`size-1.5 rounded-full ${p.online ? "bg-emerald-500" : "bg-muted/50"}`} />
            ))}
          </span>
          {offline.length > 0 && <span className="truncate">· {offline.length} offline</span>}
        </button>
        <button type="button" className="icon-btn !p-1" title="Re-check providers" onClick={onRefresh}>
          <RefreshCw size={13} className={providers ? "" : "animate-spin"} />
        </button>
      </div>
      {open && (
        <ul className="space-y-1 px-2.5 pt-1 pb-2">
          {providers?.map((p) => (
            <li key={p.id} title={p.error ?? `${p.models.length} model(s)`}>
              <div className="flex items-center gap-2">
                <span className={`size-1.5 shrink-0 rounded-full ${p.online ? "bg-emerald-500" : "bg-muted/50"}`} />
                <span className="truncate">{p.name}</span>
                <span className="ml-auto shrink-0 text-muted">{p.online ? `${p.models.length} models` : "offline"}</span>
              </div>
              {!p.online && p.error && <p className="mt-0.5 line-clamp-2 pl-3.5 text-muted">{p.error}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Account({ user, onOpenSettings }: { user: User; onOpenSettings: () => void }) {
  return (
    <div className="flex items-center gap-2.5 border-t border-line px-3 py-3 text-sm">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent uppercase">
        {user.name.slice(0, 1)}
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate font-medium">{user.name}</div>
        <div className="truncate text-xs text-muted">{user.email}</div>
      </div>
      {user.isAdmin && (
        <button type="button" className="icon-btn" title="Settings" onClick={onOpenSettings}>
          <Settings size={16} />
        </button>
      )}
      <button type="button" className="icon-btn" title="Log out" onClick={() => logout()}>
        <LogOut size={16} />
      </button>
    </div>
  );
}

export function Sidebar({
  user,
  activeId,
  onSelect,
  onNew,
  providers,
  onRefreshProviders,
  open,
  onClose,
  collapsed,
  onCollapse,
  onOpenSettings,
}: {
  user: User;
  onOpenSettings: () => void;
  activeId: string | null;
  onSelect: (id: string | null) => void;
  onNew: () => void;
  providers: ProviderStatus[] | null;
  onRefreshProviders: () => void;
  /** Mobile: drawer open. */
  open: boolean;
  onClose: () => void;
  /** Desktop: sidebar hidden. */
  collapsed: boolean;
  onCollapse: () => void;
}) {
  const [query, setQuery] = useState("");
  const { data: conversations, error: listError } = useConversations();

  const q = query.trim().toLowerCase();
  const visible = (conversations ?? []).filter((c) => !q || c.title.toLowerCase().includes(q));

  return (
    <>
      {open && <div className="fixed inset-0 z-20 bg-black/30 backdrop-blur-[1px] md:hidden" onClick={onClose} />}
      <aside
        className={`fixed inset-y-0 left-0 z-30 flex w-72 flex-col border-r border-line bg-sidebar transition-transform md:static md:z-auto md:w-[268px] md:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        } ${collapsed ? "md:hidden" : ""}`}
      >
        <div className="flex items-center gap-2 px-3 pt-3 pb-2">
          <Logo size={22} />
          <span className="flex-1 font-serif text-lg font-semibold tracking-tight">AiChatty</span>
          <button type="button" className="icon-btn md:hidden" onClick={onClose} title="Close">
            <X size={18} />
          </button>
          <button type="button" className="icon-btn hidden md:inline-flex" onClick={onCollapse} title="Hide sidebar">
            <PanelLeftClose size={18} />
          </button>
        </div>

        <div className="space-y-1 px-2 pb-2">
          <button
            type="button"
            onClick={onNew}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors hover:bg-raised/70"
          >
            <span className="flex size-6 items-center justify-center rounded-full bg-accent text-accent-fg">
              <SquarePen size={13} />
            </span>
            New chat
          </button>
          <label className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-muted focus-within:bg-raised/70">
            <Search size={15} className="shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chats"
              className="w-full bg-transparent text-fg outline-none placeholder:text-muted"
            />
          </label>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 pb-2">
          {groupConversations(visible).map(([label, items]) => (
            <div key={label} className="mb-3">
              <h3 className="px-2.5 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted uppercase">{label}</h3>
              <div className="space-y-px">
                {items.map((c) => (
                  <ConversationItem
                    key={c.id}
                    conv={c}
                    active={c.id === activeId}
                    onSelect={() => onSelect(c.id)}
                    onDeleted={() => c.id === activeId && onSelect(null)}
                  />
                ))}
              </div>
            </div>
          ))}
          {conversations && visible.length === 0 && (
            <p className="px-2.5 py-4 text-sm text-muted">{q ? "No matching chats." : "Your chats will appear here."}</p>
          )}
          {!conversations && !listError && <p className="px-2.5 py-4 text-sm text-muted">Loading chats…</p>}
          {listError && <p className="px-2.5 py-4 text-sm text-danger">Couldn&apos;t load chats: {listError.message}</p>}
        </nav>

        <ProviderStatusPanel providers={providers} onRefresh={onRefreshProviders} />
        <Account user={user} onOpenSettings={onOpenSettings} />
      </aside>
    </>
  );
}
