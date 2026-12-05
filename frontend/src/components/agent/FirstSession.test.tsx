import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useProviderStore, type Connection } from "@/components/providers/providerStore";
import { useShellStore } from "@/components/shell/shellStore";
import { tr, useLocaleStore } from "@/i18n/store";
import { useChatProviderStore } from "@/store/chatProviderStore";
import { nextStep } from "@/components/providers/nextStep";
import { connectionStateWord, FirstSession } from "./FirstSession";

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

/** The filled buttons on screen: a state has one main action, and these are the filled ones. */
const filled = () => screen.getAllByRole("button").filter((b) => b.className.includes("bg-signal-fill"));
const label = (el: HTMLElement) => (el.textContent ?? "").trim();
/** Secondary actions keep a visible border and ink in both themes, not a grey fill. */
const readable = (el: HTMLElement) => el.className.includes("border-ink-mute") && el.className.includes("text-ink") && !/(^|\s)bg-sub-200/.test(el.className);

describe("FirstSession", () => {
  it("says explicitly that it is ready, then shows the starting ideas", () => {
    const onSuggest = vi.fn();
    render(<FirstSession readyLabel="Local test" direct onSuggest={onSuggest} />);
    expect(screen.getByRole("heading", { name: "What are we working on?" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Ready · Local test");
    fireEvent.click(screen.getByRole("button", { name: "Work through a task" }));
    expect(onSuggest).toHaveBeenCalledWith("Break this work into clear steps and take the first one.");
    expect(screen.queryByText(/Direct/)).toBeNull();
    expect(screen.queryByText("This harness")).toBeNull();
  });

  it("names the harness after the ready word only when one is active", () => {
    render(<FirstSession readyLabel="Local test" harnessName="Agile" direct={false} onSuggest={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toBe("Ready · Local test · Agile");
    cleanup();
    render(<FirstSession readyLabel="Local test" direct={false} onSuggest={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toBe("Ready · Local test");
    expect(screen.queryByText("This harness")).toBeNull();
  });

  it("does not show the ideas before it is ready", () => {
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready" });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.queryByRole("list", { name: "Starting prompts" })).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("when Ollama is the nearest step, only its button is filled and the question is demoted", () => {
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready" });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Let's get Nilo ready" })).toBeTruthy();
    expect(screen.getByText(/Turn on Ollama on this machine to start/)).toBeTruthy();
    expect(screen.getByText("Ollama on this machine")).toBeTruthy();
    expect(screen.getByText("Off")).toBeTruthy();
    expect(filled().map(label)).toEqual(["Turn on"]);
    // The path question is a quiet follow-up, not the same weight as the card.
    expect(screen.getByText("Prefer another way in?")).toBeTruthy();
    expect(screen.queryByText("Do you want to sign in with a subscription or paste a key?")).toBeNull();
    const sub = screen.getByRole("button", { name: "Sign in with a subscription" });
    const key = screen.getByRole("button", { name: "Paste a key" });
    expect(readable(sub) && readable(key)).toBe(true);
    expect(readable(screen.getByRole("button", { name: "Open connections" }))).toBe(false);
    expect(screen.getByRole("button", { name: "Open connections" }).className).not.toContain("bg-signal-fill");
  });

  it("with an empty catalogue, asks one short question and fills exactly one button", () => {
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready", listedIds: [] });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    const lead = screen.getByText(/There is no connection yet/);
    expect(lead.textContent).toContain("Connections list");
    expect(lead.textContent).not.toMatch(/Open the list/);
    expect(screen.queryByText(/You already have connections/)).toBeNull();
    const question = screen.getByText("Do you want to sign in with a subscription or paste a key?");
    expect(question.textContent).not.toMatch(/Claude|Codex|Cursor|API/);
    expect(screen.queryByText("Ollama on this machine")).toBeNull();
    expect(screen.queryByRole("button", { name: /Turn on/i })).toBeNull();
    expect(filled().map(label)).toEqual(["Sign in with a subscription"]);
    expect(readable(screen.getByRole("button", { name: "Paste a key" }))).toBe(true);
  });

  it("keeps a closer connection on the single filled card and calls toggleEnabled", () => {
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
      listedIds: null,
      toggleEnabled,
      startLogin,
    });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in with a subscription" }));
    expect(screen.getByText("OpenAI")).toBeTruthy();
    expect(screen.getByText("Anthropic")).toBeTruthy();
    expect(screen.getByText("Sign-in needed")).toBeTruthy();
    expect(filled().map(label)).toEqual(["Turn on"]);
    // The farther connection's action is secondary and readable.
    expect(readable(screen.getByRole("button", { name: /Sign in/i }))).toBe(true);
    fireEvent.click(filled()[0]);
    expect(toggleEnabled).toHaveBeenCalledWith("openai");
    expect(startLogin).not.toHaveBeenCalled();
  });

  it("calls startLogin from the filled action when sign-in is the nearest step", () => {
    const toggleEnabled = vi.fn(async () => undefined);
    const startLogin = vi.fn(async () => undefined);
    useProviderStore.setState({
      connections: [openrouterNeedsKey, claudeLogin],
      hydrated: true,
      loadState: "ready",
      listedIds: null,
      toggleEnabled,
      startLogin,
    });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in with a subscription" }));
    expect(screen.getByText("Sign-in needed")).toBeTruthy();
    expect(filled()).toHaveLength(1);
    fireEvent.click(filled()[0]);
    expect(startLogin).toHaveBeenCalledWith("anthropic-login");
    expect(toggleEnabled).not.toHaveBeenCalled();
  });

  it("offers each missing connection with only the first one filled", () => {
    useProviderStore.setState({ connections: [], hydrated: true, loadState: "ready", listedIds: [] });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in with a subscription" }));
    const setUps = screen.getAllByRole("button", { name: "Set up" });
    expect(setUps).toHaveLength(3);
    expect(filled()).toEqual([setUps[0]]);
    expect(setUps.slice(1).every(readable)).toBe(true);
  });

  it("copies the in-place command from the filled action", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    useProviderStore.setState({ connections: [ollamaServe], hydrated: true, loadState: "ready", listedIds: null });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Copy/i }));
    expect(writeText).toHaveBeenCalledWith("ollama serve");
  });

  it("renders the setup path in pt-BR, short and without brand names in the question", () => {
    useLocaleStore.getState().setLocale("pt-BR");
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready", listedIds: [] });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Vamos deixar o Nilo pronto" })).toBeTruthy();
    expect(screen.getByText("Quer entrar com uma assinatura ou colar uma chave?")).toBeTruthy();
    expect(screen.getByText(/Na lista de Conexões/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Entrar com uma assinatura" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Colar uma chave" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Abrir conexões" })).toBeTruthy();
    expect(filled().map(label)).toEqual(["Entrar com uma assinatura"]);
  });

  it("renders the Ollama step and the ready line in pt-BR", () => {
    useLocaleStore.getState().setLocale("pt-BR");
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready", listedIds: null });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByText("Desligada")).toBeTruthy();
    expect(screen.getByText("Prefere outra forma de entrar?")).toBeTruthy();
    expect(screen.getByText(/Ligue o Ollama nesta máquina/)).toBeTruthy();
    expect(filled()).toHaveLength(1);
    cleanup();
    render(<FirstSession readyLabel="Ollama nesta máquina" direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toBe("Pronto · Ollama nesta máquina");
  });

  it("shows a loading word and not the setup alarm while connections are loading", () => {
    useProviderStore.setState({ connections: [ready], hydrated: false, loadState: "loading" });
    render(<FirstSession readyLabel="Local test" direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Loading connections…" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Loading connections…" }).closest("[aria-busy=true]")).toBeTruthy();
    const mark = screen.getByRole("heading", { name: "Loading connections…" }).querySelector("[aria-hidden]");
    expect(mark?.className).toContain("animate-spin");
    expect(mark?.className).toContain("motion-reduce:animate-none");
    expect(screen.queryByRole("heading", { name: "Let's get Nilo ready" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "What are we working on?" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open connections" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Turn on/i })).toBeNull();
    expect(screen.queryAllByRole("button").filter((b) => b.className.includes("bg-signal-fill"))).toHaveLength(0);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("shows the offline state with one filled action and no Turn on that would roll back", () => {
    const hydrate = vi.fn(async () => undefined);
    useProviderStore.setState({ connections: [off], hydrated: false, loadState: "offline", hydrate });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "The local service is offline" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Turn on/i })).toBeNull();
    expect(filled().map(label)).toEqual(["Try again"]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(hydrate).toHaveBeenCalled();
  });

  it("opens the connections list from an empty catalogue", () => {
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open connections" }));
    expect(useShellStore.getState().section).toBe("providers");
  });

  it("shows only key offers after that path is chosen", () => {
    useProviderStore.setState({ connections: [claudeOff, openrouterNeedsKey], hydrated: true, loadState: "ready", listedIds: null });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Paste a key" }));
    expect(screen.getByText("OpenRouter")).toBeTruthy();
    expect(screen.getByText("Key needed")).toBeTruthy();
    expect(screen.queryByText("Anthropic")).toBeNull();
    expect(filled()).toHaveLength(1);
  });
});

