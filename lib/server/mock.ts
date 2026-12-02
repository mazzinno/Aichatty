// A fake model for development and demos: no API key, no GPU. It streams a
// reply that exercises the UI (markdown, code, tables, reasoning).

import type { ChatMessage, StreamEvent } from "@/lib/types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function textOf(content: ChatMessage["content"]): string {
  if (typeof content === "string") return content;
  return content.map((p) => (p.type === "text" ? p.text : "")).join("\n");
}

function lastUserMessage(messages: ChatMessage[]): ChatMessage | undefined {
  return [...messages].reverse().find((m) => m.role === "user");
}

/** Describe attachments the mock received, so uploads can be tested without a model. */
function describeInput(msg: ChatMessage | undefined): string[] {
  if (!msg) return [];
  const text = textOf(msg.content);
  const images = typeof msg.content === "string" ? 0 : msg.content.filter((p) => p.type === "image_url").length;
  const files = [...text.matchAll(/<(file|audio_transcript) name="([^"]+)"/g)].map((m) => `${m[2]} (${m[1] === "file" ? "document" : "audio"})`);
  const lines = [];
  if (images) lines.push(`- ${images} image(s)`);
  for (const f of files) lines.push(`- ${f}`);
  if (lines.length) lines.unshift(`I received ${text.length} characters of text plus:`);
  return lines;
}

/** The user's own words: the text after any attached-file blocks. */
function userWords(msg: ChatMessage | undefined): string {
  const text = textOf(msg?.content ?? "");
  return text.replace(/<(file|audio_transcript)[^>]*>[\s\S]*?<\/\1>/g, "").trim();
}

export async function* mockStream(
  messages: ChatMessage[],
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const last = lastUserMessage(messages);
  const prompt = userWords(last);
  const turns = messages.filter((m) => m.role === "user").length;

  const reasoning = "The user wants a reply. I'm the mock provider, so I'll echo them and show some formatting.";
  const reply = [
    `You said: **${prompt.slice(0, 200)}**`,
    "",
    ...describeInput(last),
    "",
    `This is the mock provider — there's no model behind it. It's turn ${turns} of this conversation.`,
    "",
    "| Provider | Where it runs |",
    "| --- | --- |",
    "| Groq | Cloud (free API) |",
    "| LM Studio | A friend's PC |",
    "",
    "```ts",
    "const reply = await chat({ provider: \"mock\", model: \"mock-echo\" });",
    "```",
    "",
    "Set `GROQ_API_KEY` or `LMSTUDIO_BASE_URL` in `.env.local` to talk to a real model.",
  ].join("\n");

  for (const word of reasoning.split(/(?<= )/)) {
    if (signal.aborted) return;
    await sleep(10);
    yield { type: "reasoning", text: word };
  }
  for (const piece of reply.split(/(?<=[ \n])/)) {
    if (signal.aborted) return;
    await sleep(15);
    yield { type: "delta", text: piece };
  }
  yield { type: "done", finishReason: "stop" };
}

export function mockComplete(messages: ChatMessage[]): string {
  const words = textOf(lastUserMessage(messages)?.content ?? "").split(/\s+/).filter(Boolean).slice(0, 5);
  return words.length ? `Mock: ${words.join(" ")}` : "Mock conversation";
}
