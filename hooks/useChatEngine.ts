"use client";

// Runs one assistant reply at a time: builds the history from the server,
// streams the reply, saves it, and names new conversations.

import { useCallback, useRef, useState } from "react";
import { addMessage, fetchMessages, getConversation, updateConversation } from "@/lib/client/store";
import { newId } from "@/lib/client/ids";
import { generateTitle, streamChat } from "@/lib/client/api";
import { stripThinking } from "@/lib/client/think";
import { describeForTitle, toModelContent } from "@/lib/client/attachments";
import type { ChatMessage, ContentPart, StoredMessage } from "@/lib/types";

export interface LiveReply {
  /** Id the message will have once saved, so the UI can swap seamlessly. */
  id: string;
  conversationId: string;
  provider: string;
  model: string;
  content: string;
  reasoning: string;
  done: boolean;
  /** Set if the reply failed, or finished but couldn't be saved. */
  error?: string;
}

function buildHistory(systemPrompt: string, stored: StoredMessage[], vision: boolean): ChatMessage[] {
  const out: ChatMessage[] = [];
  if (systemPrompt.trim()) out.push({ role: "system", content: systemPrompt.trim() });

  // Only the most recent message with images re-sends them; earlier images
  // become a one-line note. Images cost many tokens and small models have
  // small context windows. Text-only models get only the notes: providers
  // reject any image in the request (e.g. Groq: "content must be a string"),
  // which would otherwise break every later message in the chat.
  const lastWithImages = vision
    ? stored.findLast((m) => m.attachments?.some((a) => a.kind === "image"))
    : undefined;

  for (const m of stored) {
    const content =
      m.role === "assistant" ? stripThinking(m.content) : toModelContent(m, m === lastWithImages);
    if (typeof content === "string" && !content.trim()) continue; // failed/empty replies
    const prev = out[out.length - 1];
    // Some chat templates require strict user/assistant alternation: merge repeats.
    if (prev && prev.role === m.role) prev.content = mergeContent(prev.content, content);
    else out.push({ role: m.role, content });
  }
  return out;
}

function mergeContent(a: ChatMessage["content"], b: ChatMessage["content"]): ChatMessage["content"] {
  if (typeof a === "string" && typeof b === "string") return `${a}\n\n${b}`;
  const parts = (c: ChatMessage["content"]): ContentPart[] => (typeof c === "string" ? [{ type: "text", text: c }] : c);
  return [...parts(a), ...parts(b)];
}

export function useChatEngine() {
  const [live, setLive] = useState<LiveReply | null>(null);
  /** Conversation whose reply is being set up (history loading), before streaming starts. */
  const [preparing, setPreparing] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const streaming = live !== null && !live.done;

  /** `vision`: whether the conversation's model accepts images. */
  const generate = useCallback(async (conversationId: string, { vision }: { vision: boolean }) => {
    if (abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setPreparing(conversationId);

    let conv, history;
    try {
      conv = await getConversation(conversationId);
      history = buildHistory(conv.systemPrompt, await fetchMessages(conversationId), vision);
    } catch (err) {
      abortRef.current = null;
      throw err;
    } finally {
      setPreparing(null);
    }
    if (controller.signal.aborted) {
      abortRef.current = null; // stopped before the request was sent
      return;
    }

    const reply: LiveReply = {
      id: newId(),
      conversationId,
      provider: conv.provider,
      model: conv.model,
      content: "",
      reasoning: "",
      done: false,
    };
    setLive(reply);

    // Batch token updates to one render per animation frame.
    let frame = 0;
    const flush = () => {
      frame = 0;
      setLive({ ...reply });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(flush);
    };

    let firstTokenAt = 0;
    let completionTokens: number | undefined;
    let error: string | undefined;
    let stopped = false;

    try {
      await streamChat(
        { provider: conv.provider, model: conv.model, messages: history },
        controller.signal,
        (e) => {
          if (e.type === "delta" || e.type === "reasoning") {
            firstTokenAt ||= performance.now();
            if (e.type === "delta") reply.content += e.text;
            else reply.reasoning += e.text;
            schedule();
          } else if (e.type === "done") {
            completionTokens = e.completionTokens;
          } else if (e.type === "error") {
            error = e.message;
          }
        },
      );
    } catch (err) {
      if (controller.signal.aborted) stopped = true;
      else error = (err as Error).message || "Request failed";
    }
    cancelAnimationFrame(frame);

    let tokensPerSec: number | undefined;
    const seconds = firstTokenAt ? (performance.now() - firstTokenAt) / 1000 : 0;
    const tokens = completionTokens ?? Math.round((reply.content.length + reply.reasoning.length) / 4);
    if (seconds > 0.25 && tokens > 0) tokensPerSec = Math.round((tokens / seconds) * 10) / 10;

    try {
      await addMessage({
        id: reply.id,
        conversationId,
        role: "assistant",
        content: reply.content,
        reasoning: reply.reasoning || undefined,
        provider: conv.provider,
        model: conv.model,
        tokensPerSec,
        tokensEstimated: completionTokens === undefined,
        error,
        stopped: stopped || undefined,
      });
    } catch (err) {
      // Keep the reply on screen, but say it wasn't saved.
      error = `${error ? `${error} — ` : ""}This reply couldn't be saved: ${(err as Error).message}`;
    } finally {
      // Keep the finished reply around (marked done) so there is no flicker
      // while the saved copy loads; the UI shows the saved one once it appears.
      setLive({ ...reply, done: true, error });
      abortRef.current = null;
    }

    if (!conv.titled && !error && reply.content.trim()) {
      try {
        const firstUser = (await fetchMessages(conversationId)).find((m) => m.role === "user");
        const titleText = firstUser ? describeForTitle(firstUser).trim() : "";
        const title = titleText ? await generateTitle(conv.provider, conv.model, titleText) : null;
        await updateConversation(conversationId, { titled: true, ...(title && { title }) });
      } catch {
        // A missing title isn't worth bothering the user about.
      }
    }
  }, []);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  return { live, streaming, preparing, generate, stop };
}
