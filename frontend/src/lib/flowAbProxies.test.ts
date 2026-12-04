import { describe, expect, it } from "vitest";
import {
  FLOW_AB_FORBIDDEN_CONTENT_KEYS,
  FLOW_AB_PROXY_KINDS,
  FlowAbProxyError,
  isLocalSidecarUrl,
  sanitizeFlowAbEvent,
} from "./flowAbProxies";

describe("flowAbProxies sanitize", () => {
  it("keeps only the four observable proxy kinds", () => {
    expect([...FLOW_AB_PROXY_KINDS].sort()).toEqual(
      ["context_switch", "focus_continuous", "interruption", "time_to_first_action"].sort(),
    );
  });

  it("accepts a context switch without message fields", () => {
    expect(
      sanitizeFlowAbEvent({
        kind: "context_switch",
        at: 10,
        from: "chats",
        to: "studio",
        run_id: "r1",
      }),
    ).toEqual({
      kind: "context_switch",
      at: 10,
      from: "chats",
      to: "studio",
      run_id: "r1",
    });
  });

  it.each([...FLOW_AB_FORBIDDEN_CONTENT_KEYS])(
    "refuses conversation content key %s",
    (key) => {
      expect(() =>
        sanitizeFlowAbEvent({
          kind: "context_switch",
          at: 1,
          from: "chats",
          to: "studio",
          [key]: "secret chat text",
        }),
      ).toThrow(FlowAbProxyError);
    },
  );

  it("refuses unknown kinds", () => {
    expect(() => sanitizeFlowAbEvent({ kind: "chat_message", at: 1 })).toThrow(/kind/);
  });
});

describe("isLocalSidecarUrl", () => {
  it("allows loopback A/B proxy paths only", () => {
    expect(isLocalSidecarUrl("http://127.0.0.1:8000/flow/ab/events")).toBe(true);
    expect(isLocalSidecarUrl("http://localhost:18765/flow/ab/session")).toBe(true);
    expect(isLocalSidecarUrl("http://127.0.0.1:8000/flow/config")).toBe(false);
    expect(isLocalSidecarUrl("https://example.com/flow/ab/events")).toBe(false);
    expect(isLocalSidecarUrl("http://10.0.0.2:8000/flow/ab/events")).toBe(false);
  });
});
