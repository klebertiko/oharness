/**
 * Local A/B human-proxy routes on the sidecar (ADR 0066 S10 / #369).
 * Auth rides on the patched fetch in apiBase (Bearer sidecar token).
 */

import { apiUrl } from "@/lib/apiBase";
import {
  type FlowAbProxyEvent,
  isLocalSidecarUrl,
  sanitizeFlowAbEvent,
} from "@/lib/flowAbProxies";

export type FlowAbSession = { active: boolean; session_id: string | null };

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

function assertLocal(url: string): void {
  if (!isLocalSidecarUrl(url)) {
    throw new Error("A/B proxy calls must stay on the local sidecar");
  }
}

export const flowAbApi = {
  getSession: async (): Promise<FlowAbSession> => {
    const url = apiUrl("/flow/ab/session");
    assertLocal(url);
    return parse(await fetch(url));
  },

  startSession: async (): Promise<FlowAbSession> => {
    const url = apiUrl("/flow/ab/session");
    assertLocal(url);
    return parse(await fetch(url, { method: "POST" }));
  },

  endSession: async (): Promise<FlowAbSession> => {
    const url = apiUrl("/flow/ab/session");
    assertLocal(url);
    return parse(await fetch(url, { method: "DELETE" }));
  },

  postEvent: async (raw: Record<string, unknown>): Promise<FlowAbProxyEvent> => {
    const event = sanitizeFlowAbEvent(raw);
    const url = apiUrl("/flow/ab/events");
    assertLocal(url);
    return parse(
      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(event),
      }),
    );
  },

  listEvents: async (): Promise<{ session_id: string | null; events: FlowAbProxyEvent[] }> => {
    const url = apiUrl("/flow/ab/events");
    assertLocal(url);
    return parse(await fetch(url));
  },

  wipe: async (): Promise<{ events: [] }> => {
    const url = apiUrl("/flow/ab/events");
    assertLocal(url);
    return parse(await fetch(url, { method: "DELETE" }));
  },
};
