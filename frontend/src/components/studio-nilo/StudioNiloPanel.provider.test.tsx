import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReactFlowProvider } from "@xyflow/react";

vi.mock("@/lib/studioNilo/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/studioNilo/api")>();
  return { ...actual, planGraphEdit: vi.fn() };
});

import { planGraphEdit } from "@/lib/studioNilo/api";
import { useProviderStore, type Connection } from "@/components/providers/providerStore";
import { useShellStore } from "@/components/shell/shellStore";
import { useCanvasStore } from "@/store/canvasStore";
import { useChatProviderStore } from "@/store/chatProviderStore";
import { useChatSetupRequestStore } from "@/store/chatSetupStore";
import { useStudioNiloStore } from "@/store/studioNiloStore";
import { useLocaleStore } from "@/i18n/store";
import { StudioNiloPanel } from "./StudioNiloPanel";

const mockPlan = vi.mocked(planGraphEdit);
const ok = (over = {}) => ({ summary: "Done.", ops: [], source: "model" as const, tokens: 5, ...over });
const conn = (over: Partial<Connection>): Connection =>
  ({
    id: "c1", provider: "anthropic", label: "Claude", residence: "cloud", endpoint: "", secret: null, health: "live",
    detail: "", probes: [], facts: [], models: [], defaultModel: "", route: [], routeSort: "price", allowed: [], enabled: true, lastProbe: "", ...over,
  }) as Connection;

const initial = { providers: useProviderStore.getState(), chat: useChatProviderStore.getState(), setup: useChatSetupRequestStore.getState() };
const renderPanel = () => render(<ReactFlowProvider><StudioNiloPanel /></ReactFlowProvider>);
const composer = () => screen.getByRole("textbox", { name: "Ask Nilo" }) as HTMLTextAreaElement;

beforeEach(() => {
  mockPlan.mockReset();
  useCanvasStore.setState({ isRunning: false, _history: [], _historyIndex: -1 });
  useCanvasStore.getState().loadGraph([], []);
  useStudioNiloStore.getState().reset();
  useChatProviderStore.setState({ chosenId: null });
  useChatSetupRequestStore.setState({ token: 0, id: null });
});
afterEach(() => {
  cleanup();
  useProviderStore.setState(initial.providers);
  useChatProviderStore.setState(initial.chat);
  useChatSetupRequestStore.setState(initial.setup);
});

describe("StudioNiloPanel with a ready provider", () => {
  beforeEach(() => useProviderStore.setState({ connections: [conn({ id: "claude-1", label: "Claude" })] }));

  it("shows the provider line with its label and status word", () => {
    renderPanel();
    expect(screen.getByRole("button", { name: /Answers with Claude · Verified/ })).toBeTruthy();
  });

  it("sends live with the chosen connection id", async () => {
    mockPlan.mockResolvedValue(ok());
    const user = userEvent.setup();
    renderPanel();
    await user.type(composer(), "add a reviewer{Enter}");
    await waitFor(() => expect(mockPlan).toHaveBeenCalledTimes(1));
    expect(mockPlan.mock.calls[0][0]).toMatchObject({ message: "add a reviewer", mode: "live", connection_id: "claude-1" });
  });

  it("uses local mode for an on-device connection", async () => {
    useProviderStore.setState({ connections: [conn({ id: "ol", provider: "ollama", residence: "local", label: "Ollama", endpoint: "http://127.0.0.1:11434/v1", defaultModel: "llama3" })] });
    mockPlan.mockResolvedValue(ok());
    const user = userEvent.setup();
    renderPanel();
    await user.type(composer(), "hi{Enter}");
    await waitFor(() => expect(mockPlan).toHaveBeenCalled());
    expect(mockPlan.mock.calls[0][0]).toMatchObject({ mode: "local", connection_id: "ol" });
  });

  it("a starter prompt goes to the live provider", async () => {
    mockPlan.mockResolvedValue(ok());
    renderPanel();
    await userEvent.setup().click(screen.getByRole("button", { name: "Add a skill with a clear outcome and a human approval gate" }));
    await waitFor(() => expect(mockPlan).toHaveBeenCalled());
    expect(mockPlan.mock.calls[0][0]).toMatchObject({ mode: "live", connection_id: "claude-1" });
  });

  it("Try again resends through the current provider", async () => {
    mockPlan.mockRejectedValueOnce(new Error("down"));
    const user = userEvent.setup();
    renderPanel();
    await user.type(composer(), "retry me{Enter}");
    await screen.findByRole("button", { name: "Try again" });
    mockPlan.mockResolvedValueOnce(ok({ summary: "Back." }));
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Back.");
    expect(mockPlan.mock.calls[1][0]).toMatchObject({ message: "retry me", mode: "live", connection_id: "claude-1" });
  });

  it("does not offer the offline draft while a provider is ready", () => {
    renderPanel();
    expect(screen.queryByRole("button", { name: "Use offline draft" })).toBeNull();
  });
});

