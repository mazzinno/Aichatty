// Model capability guesses shared by the server and the browser.

/**
 * Does this model name look like it accepts images? Used when the provider
 * doesn't say (LM Studio does; Groq and most OpenAI-compatible servers don't).
 */
export function looksLikeVisionModel(model: string): boolean {
  return /(^|[-_/.])(vl|vision|llava|bakllava|pixtral|moondream|minicpm-v|llama-4|gemma-3|gemma-4|qwen2\.5-omni|qwen3-omni|gpt-4o|gpt-4\.1|mistral-small-3)/i.test(
    model,
  );
}
