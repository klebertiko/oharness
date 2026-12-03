import type { Phase, Segment } from "@/components/agent-run/types";

/** Honest pieces of "what is happening now" — only fields that the segment actually has. */
export interface LiveActionParts {
  node?: string;
  phase?: Exclude<Phase, "">;
  phaseDetail?: string;
  tool?: string;
  /** Wall time of the current step when `startedAt` was captured; never invented. */
  stepElapsedMs?: number;
}

/**
 * Read the live action line from `run.plan[cursor]`. Missing data stays missing —
 * no placeholder phase, no fake timer, no tool name when nothing is in flight.
 */
export function liveActionParts(segment: Segment | undefined, now: number): LiveActionParts {
  if (!segment) return {};
  const parts: LiveActionParts = {};
  if (segment.label) parts.node = segment.label;
  if (segment.phase) parts.phase = segment.phase;
  if (segment.phaseDetail) parts.phaseDetail = segment.phaseDetail;
  for (let i = segment.blocks.length - 1; i >= 0; i--) {
    const block = segment.blocks[i];
    if (block.kind === "tool" && block.call.ok === undefined) {
      parts.tool = block.call.name;
      break;
    }
  }
  if (segment.startedAt != null) {
    parts.stepElapsedMs = Math.max(0, now - segment.startedAt);
  }
  return parts;
}
