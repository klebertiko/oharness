import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ValidateDock } from "./ValidateDock";
import { Toolbar } from "@/components/toolbar/Toolbar";
import { formatRelativeTime, relativeKind } from "@/lib/time";
import { useLocaleStore } from "@/i18n/store";
import { useCanvasStore } from "@/store/canvasStore";

afterEach(() => {
  cleanup();
  act(() => useLocaleStore.getState().setLocale("en"));
});

describe("studio in pt-BR", () => {
  it("translates the bundle dock and the run controls once there is a flow", () => {
    act(() => useLocaleStore.getState().setLocale("pt-BR"));
    act(() => useCanvasStore.getState().loadGraph([{ id: "a", type: "agent", position: { x: 0, y: 0 }, data: { label: "a" } } as never], []));
    render(<><ValidateDock /><Toolbar onRun={() => {}} onStop={() => {}} /></>);
    expect(screen.getByRole("button", { name: "Validar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Importar arquivo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Desfazer" })).toBeTruthy();
    act(() => useCanvasStore.getState().loadGraph([], []));
  });

  it("on an empty canvas says why Run is off and hides undo and redo", () => {
    act(() => useLocaleStore.getState().setLocale("pt-BR"));
    act(() => useCanvasStore.getState().loadGraph([], []));
    render(<Toolbar onRun={() => {}} onStop={() => {}} />);
    expect((screen.getByRole("button", { name: "Executar" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Adicione um bloco para executar")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Desfazer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Refazer" })).toBeNull();
  });

  it("formats relative time per language", () => {
    const iso = new Date(Date.now() - 5 * 60_000).toISOString();
    expect(formatRelativeTime(iso)).toBe("5m");
    act(() => useLocaleStore.getState().setLocale("pt-BR"));
    expect(formatRelativeTime(iso)).toBe("5 min");
  });

  it("phrases months, years and clock skew without parsing the label", () => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    act(() => useLocaleStore.getState().setLocale("pt-BR"));
    expect(formatRelativeTime(ago(95))).toBe("3 meses");
    expect(formatRelativeTime(ago(30))).toBe("1 mês");
    expect(formatRelativeTime(ago(800))).toBe("2 anos");
    expect(relativeKind(new Date(Date.now() + 5 * 60_000).toISOString())).toBe("future");
    expect(relativeKind(new Date(Date.now() - 5_000).toISOString())).toBe("now");
    expect(relativeKind("nope")).toBe("unknown");
  });
});
