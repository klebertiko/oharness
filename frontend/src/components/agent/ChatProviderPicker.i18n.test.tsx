import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatProviderOptions } from "@/components/agent/chatProvider";
import { useProviderStore, type Connection } from "@/components/providers/providerStore";
import { useLocaleStore } from "@/i18n/store";
import { useChatProviderStore } from "@/store/chatProviderStore";
import { ChatProviderPicker } from "./ChatProviderPicker";

const off: Connection = {
  id: "oa", provider: "openai", label: "OpenAI", residence: "cloud",
  endpoint: "", secret: null, health: "setup", detail: "", probes: [], facts: [],
  models: [], defaultModel: "", enabled: false, lastProbe: "",
};

const initialProvider = useProviderStore.getState();
const initialChat = useChatProviderStore.getState();

beforeEach(() => {
  useLocaleStore.getState().setLocale("pt-BR");
  useChatProviderStore.setState({ chosenId: null });
  useProviderStore.setState({ connections: [off], selectedId: "oa" });
});
afterEach(() => {
  cleanup();
  useLocaleStore.getState().setLocale("en");
  useProviderStore.setState(initialProvider, true);
  useChatProviderStore.setState(initialChat);
});

it("says in Portuguese that no connection is available", () => {
  expect(chatProviderOptions([off])[0].detail).toBe("Nenhuma conexão disponível");
  render(<ChatProviderPicker onConnect={vi.fn()} />);
  expect(screen.getByRole("button", { name: /Auto · Nenhuma conexão disponível/ })).toBeTruthy();
  expect(screen.queryByText(/No available provider/)).toBeNull();
});

it("says in Portuguese that a chosen connection is gone", () => {
  useChatProviderStore.setState({ chosenId: "sumiu" });
  render(<ChatProviderPicker onConnect={vi.fn()} />);
  expect(screen.getByRole("button", { name: /Conexão indisponível/ })).toBeTruthy();
  expect(screen.queryByText(/Unavailable provider/)).toBeNull();
});

it("keeps the English words in English", () => {
  useLocaleStore.getState().setLocale("en");
  expect(chatProviderOptions([off])[0].detail).toBe("No available provider");
});
