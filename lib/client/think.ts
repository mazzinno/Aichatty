// Some models (DeepSeek-R1, Qwen3, …) put their reasoning inline as
// <think>…</think> at the start of the content. Split it out for display.

export function splitThinking(content: string): { thinking: string; answer: string; thinkingOpen: boolean } {
  const match = content.match(/^\s*<think>([\s\S]*?)(<\/think>|$)/);
  if (!match) return { thinking: "", answer: content, thinkingOpen: false };
  return {
    thinking: match[1].trim(),
    answer: content.slice(match[0].length).trimStart(),
    thinkingOpen: match[2] === "",
  };
}

/** Content to send back to the model as history: without the reasoning. */
export function stripThinking(content: string): string {
  return splitThinking(content).answer;
}

export function titleFromText(text: string): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > 48 ? `${oneLine.slice(0, 45)}…` : oneLine || "New chat";
}
