import type { ThreadMessage } from "@/store/threadStore";

/** Most turns sent per request. The sidecar trims further by size and by the run's token ceiling. */
export const MAX_CONTEXT_TURNS = 40;

export type ContextTurn = { role: "user" | "assistant"; content: string };

/** The earlier turns of a chat, as the sidecar reads them: people and Nilo only, no markers, no empty replies. */
export function contextTurns(messages: readonly ThreadMessage[] | undefined): ContextTurn[] {
  const turns: ContextTurn[] = [];
  for (const message of messages ?? []) {
    if ((message.role === "user" || message.role === "assistant") && message.content.trim()) {
      turns.push({ role: message.role, content: message.content });
    }
  }
  return turns.slice(-MAX_CONTEXT_TURNS);
}
