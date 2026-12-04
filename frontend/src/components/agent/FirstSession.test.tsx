import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useProviderStore, type Connection } from "@/components/providers/providerStore";
import { useShellStore } from "@/components/shell/shellStore";
import { useLocaleStore } from "@/i18n/store";
import { FirstSession } from "./FirstSession";

const ready: Connection = {
  id: "local", provider: "ollama", label: "Local test", residence: "local",
  endpoint: "http://localhost:11434", secret: null, health: "live", detail: "",
  probes: [], facts: [], models: [], defaultModel: "test-model", enabled: true, lastProbe: "",
};
const off: Connection = { ...ready, enabled: false, health: "setup" };
const claudeOff: Connection = {
  id: "anthropic", provider: "anthropic", label: "Anthropic", residence: "cloud",
  endpoint: "https://api.anthropic.com", secret: null, health: "setup", detail: "",
  probes: [], facts: [], models: [], defaultModel: "", enabled: false, lastProbe: "",
};
const openrouterNeedsKey: Connection = {
  id: "openrouter", provider: "openrouter", label: "OpenRouter", residence: "cloud",
  endpoint: "https://openrouter.ai/api/v1", secret: null, health: "setup", detail: "",
  probes: [], facts: [], models: [], defaultModel: "", enabled: false, lastProbe: "",
};
const claudeLogin: Connection = {
  ...claudeOff,
  id: "anthropic-login",
  enabled: true,
  health: "setup",
  detail: "Anthropic CLI is installed but not logged in.",
  cliState: "not-logged-in",
};
const ollamaServe: Connection = {
  ...ready,
  id: "ollama-serve",
  enabled: true,
  health: "fault",
  detail: "Could not reach 127.0.0.1.",
};

beforeEach(() => {
  useProviderStore.setState({ connections: [], hydrated: true, loadState: "ready", listedIds: null, loginWatch: null });
  useShellStore.setState({ section: "chats" });
  useLocaleStore.getState().setLocale("en");
});
afterEach(() => {
  useLocaleStore.getState().setLocale("en");
  cleanup();
});

describe("FirstSession", () => {
  it("shows starting ideas when a connection is ready", () => {
    const onSuggest = vi.fn();
    render(<FirstSession readyLabel="Local test" direct onSuggest={onSuggest} />);
    expect(screen.getByRole("heading", { name: "What are we working on?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Work through a task" }));
    expect(onSuggest).toHaveBeenCalledWith("Break this work into clear steps and take the first one.");
    expect(screen.getByText(/Direct/)).toBeTruthy();
    expect(screen.queryByText("This harness")).toBeNull();
  });

  it("does not invent a harness name when the package has none", () => {
    render(<FirstSession readyLabel="Local test" direct={false} onSuggest={vi.fn()} />);
    expect(screen.queryByText("This harness")).toBeNull();
    expect(screen.getByText("Local test")).toBeTruthy();
  });

  it("asks for a subscription or an API key when nothing can answer", () => {
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready" });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Let's get Nilo ready" })).toBeTruthy();
    expect(screen.getByText(/You already have connections/)).toBeTruthy();
    expect(screen.getByText(/Claude Code, Codex, or Cursor/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "I already have a subscription" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "I'll paste an API key" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open connections" })).toBeTruthy();
    expect(screen.getByText("Ollama on this machine")).toBeTruthy();
    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Turn on/i })).toBeTruthy();
  });

  it("keeps the empty catalogue distinct from a disabled connection", () => {
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready", listedIds: [] });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByText(/There is no connection yet/)).toBeTruthy();
    expect(screen.queryByText(/You already have connections/)).toBeNull();
    expect(screen.queryByText("Ollama on this machine")).toBeNull();
    expect(screen.queryByRole("button", { name: /Turn on/i })).toBeNull();
  });

  it("puts the closer connection on the primary card and calls toggleEnabled", async () => {
    const toggleEnabled = vi.fn(async () => undefined);
    const startLogin = vi.fn(async () => undefined);
    const openaiOff: Connection = {
      ...claudeOff, id: "openai", provider: "openai", label: "OpenAI",
      endpoint: "https://api.openai.com/v1",
    };
    useProviderStore.setState({
      connections: [claudeLogin, openaiOff],
      hydrated: true,
      loadState: "ready",
      toggleEnabled,
      startLogin,
    });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "I already have a subscription" }));
    expect(screen.getByText("OpenAI")).toBeTruthy();
    expect(screen.getByText("Off")).toBeTruthy();
    expect(screen.getByText("Anthropic")).toBeTruthy();
    expect(screen.getByText("Sign-in needed")).toBeTruthy();
    const action = screen.getAllByRole("button", { name: /Turn on/i })[0];
    fireEvent.click(action);
    expect(toggleEnabled).toHaveBeenCalledWith("openai");
    expect(startLogin).not.toHaveBeenCalled();
  });

  it("calls startLogin from the primary action when sign-in is the next step", () => {
    const toggleEnabled = vi.fn(async () => undefined);
    const startLogin = vi.fn(async () => undefined);
    useProviderStore.setState({
      connections: [openrouterNeedsKey, claudeLogin],
      hydrated: true,
      loadState: "ready",
      toggleEnabled,
      startLogin,
    });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "I already have a subscription" }));
    expect(screen.getByText("Sign-in needed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Sign in/i }));
    expect(startLogin).toHaveBeenCalledWith("anthropic-login");
    expect(toggleEnabled).not.toHaveBeenCalled();
  });

  it("copies the in-place command from the primary action", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    useProviderStore.setState({ connections: [ollamaServe], hydrated: true, loadState: "ready" });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Copy/i }));
    expect(writeText).toHaveBeenCalledWith("ollama serve");
  });

  it("renders the setup path in pt-BR", () => {
    useLocaleStore.getState().setLocale("pt-BR");
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready" });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Vamos deixar o Nilo pronto" })).toBeTruthy();
    expect(screen.getByText(/Você já usa Claude Code/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Já uso uma assinatura" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Vou colar uma chave de API" })).toBeTruthy();
    expect(screen.getByText("Desligada")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Abrir conexões" })).toBeTruthy();
  });

  it("shows a loading word and not the setup alarm while connections are loading", () => {
    useProviderStore.setState({ connections: [ready], hydrated: false, loadState: "loading" });
    render(<FirstSession readyLabel="Local test" direct onSuggest={vi.fn()} />);
    expect(screen.getByText("Loading connections…")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Let's get Nilo ready" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "What are we working on?" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Turn on/i })).toBeNull();
  });

  it("shows the offline state without a Turn on action that would roll back", () => {
    const hydrate = vi.fn(async () => undefined);
    useProviderStore.setState({ connections: [off], hydrated: false, loadState: "offline", hydrate });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "The local service is offline" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Turn on/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(hydrate).toHaveBeenCalled();
  });

  it("opens the connections list from an empty catalogue", () => {
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open connections" }));
    expect(useShellStore.getState().section).toBe("providers");
  });

  it("shows only API key offers after that path is chosen", () => {
    useProviderStore.setState({ connections: [claudeOff, openrouterNeedsKey], hydrated: true, loadState: "ready" });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "I'll paste an API key" }));
    expect(screen.getByText("OpenRouter")).toBeTruthy();
    expect(screen.getByText("Key needed")).toBeTruthy();
    expect(screen.queryByText("Anthropic")).toBeNull();
  });
});