describe("StudioNiloPanel with no provider", () => {
  // OpenRouter takes an API key, so it is not ready; the notice offers to connect, never one named provider.
  beforeEach(() => useProviderStore.setState({ connections: [conn({ id: "off", provider: "openrouter", label: "OpenRouter", enabled: false, health: "setup" })] }));

  it("shows a notice at the top with Connect and the offline switch, and keeps Send disabled", async () => {
    useChatProviderStore.setState({ chosenId: "off" });
    const user = userEvent.setup();
    renderPanel();
    expect(screen.getByText("No connection")).toBeTruthy();
    // Connect is the panel's one primary until a path exists; Send is plainly off, not a faded primary.
    expect(screen.getByRole("button", { name: "Connect" }).className).toMatch(/bg-signal-fill/);
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(send.className).not.toMatch(/(^|\s)bg-signal-fill/);
    expect(screen.getByText("Connect a provider or use without one to send.")).toBeTruthy();
    await user.type(composer(), "add a reviewer{Enter}");
    expect(mockPlan).not.toHaveBeenCalled();
    expect(send.disabled).toBe(true);
  });

  it("never names a provider in the composer, whatever is configured", () => {
    renderPanel();
    expect(screen.queryByRole("button", { name: /OpenRouter|Anthropic|Claude/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Connect/ })).toHaveLength(1);
  });

  it("Connect opens Providers so the person chooses which one", async () => {
    useShellStore.setState({ section: "studio" });
    renderPanel();
    await userEvent.setup().click(screen.getByRole("button", { name: "Connect" }));
    expect(useShellStore.getState().section).toBe("providers");
  });

  it("says the notice, the hint and the Providers link from the catalogue, in pt-BR too (#395)", () => {
    useLocaleStore.setState({ locale: "pt-BR" });
    try {
      useProviderStore.setState({ connections: [] });
      useStudioNiloStore.setState({
        turns: [{ id: "t1", role: "assistant", text: "", error: { text: "Sem verba.", link: "providers" } }],
      });
      renderPanel();
      expect(screen.getByRole("button", { name: "Conectar" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Abrir Conexões" })).toBeTruthy();
      expect(screen.getByText("Nenhuma conexão")).toBeTruthy();
      expect(screen.getByText("Conecte um provedor ou use sem conexão para enviar.")).toBeTruthy();
      expect(screen.queryByText("Open Providers")).toBeNull();
      expect(screen.queryByText(/Ligar|Anthropic/)).toBeNull();
    } finally {
      useLocaleStore.setState({ locale: "en" });
    }
  });

  it("Use offline draft confirms sending: Send stays disabled until there is text, then answers in mock mode and tags the answer", async () => {
    mockPlan.mockResolvedValue(ok({ summary: "Offline draft (rule-based, no model): added Writer.", source: "offline" }));
    const user = userEvent.setup();
    renderPanel();
    const toggle = screen.getByRole("button", { name: "Use offline draft" });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Connect" }).className).not.toMatch(/(^|\s)bg-signal-fill/);
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(composer(), "write something");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mockPlan).toHaveBeenCalledTimes(1));
    expect(mockPlan.mock.calls[0][0]).toMatchObject({ message: "write something", mode: "mock", connection_id: null });
    expect(await screen.findByText("Offline draft")).toBeTruthy();
  });

  it("with the offline draft on, a starter prompt is sent; turning it off disables Send again", async () => {
    mockPlan.mockResolvedValue(ok({ summary: "Offline draft (rule-based, no model): added Writer.", source: "offline" }));
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Use offline draft" }));
    await user.click(screen.getByRole("button", { name: "Add an agent and help me define how it should behave" }));
    await waitFor(() => expect(mockPlan).toHaveBeenCalledTimes(1));
    expect(mockPlan.mock.calls[0][0]).toMatchObject({ mode: "mock", connection_id: null });
    await user.click(screen.getByRole("button", { name: "Use offline draft" }));
    await user.type(composer(), "more");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("a starter prompt fills the composer instead of sending", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Add an agent and help me define how it should behave" }));
    expect(composer().value).toBe("Add an agent and help me define how it should behave");
    expect(mockPlan).not.toHaveBeenCalled();
  });
});
