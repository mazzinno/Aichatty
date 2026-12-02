"use client";

import { useState } from "react";
import { Brain, Check, ChevronRight, CircleExclamationPoint, Copy, RotateCcw } from "lucide-react";
import { Markdown } from "./Markdown";
import { MessageAttachments } from "./MessageAttachments";
import { Logo } from "./Logo";
import { splitThinking } from "@/lib/client/think";
import type { Attachment } from "@/lib/types";

export interface BubbleMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: Attachment[];
  reasoning?: string;
  model?: string;
  tokensPerSec?: number;
  tokensEstimated?: boolean;
  error?: string;
  stopped?: boolean;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title="Copy"
      className="icon-btn"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check size={15} /> : <Copy size={15} />}
    </button>
  );
}

function Thinking({ text, active }: { text: string; active: boolean }) {
  return (
    <details className="group mb-3 w-fit max-w-full rounded-xl border border-line bg-surface/60" open={active}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 text-sm text-muted select-none hover:text-fg">
        <Brain size={14} />
        {active ? <span className="animate-pulse">Thinking…</span> : "Thought process"}
        <ChevronRight size={14} className="transition-transform group-open:rotate-90" />
      </summary>
      <div className="max-h-80 overflow-y-auto border-t border-line px-3 py-2 text-sm leading-6 whitespace-pre-wrap text-muted">
        {text}
      </div>
    </details>
  );
}

export function MessageBubble({
  message,
  streaming = false,
  isLast = false,
  onRegenerate,
}: {
  message: BubbleMessage;
  streaming?: boolean;
  /** The latest message keeps its action buttons visible; others show them on hover. */
  isLast?: boolean;
  onRegenerate?: () => void;
}) {
  if (message.role === "user") {
    return (
      <div className="group animate-rise flex flex-col items-end gap-1">
        {message.attachments && message.attachments.length > 0 && (
          <MessageAttachments attachments={message.attachments} />
        )}
        {message.content && (
          <div className="max-w-[80%] rounded-2xl rounded-br-md bg-raised px-4 py-2.5 leading-7 whitespace-pre-wrap break-words">
            {message.content}
          </div>
        )}
        <div className="h-7 opacity-0 transition-opacity group-hover:opacity-100">
          {message.content && <CopyButton text={message.content} />}
        </div>
      </div>
    );
  }

  const inline = splitThinking(message.content);
  const thinking = [message.reasoning?.trim(), inline.thinking].filter(Boolean).join("\n\n");
  const answer = inline.answer;
  const thinkingActive = streaming && !answer && (inline.thinkingOpen || !!message.reasoning);
  const waiting = streaming && !answer && !thinking;

  return (
    <div className="group animate-rise flex gap-3">
      <div className="pt-1">
        <Logo size={18} className={streaming ? "animate-pulse" : ""} />
      </div>
      <div className="min-w-0 flex-1">
        {thinking && <Thinking text={thinking} active={thinkingActive} />}

        {waiting && (
          <div className="flex h-7 items-center gap-2.5 text-sm text-muted">
            <span className="typing-dots" aria-hidden>
              <span />
              <span />
              <span />
            </span>
            Waiting for the model…
          </div>
        )}

        {answer && <Markdown text={answer} />}

        {message.error && (
          <div className="mt-2 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3 py-2 text-sm text-danger">
            <CircleExclamationPoint size={16} className="mt-0.5 shrink-0" />
            <span className="break-words">{message.error}</span>
          </div>
        )}
        {message.stopped && <p className="mt-1 text-xs text-muted italic">Stopped</p>}

        {!streaming && (
          <div
            className={`mt-1 flex h-7 items-center gap-0.5 text-xs text-muted transition-opacity ${
              isLast ? "" : "opacity-0 group-hover:opacity-100"
            }`}
          >
            {answer && <CopyButton text={answer} />}
            {onRegenerate && (
              <button type="button" title={message.error ? "Retry" : "Regenerate"} className="icon-btn" onClick={onRegenerate}>
                <RotateCcw size={15} />
              </button>
            )}
            {message.model && <span className="ml-1.5 truncate">{message.model}</span>}
            {message.tokensPerSec !== undefined && (
              <span className="shrink-0" title={message.tokensEstimated ? "Estimated from text length" : "Reported by the provider"}>
                &nbsp;· {message.tokensEstimated ? "~" : ""}
                {message.tokensPerSec} tok/s
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
