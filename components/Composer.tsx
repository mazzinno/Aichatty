"use client";

import { useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { ArrowUp, AudioLines, FileText, LoaderCircle, Mic, Plus, Square, TriangleExclamationPoint, X } from "lucide-react";
import type { Attachment, ProviderStatus } from "@/lib/types";
import { classify, estimateTokens, formatBytes, LIMITS, processFile } from "@/lib/client/attachments";
import { transcribeAudio } from "@/lib/client/api";
import { useRecorder } from "@/hooks/useRecorder";
import { ModelPicker, type ModelChoice } from "./ModelPicker";

/** A file being processed (or done) before the message is sent. */
interface Pending {
  key: string;
  name: string;
  kind: Attachment["kind"] | null;
  size: number;
  status: "processing" | "ready" | "error";
  error?: string;
  attachment?: Attachment;
}

export interface ComposerHandle {
  addFiles: (files: File[]) => void;
  /** Replace the draft text (used by the suggestion chips) and focus the box. */
  setText: (text: string) => void;
  /** Open the file picker. */
  pickFiles: () => void;
}

function formatSeconds(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function AttachmentChip({ item, onRemove }: { item: Pending; onRemove: () => void }) {
  const a = item.attachment;
  let detail: string;
  if (item.status === "processing") detail = item.kind === "audio" ? "Transcribing…" : "Reading…";
  else if (item.status === "error") detail = item.error ?? "Failed";
  else if (a?.kind === "image") detail = formatBytes(a.size);
  else detail = `~${estimateTokens(a?.text ?? "").toLocaleString()} tokens${a?.truncated ? " (truncated)" : ""}`;

  return (
    <div
      className={`flex max-w-64 items-center gap-2 rounded-xl border py-1.5 pr-1.5 pl-2 text-xs ${
        item.status === "error" ? "border-danger/30 bg-danger-soft text-danger" : "border-line bg-canvas"
      }`}
      title={a?.kind === "audio" ? a.text : (item.error ?? item.name)}
    >
      {a?.kind === "image" && a.dataUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- data: URL preview
        <img src={a.dataUrl} alt="" className="size-8 shrink-0 rounded-md object-cover" />
      ) : (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
          {item.status === "processing" ? (
            <LoaderCircle size={15} className="animate-spin" />
          ) : item.kind === "audio" ? (
            <AudioLines size={15} />
          ) : (
            <FileText size={15} />
          )}
        </span>
      )}
      <div className="min-w-0">
        <div className="truncate font-medium">{item.name}</div>
        <div className="truncate opacity-75">{detail}</div>
      </div>
      <button type="button" onClick={onRemove} className="icon-btn !p-0.5" title="Remove">
        <X size={14} />
      </button>
    </div>
  );
}

export function Composer({
  onSend,
  onStop,
  busy,
  disabledReason,
  providers,
  choice,
  onChooseModel,
  modelVision,
  canTranscribe,
  variant = "dock",
  ref,
}: {
  onSend: (text: string, attachments: Attachment[]) => void;
  onStop: () => void;
  /** A reply is being prepared or streamed in this chat: show Stop instead of Send. */
  busy: boolean;
  /** When set, sending is blocked and this explains why. */
  disabledReason?: string;
  providers: ProviderStatus[] | null;
  choice: ModelChoice | null;
  onChooseModel: (choice: ModelChoice) => void;
  /** Whether the selected model can see images. */
  modelVision: boolean;
  canTranscribe: boolean;
  /** "hero": centred on a new chat. "dock": pinned to the bottom of a conversation. */
  variant?: "hero" | "dock";
  ref?: Ref<ComposerHandle>;
}) {
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);
  const [micError, setMicError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const model = choice?.model;

  const update = (key: string, patch: Partial<Pending>) =>
    setPending((list) => list.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  const resize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  };

  const addFiles = (files: File[]) => {
    const room = Math.max(0, LIMITS.files - pending.length);
    const items = files.map((file, i): { file: File; item: Pending } => ({
      file,
      item: {
        key: `${Date.now()}-${i}-${Math.random()}`,
        name: file.name || "file",
        kind: classify(file),
        size: file.size,
        ...(i < room
          ? { status: "processing" as const }
          : { status: "error" as const, error: `At most ${LIMITS.files} files per message` }),
      },
    }));
    setPending((list) => [...list, ...items.map((x) => x.item)]);
    // Side effects stay out of the state updater (React may run updaters twice).
    for (const { file, item } of items) {
      if (item.status !== "processing") continue;
      processFile(file, transcribeAudio)
        .then((attachment) => update(item.key, { status: "ready", attachment }))
        .catch((err: Error) => update(item.key, { status: "error", error: err.message }));
    }
  };

  useImperativeHandle(ref, () => ({
    addFiles,
    pickFiles: () => fileInputRef.current?.click(),
    setText: (value: string) => {
      setText(value);
      requestAnimationFrame(() => {
        resize();
        const el = textareaRef.current;
        el?.focus();
        el?.setSelectionRange(value.length, value.length);
      });
    },
  }));

  const recorder = useRecorder(({ blob, filename }) => {
    addFiles([new File([blob], filename, { type: blob.type })]);
  });

  const toggleRecording = async () => {
    setMicError(null);
    if (recorder.recording) recorder.stop();
    else await recorder.start().catch((err: Error) => setMicError(err.message));
  };

  const ready = pending.filter((p) => p.status === "ready" && p.attachment).map((p) => p.attachment!);
  const processing = pending.some((p) => p.status === "processing");
  // Images only go to models that can see them: providers reject the whole
  // request otherwise. Offer a one-click switch to a vision model instead.
  const hasImages = ready.some((a) => a.kind === "image");
  const imageBlocked = hasImages && !!model && !modelVision;
  const visionModels: ModelChoice[] =
    providers?.flatMap((p) =>
      p.online ? p.models.filter((m) => m.vision).map((m) => ({ provider: p.id, model: m.id })) : [],
    ) ?? [];
  const canSend =
    (text.trim().length > 0 || ready.length > 0) &&
    !processing &&
    !busy &&
    !disabledReason &&
    !recorder.recording &&
    !imageBlocked;

  const submit = () => {
    if (!canSend) return;
    onSend(text.trim(), ready);
    setText("");
    setPending([]);
    requestAnimationFrame(resize);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const hero = variant === "hero";

  return (
    <div className={hero ? "w-full" : "mx-auto w-full max-w-3xl px-4 pb-3"}>
      {micError && (
        <p className="mb-2 flex items-start gap-1.5 px-1 text-xs text-amber-700 dark:text-amber-400">
          <TriangleExclamationPoint size={14} className="mt-px shrink-0" />
          {micError}
        </p>
      )}
      {imageBlocked && (
        <div className="mb-2 rounded-2xl border border-amber-300/60 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
          <p className="flex items-start gap-1.5">
            <TriangleExclamationPoint size={15} className="mt-0.5 shrink-0" />
            <span>
              <span className="font-medium">{model}</span> can&apos;t see images.{" "}
              {visionModels.length > 0 ? "Switch to a model that can:" : "No vision model is available right now. Remove the image to send."}
            </span>
          </p>
          {visionModels.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5 pl-5">
              {visionModels.map((c) => (
                <button
                  key={`${c.provider}:${c.model}`}
                  type="button"
                  onClick={() => onChooseModel(c)}
                  className="rounded-full border border-amber-400/60 bg-white/60 px-2.5 py-1 text-xs font-medium hover:bg-white dark:bg-black/20 dark:hover:bg-black/40"
                >
                  {c.model}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="rounded-3xl border border-line bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.04),0_12px_32px_-16px_rgb(0_0_0/0.18)] transition focus-within:border-accent/50 focus-within:shadow-[0_1px_2px_rgb(0_0_0/0.04),0_12px_32px_-12px_rgb(0_0_0/0.24)]">
        {pending.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {pending.map((p) => (
              <AttachmentChip key={p.key} item={p} onRemove={() => setPending((l) => l.filter((x) => x.key !== p.key))} />
            ))}
          </div>
        )}

        {recorder.recording ? (
          <div className="flex items-center gap-2.5 px-5 pt-4 pb-2 text-sm text-danger">
            <span className="size-2.5 animate-pulse rounded-full bg-danger" />
            Recording {formatSeconds(recorder.seconds)}
            <button type="button" className="ml-auto text-xs text-muted hover:text-fg hover:underline" onClick={() => recorder.stop(true)}>
              Cancel
            </button>
          </div>
        ) : (
          <textarea
            ref={textareaRef}
            rows={hero ? 2 : 1}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              resize();
            }}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                addFiles(files);
              }
            }}
            placeholder={disabledReason ?? (hero ? "How can I help you today?" : "Reply…")}
            title="Enter to send, Shift+Enter for a new line"
            className="block max-h-60 w-full resize-none bg-transparent px-5 pt-4 pb-1 text-[15px] leading-6 outline-none placeholder:text-muted/80"
            autoFocus
          />
        )}

        <div className="flex items-center gap-1 px-2.5 pt-1 pb-2.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              e.target.value = ""; // allow picking the same file again
            }}
          />
          <button
            type="button"
            className="icon-btn size-8 rounded-lg border border-line"
            title="Attach images, documents or audio"
            onClick={() => fileInputRef.current?.click()}
          >
            <Plus size={17} />
          </button>
          <button
            type="button"
            className={`icon-btn size-8 ${recorder.recording ? "!text-danger" : ""}`}
            title={
              !canTranscribe
                ? "Voice input needs speech-to-text: set GROQ_API_KEY in .env.local"
                : recorder.recording
                  ? "Stop recording"
                  : "Record a voice message"
            }
            disabled={!canTranscribe || busy}
            onClick={toggleRecording}
          >
            {recorder.recording ? <Square size={14} fill="currentColor" /> : <Mic size={17} />}
          </button>

          <div className="ml-auto flex min-w-0 items-center gap-1.5">
            <ModelPicker providers={providers} value={choice} onChange={onChooseModel} />
            {busy ? (
              <button type="button" onClick={onStop} title="Stop" className="send-btn">
                <Square size={12} fill="currentColor" />
              </button>
            ) : (
              <button type="button" onClick={submit} disabled={!canSend} title="Send" className="send-btn">
                {processing ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowUp size={17} strokeWidth={2.25} />}
              </button>
            )}
          </div>
        </div>
      </div>

      {!hero && <p className="mt-2 text-center text-[11px] text-muted">AI can make mistakes. Check important information.</p>}
    </div>
  );
}
