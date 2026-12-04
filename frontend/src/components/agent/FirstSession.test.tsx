import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useProviderStore, type Connection } from "@/components/providers/providerStore";
import { useShellStore } from "@/components/shell/shellStore";
import { FirstSession } from "./FirstSession";

const ready: Connection = {
  id: "local", provider: "ollama", label: "Local test", residence: "local",
  endpoint: "http://localhost:11434", secret: null, health: "live", detail: "",
  probes: [], facts: [], models: [], defaultModel: "test-model", enabled: true, lastProbe: "",
};
const off: Connection = { ...ready, enabled: false, health: "setup" };

beforeEach(() => {
  useProviderStore.setState({ connections: [], hydrated: true, loadState: "ready", loginWatch: null });
  useShellStore.setState({ section: "chats" });
});
afterEach(cleanup);

describe("FirstSession", () => {
  it("shows starting ideas when a connection is ready", () => {
    const onSuggest = vi.fn();
    render(<FirstSession readyLabel="Local test" direct onSuggest={onSuggest} />);
    expect(screen.getByRole("heading", { name: "What are we working on?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Work through a task" }));
    expect(onSuggest).toHaveBeenCalledWith("Break this work into clear steps and take the first one.");
    expect(screen.getByText(/Direct/)).toBeTruthy();
  });

  it("shows the setup path when nothing can answer", () => {
    useProviderStore.setState({ connections: [off], hydrated: true, loadState: "ready" });
    render(<FirstSession direct onSuggest={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Let's get Nilo ready" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open connections" })).toBeTruthy();
    const action = screen.getByRole("button", { name: /Turn on/i });
    expect(action).toBeTruthy();
  });

  it("opens the connections list from an empty catalogue", () => {
    render(<FirstSession direct onSuggest={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Open connections" }));
    expect(useShellStore.getState().section).toBe("providers");
  });
});