const claudeMissing: Connection = {
  ...claudeOff,
  id: "anthropic-missing",
  enabled: true,
  health: "setup",
  detail: "Anthropic CLI not found on PATH.",
  cliState: "not-installed",
};
const ollamaNoModel: Connection = { ...ready, id: "ollama-nomodel", defaultModel: "" };

describe("connection state words", () => {
  const word = (c: Connection) => connectionStateWord(c, nextStep(c), (key) => tr(key));

  it("says each state in pt-BR, one distinct word per state", () => {
    useLocaleStore.getState().setLocale("pt-BR");
    expect(word(claudeLogin)).toBe("Falta login");
    expect(word(openrouterNeedsKey)).toBe("Falta chave");
    expect(word(claudeMissing)).toBe("Falta instalar");
    expect(word(ollamaNoModel)).toBe("Falta modelo");
    expect(word(off)).toBe("Desligada");
    expect(word(ready)).toBe("Pronta");
  });

  it("says the same states in English", () => {
    expect(word(claudeLogin)).toBe("Sign-in needed");
    expect(word(openrouterNeedsKey)).toBe("Key needed");
    expect(word(claudeMissing)).toBe("Install needed");
    expect(word(ollamaNoModel)).toBe("Model needed");
    expect(word(off)).toBe("Off");
    expect(word(ready)).toBe("Ready");
  });

  it("shows the sign-in word on the listed connection in pt-BR", () => {
    useLocaleStore.getState().setLocale("pt-BR");
    useProviderStore.setState({ connections: [off, claudeLogin, openrouterNeedsKey], hydrated: true, loadState: "ready", listedIds: null });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Entrar com uma assinatura" }));
    expect(screen.getByText("Falta login")).toBeTruthy();
    expect(screen.queryByText("Sign-in needed")).toBeNull();
  });
});

