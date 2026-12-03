"use client";

import { useEffect, useRef, useState, type ComponentType } from "react";
import {
  CircleExclamationPoint,
  CodeXml,
  FileText,
  Image as ImageIcon,
  Lightbulb,
  PanelLeftOpen,
  RotateCcw,
  SlidersHorizontal,
  SquarePen,
  X,
} from "lucide-react";
import { Sidebar } from "./Sidebar";
import { MessageBubble } from "./MessageBubble";
import { Composer, type ComposerHandle } from "./Composer";
import { type ModelChoice } from "./ModelPicker";
import { Logo } from "./Logo";
import { SettingsPanel } from "./SettingsPanel";
import { useChatEngine } from "@/hooks/useChatEngine";
import {
  addMessage,
  createConversation,
  deleteMessage,
  prepareAttachments,
  updateConversation,
  useConversations,
  useMessages,
} from "@/lib/client/store";
import { newId } from "@/lib/client/ids";
import { fetchProviders } from "@/lib/client/api";
import { titleFromText } from "@/lib/client/think";
import { describeForTitle } from "@/lib/client/attachments";
import { looksLikeVisionModel } from "@/lib/models";
import type { Attachment, ModelInfo, ModelsResponse, ProviderStatus, User } from "@/lib/types";

const LAST_CHOICE_KEY = "aichatty:last-model";
const SIDEBAR_KEY = "aichatty:sidebar-collapsed";

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable (private mode etc.) — not important
  }
}

function findModel(list: ProviderStatus[] | null, c: ModelChoice | null): ModelInfo | undefined {
  if (!list || !c) return undefined;
  return list.find((p) => p.id === c.provider && p.online)?.models.find((m) => m.id === c.model);
}

function isAvailable(list: ProviderStatus[], c: ModelChoice) {
  return findModel(list, c) !== undefined;
}

/**
 * Last-used model if still available, else the first real provider's
 * default — preferring models that are already loaded (instant replies).
 */
function pickDefault(list: ProviderStatus[]): ModelChoice | null {
  const saved = readStorage<ModelChoice | null>(LAST_CHOICE_KEY, null);
  if (saved && isAvailable(list, saved)) return saved;
  const online = list.filter((p) => p.online && p.models.length > 0);
  const p = online.find((x) => x.id !== "mock") ?? online[0];
  if (!p) return null;
  const model =
    p.models.find((m) => m.id === p.defaultModel && m.loaded !== false) ??
    p.models.find((m) => m.loaded !== false) ??
    p.models[0];
  return { provider: p.id, model: model.id };
}

