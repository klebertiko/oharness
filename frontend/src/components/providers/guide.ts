/** Each provider's setup guide lives in the repo, under docs/guides/providers/. */
const GUIDES = "https://github.com/klebertiko/oharness/blob/main/docs/guides/providers";

/** Providers with a guide. An endpoint the screen cannot create has none. */
const GUIDED = new Set(["anthropic", "openai", "cursor", "ollama", "openrouter", "xai", "deepseek", "gemini"]);

export function setupGuideUrl(provider: string): string | null {
  return GUIDED.has(provider) ? `${GUIDES}/${encodeURIComponent(provider)}.md` : null;
}
