import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useThreadStore } from "@/store/threadStore";
import { usePermissionStore } from "@/store/permissionStore";
import { useHarnessSessionStore } from "@/store/harnessSessionStore";
import { useCanvasStore } from "@/store/canvasStore";
import { startDirectRun } from "@/components/agent-run/runClient";
import { chatToolsApi } from "@/lib/chatToolsApi";
import { useProviderStore } from "@/components/providers/providerStore";
import { AgentStage } from "./AgentStage";

vi.mock("@/components/agent-run/runClient", () => ({
  startDirectRun: vi.fn(() => vi.fn()),
  startRun: vi.fn(() => vi.fn()),
  sendControl: vi.fn(async () => undefined),
}));
vi.mock("@/lib/chatToolsApi", () => ({
  chatToolsApi: { getPermission: vi.fn(), setPermission: vi.fn(), getTrust: vi.fn(), setTrust: vi.fn(), getPlan: vi.fn(), approvePlan: vi.fn(), discardPlan: vi.fn() },
}));
vi.mock("@/components/agent/chatProvider", () => ({
  pickChatProvider: () => ({ id: "ollama", label: "Ollama", mode: "local", chosen: true }),
}));
vi.mock("@/components/providers/composerAction", () => ({ missingProviderAction: () => null, performInPlace: vi.fn() }));
vi.mock("@/components/agent/useChatTools", () => ({
  useChatTools: () => ({ workspace: { root: "D:\w", name: "w" }, items: [], error: null, loading: false, readSkill: vi.fn(), capabilities: null }),
}));
vi.mock("@/components/agent/HarnessBar", () => ({ HarnessBar: () => <div /> }));
vi.mock("@/components/agent/ChatProviderPicker", () => ({ ChatProviderPicker: () => <div /> }));
vi.mock("@/components/agent/WorkspacePicker", () => ({ WorkspacePicker: () => <div /> }));


const api = vi.mocked(chatToolsApi);
const input = () => screen.getByRole("textbox", { name: "Message OHarness" }) as HTMLTextAreaElement;
const sendText = (text: string) => {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.keyDown(input(), { key: "Enter", ctrlKey: true });
};

describe("AgentStage conversation context", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useThreadStore.setState({ threads: [], activeThreadId: null, messagesByThread: {} });
    usePermissionStore.setState({ byThread: {}, draft: "ask" });
    useHarnessSessionStore.setState({ hydrated: true, enabled: false, activeBundle: null });
    useCanvasStore.setState({ executionMode: "mock", isRunning: false });
    useProviderStore.setState({ loadState: "ready", hydrated: true });
    HTMLElement.prototype.scrollIntoView = vi.fn();
    api.setPermission.mockImplementation(async (thread_id, mode) => ({ thread_id, mode }));
    api.getPermission.mockResolvedValue({ thread_id: "x", mode: "ask" });
    api.getPlan.mockResolvedValue({ thread_id: "x", plan: null });
  });
  afterEach(cleanup);

  it("a second message carries the earlier turns of the same chat, without markers or the new text", async () => {
    const now = Date.now();
    useThreadStore.setState({
      threads: [{ id: "t1", title: "Oi", createdAt: now, updatedAt: now }],
      activeThreadId: "t1",
      messagesByThread: {
        t1: [
          { id: "m1", role: "user", content: "Meu projeto se chama Vela", createdAt: now },
          { id: "m2", role: "assistant", content: "Anotado: Vela.", createdAt: now },
          { id: "m3", role: "system", content: "harness changed", createdAt: now },
          { id: "m4", role: "assistant", content: "", createdAt: now },
        ],
      },
    } as never);
    render(<AgentStage />);
    sendText("Como se chama meu projeto?");
    await waitFor(() => expect(startDirectRun).toHaveBeenCalledTimes(1));
    expect(vi.mocked(startDirectRun).mock.calls[0][0].context).toEqual({
      thread_id: "t1",
      turns: [
        { role: "user", content: "Meu projeto se chama Vela" },
        { role: "assistant", content: "Anotado: Vela." },
      ],
    });
  });

  it("the first message of a new chat names its thread with no earlier turns", async () => {
    render(<AgentStage />);
    sendText("Oi");
    await waitFor(() => expect(startDirectRun).toHaveBeenCalledTimes(1));
    const threadId = useThreadStore.getState().activeThreadId;
    expect(vi.mocked(startDirectRun).mock.calls[0][0].context).toEqual({ thread_id: threadId, turns: [] });
  });
});