function greeting(name: string): string {
  const hour = new Date().getHours();
  const part = hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const first = name.trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

const SUGGESTIONS: { icon: ComponentType<{ size?: number }>; label: string; text: string; attach?: boolean }[] = [
  { icon: FileText, label: "Summarize a file", text: "Summarize the attached file in 5 bullet points.", attach: true },
  { icon: CodeXml, label: "Explain code", text: "Explain what this code does, step by step:\n\n" },
  { icon: ImageIcon, label: "Describe an image", text: "What's in this image?", attach: true },
  { icon: Lightbulb, label: "Brainstorm ideas", text: "Give me 10 creative ideas for " },
];

function SystemPromptEditor({ value, onSave }: { value: string; onSave: (text: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <div className="px-4 pb-2">
      <div className="mx-auto max-w-3xl rounded-2xl border border-line bg-surface p-3">
        <label className="mb-1.5 block text-xs font-medium text-muted">
          System prompt for this chat · saved when you click away
        </label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => text !== value && onSave(text)}
          rows={3}
          placeholder="e.g. You are a concise assistant that answers in French."
          className="w-full resize-y rounded-lg bg-canvas px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-accent/30"
        />
      </div>
    </div>
  );
}

export function ChatApp({ user }: { user: User }) {
  const [providers, setProviders] = useState<ProviderStatus[] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftChoice, setDraftChoice] = useState<ModelChoice | null>(null);
  const [draftSystem, setDraftSystem] = useState("");
  const [showSystem, setShowSystem] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // This component only renders in the browser (after the session check), so
  // reading localStorage during the first render is safe.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => readStorage(SIDEBAR_KEY, false));
  const [canTranscribe, setCanTranscribe] = useState(false);
  const [dragging, setDragging] = useState(false);
  /** Conversation we're saving a message into, before the engine takes over. */
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const composerRef = useRef<ComposerHandle>(null);
  const engine = useChatEngine();

  useEffect(() => {
    let cancelled = false;
    fetchProviders()
      .catch((err): ModelsResponse => ({
        providers: [{ id: "server", name: "Server", online: false, models: [], error: (err as Error).message }],
        transcription: false,
      }))
      .then(({ providers: list, transcription }) => {
        if (cancelled) return;
        lastProviderLoad.current = Date.now();
        setProviders(list);
        setCanTranscribe(transcription);
        setDraftChoice((prev) => (prev && isAvailable(list, prev) ? prev : pickDefault(list)));
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  // Keep the model list current without a page reload (e.g. a model newly
  // loaded in LM Studio): re-check every 2 minutes while the tab is visible,
  // and when the user comes back to the tab. Done quietly, with no spinner.
  const lastProviderLoad = useRef(0);
  useEffect(() => {
    const refreshIfStale = (maxAgeMs: number) => {
      if (document.visibilityState === "visible" && Date.now() - lastProviderLoad.current > maxAgeMs) {
        setRefreshKey((k) => k + 1);
      }
    };
    const interval = setInterval(() => refreshIfStale(110_000), 120_000);
    const onVisible = () => refreshIfStale(30_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  const { data: conversations } = useConversations();
  const conversation = activeId ? conversations?.find((c) => c.id === activeId) : undefined;
  const { data: messages, error: messagesError } = useMessages(activeId);

  const choice: ModelChoice | null = conversation
    ? { provider: conversation.provider, model: conversation.model }
    : draftChoice;
  const systemPrompt = conversation ? conversation.systemPrompt : draftSystem;
  // Can the selected model see images? The provider's flag when known, else a guess from the name.
  const modelVision = choice ? (findModel(providers, choice)?.vision ?? looksLikeVisionModel(choice.model)) : false;

  // Which conversation (if any) has a reply in progress, from the moment Send
  // is pressed until the answer has finished streaming.
  const live = engine.live;
  const streamingIn = engine.streaming ? live?.conversationId : undefined;
  const busyIn = sendingTo ?? engine.preparing ?? streamingIn ?? null;
  // A chat being created from the new-chat screen counts as the current one.
  const viewId = activeId ?? sendingTo;
  const busyHere = busyIn !== null && busyIn === viewId;
  const busyElsewhere = busyIn !== null && busyIn !== viewId;
  const liveHere = live && live.conversationId === activeId && !messages?.some((m) => m.id === live.id) ? live : null;
  // Before the first token arrives, show a "waiting" reply right away.
  const showPlaceholder = busyHere && !(liveHere && !liveHere.done) && !streamingIn;
  const last = messages?.at(-1);

  // Keep the view pinned to the bottom while new tokens arrive, unless the
  // user has scrolled up to read something.
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  useEffect(() => {
    stickToBottom.current = true;
  }, [activeId]);
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, live, showPlaceholder]);

  const refreshProviders = () => {
    setProviders(null);
    setRefreshKey((k) => k + 1);
  };

  const selectConversation = (id: string | null) => {
    setActiveId(id);
    setShowSystem(false);
    setSidebarOpen(false);
  };

  const newChat = () => {
    selectConversation(null);
    setDraftSystem("");
  };

  const toggleSidebar = (collapsed: boolean) => {
    setSidebarCollapsed(collapsed);
    writeStorage(SIDEBAR_KEY, collapsed);
  };

  /** Run a save/generate action, showing a banner instead of failing silently. */
  const attempt = async (action: () => Promise<void>) => {
    setActionError(null);
    try {
      await action();
    } catch (err) {
      setActionError((err as Error).message);
    }
  };

  const chooseModel = (c: ModelChoice) => {
    writeStorage(LAST_CHOICE_KEY, c);
    if (conversation) attempt(() => updateConversation(conversation.id, { provider: c.provider, model: c.model }));
    else setDraftChoice(c);
  };

  const send = (text: string, attachments: Attachment[]) =>
    attempt(async () => {
      if (!choice) return;
      stickToBottom.current = true;
      const id = activeId ?? newId();
      setSendingTo(id);
      try {
        // Audio recordings are uploaded first; messages reference them by id.
        const stored = await prepareAttachments(attachments);
        if (!activeId) {
          await createConversation({
            id,
            title: titleFromText(describeForTitle({ content: text, attachments: stored })),
            provider: choice.provider,
            model: choice.model,
            systemPrompt: draftSystem,
          });
          setActiveId(id);
          setDraftSystem("");
        }
        await addMessage({
          id: newId(),
          conversationId: id,
          role: "user",
          content: text,
          ...(stored.length > 0 && { attachments: stored }),
        });
      } finally {
        setSendingTo(null); // the engine marks itself busy in the same render
      }
      await engine.generate(id, { vision: modelVision });
    });

  /** Replace the last assistant reply (or answer a dangling user message). */
  const regenerate = () =>
    attempt(async () => {
      if (!activeId || !last) return;
      stickToBottom.current = true;
      setSendingTo(activeId);
      try {
        if (last.role === "assistant") await deleteMessage(activeId, last.id);
      } finally {
        setSendingTo(null);
      }
      await engine.generate(activeId, { vision: modelVision });
    });

  const disabledReason = busyElsewhere
    ? "Wait for the reply in the other chat to finish…"
    : !providers
      ? "Loading models…"
      : !choice
        ? "No model available — check Providers in the sidebar"
        : undefined;

  const composerProps = {
    onSend: send,
    onStop: engine.stop,
    busy: busyHere,
    disabledReason,
    providers,
    choice,
    onChooseModel: chooseModel,
    modelVision,
    canTranscribe,
    ref: composerRef,
  };

  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar
        user={user}
        activeId={activeId}
        onSelect={selectConversation}
        onNew={newChat}
        providers={providers}
        onRefreshProviders={refreshProviders}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        collapsed={sidebarCollapsed}
        onCollapse={() => toggleSidebar(true)}
        onOpenSettings={() => {
          setShowSettings(true);
          setSidebarOpen(false);
        }}
      />

      <main
        className="relative flex min-w-0 flex-1 flex-col"
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          setDragging(false);
          composerRef.current?.addFiles(Array.from(e.dataTransfer.files));
        }}
      >
        {dragging && (
          <div className="pointer-events-none absolute inset-3 z-10 flex items-center justify-center rounded-3xl border-2 border-dashed border-accent/60 bg-canvas/85 text-sm font-medium text-accent backdrop-blur-sm">
            Drop images, documents or audio to attach
          </div>
        )}

        <header className="flex h-12 shrink-0 items-center gap-1 px-2">
          <button type="button" className="icon-btn md:hidden" onClick={() => setSidebarOpen(true)} title="Chats">
            <PanelLeftOpen size={18} />
          </button>
          {sidebarCollapsed && (
            <>
              <button type="button" className="icon-btn hidden md:inline-flex" onClick={() => toggleSidebar(false)} title="Show sidebar">
                <PanelLeftOpen size={18} />
              </button>
              <button type="button" className="icon-btn hidden md:inline-flex" onClick={newChat} title="New chat">
                <SquarePen size={17} />
              </button>
            </>
          )}
          <h1 className="min-w-0 flex-1 truncate px-2 text-sm font-medium">{conversation?.title}</h1>
          <button
            type="button"
            className={`icon-btn ${showSystem || systemPrompt.trim() ? "!text-accent" : ""}`}
            onClick={() => setShowSystem((s) => !s)}
            title="System prompt"
          >
            <SlidersHorizontal size={17} />
          </button>
        </header>

        {showSystem && (
          <SystemPromptEditor
            key={activeId ?? "draft"}
            value={systemPrompt}
            onSave={(text) =>
              conversation
                ? attempt(() => updateConversation(conversation.id, { systemPrompt: text }))
                : setDraftSystem(text)
            }
          />
        )}

        {activeId === null ? (
          /* New chat: greeting and composer in the middle of the screen. */
          <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 pb-[10vh]">
            <div className="w-full max-w-2xl">
              <div className="mb-7 flex items-center justify-center gap-3">
                <Logo size={32} />
                <h2 className="font-serif text-3xl tracking-tight sm:text-[2.6rem]">{greeting(user.name)}</h2>
              </div>
              {actionError && (
                <p className="mb-2 flex items-start gap-2 px-1 text-sm text-danger">
                  <CircleExclamationPoint size={16} className="mt-0.5 shrink-0" /> {actionError}
                </p>
              )}
              <Composer variant="hero" {...composerProps} />
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map(({ icon: Icon, label, text, attach }) => (
                  <button
                    key={label}
                    type="button"
                    className="soft-btn rounded-full text-muted hover:text-fg"
                    onClick={() => {
                      composerRef.current?.setText(text);
                      if (attach) composerRef.current?.pickFiles();
                    }}
                  >
                    <Icon size={15} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div
              ref={scrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}
              className="flex-1 overflow-y-auto"
            >
              <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 pt-4 pb-8">
                {messages?.map((m) => (
                  <MessageBubble
                    key={m.id}
                    message={m}
                    isLast={m === last && !liveHere && !showPlaceholder}
                    onRegenerate={m === last && m.role === "assistant" && busyIn === null ? regenerate : undefined}
                  />
                ))}
                {liveHere && (
                  <MessageBubble
                    message={{
                      role: "assistant",
                      content: liveHere.content,
                      reasoning: liveHere.reasoning,
                      model: liveHere.model,
                      error: liveHere.error,
                    }}
                    streaming={!liveHere.done}
                    isLast
                  />
                )}
                {showPlaceholder && <MessageBubble message={{ role: "assistant", content: "" }} streaming />}
                {last?.role === "user" && !liveHere && busyIn === null && (
                  <button type="button" onClick={regenerate} className="soft-btn self-start">
                    <RotateCcw size={14} /> Generate reply
                  </button>
                )}
              </div>
            </div>

            <div className="relative">
              <div className="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-linear-to-t from-canvas" />
              {(actionError || messagesError) && (
                <div className="mx-auto flex w-full max-w-3xl items-start gap-2 px-5 pb-2 text-sm text-danger">
                  <CircleExclamationPoint size={16} className="mt-0.5 shrink-0" />
                  <span className="flex-1">{actionError ?? `Couldn't load messages: ${messagesError?.message}`}</span>
                  {actionError && (
                    <button type="button" className="icon-btn !p-0.5" title="Dismiss" onClick={() => setActionError(null)}>
                      <X size={14} />
                    </button>
                  )}
                </div>
              )}
              <Composer {...composerProps} />
            </div>
          </>
        )}
      </main>

      {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} onChanged={() => setRefreshKey((k) => k + 1)} />}
    </div>
  );
}
