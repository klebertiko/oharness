import { apiUrl } from "@/lib/apiBase";

export type MemoryKind = "profile" | "rule" | "fact";

export type MemoryItem = {
  id: string;
  kind: MemoryKind;
  text: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
};

/** Shown when the sidecar cannot be reached or gives no reason. */
export const UNAVAILABLE = "nilo.memory.error.unavailable";

async function send(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new Error(UNAVAILABLE);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const code = body?.detail?.code ?? UNAVAILABLE;
    throw new Error(code);
  }
  return response;
}

export const memoryApi = {
  list: () => send("/nilo/memory").then((response) => response.json() as Promise<MemoryItem[]>),
  create: (body: { kind: MemoryKind; text: string }) =>
    send("/nilo/memory", { method: "POST", body: JSON.stringify(body) }).then((response) => response.json() as Promise<MemoryItem>),
  update: (id: string, body: { text?: string; pinned?: boolean }) =>
    send(`/nilo/memory/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) }).then((response) => response.json() as Promise<MemoryItem>),
  forget: (id: string) => send(`/nilo/memory/${encodeURIComponent(id)}`, { method: "DELETE" }).then(() => undefined),
  forgetAll: (confirm: string) =>
    send(`/nilo/memory?all=true&confirm=${encodeURIComponent(confirm)}`, { method: "DELETE" }).then((response) => response.json() as Promise<{ deleted: number }>),
};
