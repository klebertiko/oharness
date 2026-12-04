import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLocaleStore } from "@/i18n/store";
import { PROVIDERS } from "./catalog";
import { ProvidersScreen } from "./ProvidersScreen";
import { useProviderStore } from "./providerStore";
import { useUsageStore } from "./usageStore";

vi.mock("@/lib/usageApi", () => ({ usageApi: { summary: vi.fn(), setBudget: vi.fn() } }));

const initialProviders = useProviderStore.getState();
const initialUsage = useUsageStore.getState();

afterEach(() => {
  cleanup();
  useProviderStore.setState(initialProviders, true);
  useUsageStore.setState(initialUsage, true);
  useLocaleStore.setState({ locale: "en" });
});

describe("key accounts for xAI, DeepSeek and Gemini", () => {
  it.each([
    ["xai", "xAI", "xai-abc123"],
    ["deepseek", "DeepSeek", "sk-abc123"],
    ["gemini", "Gemini", "AIzaabc123"],
  ])("lists the %s account from the shipped rows and saves its key through the same flow", async (id, vendor, key) => {
    const seeded = initialProviders.connections.find((c) => c.id === id);
    expect(seeded, `${id} is a shipped row`).toBeTruthy();
    const attachSecret = vi.fn().mockResolvedValue(undefined);
    useUsageStore.setState({ ...initialUsage, hydrated: true });
    useProviderStore.setState({ connections: initialProviders.connections, selectedId: id, loadState: "ready", attachSecret });
    render(<ProvidersScreen />);
    const list = within(screen.getByRole("complementary"));
    expect(list.getAllByRole("button").some((b) => (b.textContent ?? "").includes(vendor))).toBe(true);
    const field = screen.getByLabelText(`Paste your ${vendor} key`) as HTMLInputElement;
    expect(field.type).toBe("password");
    await userEvent.type(field, key);
    await userEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(attachSecret).toHaveBeenCalledWith(id, key);
  });

  it("the shipped key rows use the catalog's fixed endpoint and are key accounts", () => {
    for (const id of ["xai", "deepseek", "gemini"] as const) {
      const row = initialProviders.connections.find((c) => c.id === id);
      expect(row?.provider).toBe(id);
      expect(row?.endpoint).toBe(PROVIDERS[id].endpoint.default);
      expect(PROVIDERS[id].credential.kind).toBe("api-key");
    }
  });
});
