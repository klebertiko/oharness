import { afterEach, beforeEach, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ReactFlowProvider } from "@xyflow/react";
import { AppShell } from "@/components/shell/AppShell";
import { useShellStore } from "@/components/shell/shellStore";
import { StudioNiloPanel } from "@/components/studio-nilo/StudioNiloPanel";

/** Buttons that close or hide the dock or the Nilo panel (not Close split). */
const CLOSE = /hide dock|ocultar dock|close nilo|hide panel|ocultar painel/i;

function closeButtons(root: HTMLElement) {
  return within(root).getAllByRole("button").filter((el) => CLOSE.test((el.getAttribute("aria-label") ?? el.textContent ?? "").trim()));
}

const renderDock = () =>
  render(
    <ReactFlowProvider>
      <AppShell
        commands={[]}
        harnessName="h"
        onHarnessNameChange={() => {}}
        mode="Studio"
        running={false}
        nodeCount={1}
        edgeCount={0}
        selectedId="n1"
        backendOk
        toolbar={null}
        left={null}
        right={<StudioNiloPanel />}
        stage={<div>stage</div>}
      />
    </ReactFlowProvider>,
  );

beforeEach(() => {
  useShellStore.setState({ dockOpen: true, dockSuppressed: false, dockWidth: 320, sidebar: "open", sidebarWidth: 336, hydrated: true });
});
afterEach(cleanup);

it("the open panel has exactly one close button, on the dock chrome", () => {
  renderDock();
  const dock = document.getElementById("oh-dock");
  expect(dock).toBeTruthy();
  const closes = closeButtons(dock!);
  expect(closes).toHaveLength(1);
  expect(closes[0].getAttribute("aria-label")).toBe("Hide dock");
  expect(screen.queryByRole("button", { name: "Close Nilo" })).toBeNull();
});