describe("focus in the setup flow", () => {
  beforeEach(() => {
    useProviderStore.setState({ connections: [], hydrated: true, loadState: "ready", listedIds: [] });
  });

  it("moves focus to the way back when a way in is chosen, and back to the choice on return", () => {
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in with a subscription" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose another way" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose another way" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Sign in with a subscription" }));
    fireEvent.click(screen.getByRole("button", { name: "Paste a key" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose another way" }));
  });

  it("does not steal focus on the first render", () => {
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(document.activeElement).toBe(document.body);
  });
});

describe("what removing or turning off the chosen connection did", () => {
  afterEach(() => useChatProviderStore.setState({ chosenId: null }));

  it("says a turned-off choice cannot answer, naming it", () => {
    useChatProviderStore.setState({ chosenId: "local" });
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready", listedIds: null });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toBe("Local test is off, so Nilo cannot answer through it. Turn it on again or pick another connection.");
  });

  it("says a removed choice no longer exists, in pt-BR", () => {
    useLocaleStore.getState().setLocale("pt-BR");
    useChatProviderStore.setState({ chosenId: "sumiu" });
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready", listedIds: null });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("status").textContent).toBe("A conexão que você tinha escolhido não existe mais. Escolha outra na lista de Conexões.");
  });

  it("says nothing without a choice, and nothing while the choice is merely not ready yet", () => {
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready", listedIds: null });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    useChatProviderStore.setState({ chosenId: "ollama-serve" });
    useProviderStore.setState({ connections: [ollamaServe], hydrated: true, loadState: "ready", listedIds: null });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("the open-connections path is quiet text", () => {
  it("is muted text, not a second filled or bordered action, in setup and offline", () => {
    useProviderStore.setState({ connections: [], hydrated: true, loadState: "ready", listedIds: [] });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    const open = screen.getByRole("button", { name: "Open connections" });
    expect(open.className).toContain("text-signal-text");
    expect(open.className).toContain("text-body");
    expect(open.className).not.toContain("bg-signal-fill");
    expect(open.className).not.toMatch(/(^|\s)border-ink-mute/);
    expect(open.className).not.toMatch(/(^|\s)text-ink-mute(\s|$)/);
    expect(filled().map(label)).toEqual(["Sign in with a subscription"]);
    cleanup();
    useProviderStore.setState({ connections: [], hydrated: false, loadState: "offline" });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    const again = screen.getByRole("button", { name: "Open connections" });
    expect(again.className).toContain("text-signal-text");
    expect(again.className).not.toContain("bg-signal-fill");
    expect(again.className).not.toMatch(/(^|\s)text-ink-mute(\s|$)/);
    expect(filled().map(label)).toEqual(["Try again"]);
  });
});

describe("the lead under the title is dark enough to read", () => {
  it("uses secondary ink, not the quieter mute, in setup, offline and ready", () => {
    const leadClass = (heading: string) => {
      const p = screen.getByRole("heading", { name: heading }).parentElement?.querySelector("p");
      expect(p?.className).toContain("text-ink-dim");
      expect(p?.className).not.toContain("text-ink-mute");
    };
    useProviderStore.setState({ connections: [], hydrated: true, loadState: "ready", listedIds: [] });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    leadClass("Let's get Nilo ready");
    cleanup();
    useProviderStore.setState({ connections: [], hydrated: false, loadState: "offline" });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    leadClass("The local service is offline");
    cleanup();
    useProviderStore.setState({ connections: [], hydrated: true, loadState: "ready", listedIds: [] });
    render(<FirstSession readyLabel="Ollama on this machine" direct onSuggest={vi.fn()} />);
    leadClass("What are we working on?");
  });
});
