// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PatchToolbar } from "./PatchToolbar";

afterEach(cleanup);

function openFile({ saved = true, loading = false } = {}) {
  const actions = {
    Clone: vi.fn(), Import: vi.fn(), Export: vi.fn(), "Export CSD": vi.fn(), Delete: vi.fn()
  };
  render(<PatchToolbar
    guiLanguage="english" collapsed onCollapsedChange={vi.fn()} patchName="Lead" patchDescription=""
    patchIsTemplate={false} patchInstrumentType="melody" patches={[]} currentPatchId={saved ? "lead" : undefined}
    loading={loading} tabs={[]} activeTabId="" onSelectTab={vi.fn()} onAddTab={vi.fn()} onCloseTab={vi.fn()}
    onPatchNameChange={vi.fn()} onPatchDescriptionChange={vi.fn()} onPatchTemplateChange={vi.fn()}
    onPatchTypeChange={vi.fn()} onSelectPatch={vi.fn()} onNewPatch={vi.fn()}
    onClonePatch={actions.Clone} onImportPatch={actions.Import} onExportPatch={actions.Export}
    onExportCsd={actions["Export CSD"]} onDeletePatch={actions.Delete}
  />);
  const trigger = screen.getByText("File");
  const menu = trigger.closest("details")!;
  trigger.focus();
  fireEvent.click(trigger);
  expect(menu.open).toBe(true);
  return { trigger, menu, actions };
}

describe("Instrument Design File menu", () => {
  it.each(["Clone", "Import", "Export", "Export CSD", "Delete"])("dispatches %s once after focus loss", label => {
    const { trigger, menu, actions } = openFile();
    const button = within(menu).getByRole("button", { name: label });
    fireEvent.pointerDown(button);
    // Some browsers blur the summary without focusing the pressed button.
    trigger.blur();
    expect(menu.open).toBe(true);
    fireEvent.pointerUp(button);
    fireEvent.click(button);
    expect(menu.open).toBe(false);
    for (const [name, action] of Object.entries(actions)) {
      expect(action).toHaveBeenCalledTimes(name === label ? 1 : 0);
    }
  });

  it("keeps keyboard focus inside until Escape restores focus to File", () => {
    const { menu, trigger } = openFile();
    const button = within(menu).getByRole("button", { name: "Import" });
    button.focus();
    expect(menu.open).toBe(true);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("dismisses on outside pointer presses and when tabbing away", () => {
    const { menu, trigger } = openFile();
    fireEvent.pointerDown(document.body);
    expect(menu.open).toBe(false);
    fireEvent.click(trigger);
    screen.getByRole("button", { name: "New instrument" }).focus();
    expect(menu.open).toBe(false);
  });

  it("disables only Delete for an unsaved instrument", () => {
    const { menu } = openFile({ saved: false });
    expect(within(menu).getAllByRole("button").filter(b => b.hasAttribute("disabled"))
      .map(b => b.textContent)).toEqual(["Delete"]);
  });

  it("disables all five actions while loading", () => {
    const { menu } = openFile({ loading: true });
    expect(menu.querySelectorAll("button:disabled")).toHaveLength(5);
  });
});
