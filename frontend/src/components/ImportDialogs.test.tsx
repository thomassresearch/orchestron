// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { useImportDialogs } from "../hooks/useImportDialogs";
import { IMPORT_DIALOG_COPY } from "../lib/appUiCopy";
import { validateImportConflictItems } from "../lib/importDialogs";
import { useAppStore } from "../store/useAppStore";
import { ImportDialogs } from "./ImportDialogs";
import { isProjectArchivePreview, ProjectArchiveImportDialog, type ProjectArchiveImport } from "./sequencer/ProjectArchiveImportDialog";

const state = useAppStore.getState;
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const toggle = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const submit = () => button("Import");
const patch = { id: "p", kind: "patch" as const, originalName: "Keys", overwrite: true, targetName: "Copy", skip: false };
let actions: ReturnType<typeof useImportDialogs>;

function Dialogs() {
  actions = useImportDialogs();
  const items = actions.importConflictDialog?.items;
  const text = IMPORT_DIALOG_COPY.english;
  return <ImportDialogs {...actions} importDialogCopy={text}
    importConflictValidationError={items ? validateImportConflictItems(items, [], [], text) : null} />;
}

beforeEach(() => useAppStore.setState(useAppStore.getInitialState(), true));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("does not lose the caller holding a staged upload when another file resolves or the dialog unmounts", async () => {
  const view = render(<Dialogs />);
  let original!: ReturnType<typeof actions.requestImportSelectionDialog>;
  act(() => { original = actions.requestImportSelectionDialog(false); });
  expect(toggle("patch definitions").disabled).toBe(true);
  await expect(actions.requestImportSelectionDialog(true)).resolves.toMatchObject({ confirmed: false });
  await expect(actions.requestImportConflictDialog([patch])).resolves.toMatchObject({ confirmed: false });
  fireEvent.click(toggle("performance"));
  expect(submit().disabled).toBe(true);
  fireEvent.click(toggle("performance"));
  fireEvent.click(submit());
  await expect(original).resolves.toEqual({ confirmed: true, importPerformance: true, importPatchDefinitions: false });
  let pending!: ReturnType<typeof actions.requestImportConflictDialog>;
  act(() => { pending = actions.requestImportConflictDialog([patch]); });
  await expect(actions.requestImportConflictDialog([patch])).resolves.toEqual({ confirmed: false, items: [] });
  view.unmount();
  await expect(pending).resolves.toEqual({ confirmed: false, items: [] });
});

it("cancels a selection on backdrop and resolves a selection on navigation", async () => {
  const view = render(<Dialogs />);
  let result!: ReturnType<typeof actions.requestImportSelectionDialog>;
  act(() => { result = actions.requestImportSelectionDialog(true); });
  fireEvent.mouseDown(screen.getByRole("dialog"));
  await expect(result).resolves.toEqual({ confirmed: false, importPerformance: false, importPatchDefinitions: false });
  act(() => { result = actions.requestImportSelectionDialog(true); });
  fireEvent.click(toggle("patch definitions"));
  view.unmount();
  await expect(result).resolves.toMatchObject({ confirmed: false });
});

it("requires a name when renaming, locks skipped rows and returns only the chosen action", async () => {
  render(<Dialogs />);
  let result!: ReturnType<typeof actions.requestImportConflictDialog>;
  act(() => { result = actions.requestImportConflictDialog([patch]); });
  fireEvent.click(toggle("overwrite"));
  fireEvent.change(screen.getByLabelText("New Name"), { target: { value: "  " } });
  expect(submit().disabled).toBe(true);
  fireEvent.click(toggle("skip"));
  expect(toggle("overwrite").disabled).toBe(true);
  expect(screen.queryByLabelText("New Name")).toBeNull();
  fireEvent.click(toggle("skip"));
  fireEvent.change(screen.getByLabelText("New Name"), { target: { value: "Stage Keys" } });
  fireEvent.click(submit());
  await expect(result).resolves.toEqual({ confirmed: true, items: [{ ...patch, overwrite: false, targetName: "Stage Keys" }] });
});

function archiveDialog() {
  const archive: ProjectArchiveImport = {
    token: "one-use", file: new File(["original"], "Keys.zip"), initialFolder: "", folders: ["", "Band"],
    preview: { format: "orchestron.project", name: "Keys", versionCount: 2 },
  };
  const close = vi.fn(), report = vi.fn();
  render(<ProjectArchiveImportDialog archive={archive} close={close} report={report} />);
  const confirm = button("Import as new project");
  const patches = vi.spyOn(state(), "refreshPatches").mockResolvedValue([]);
  const performances = vi.spyOn(state(), "refreshPerformances").mockResolvedValue([]);
  const load = vi.spyOn(state(), "loadPerformance").mockResolvedValue();
  const submit = vi.spyOn(api, "importProject");
  return { archive, close, report, confirm, patches, performances, load, submit };
}

const imported = { id: "restored", name: "Keys", folder: "Band" };

it("keeps a rejected archive open, then retries with the original file and the selected folder", async () => {
  const { confirm, archive, submit, load, report, close } = archiveDialog();
  expect(isProjectArchivePreview(archive.preview)).toBe(true);
  for (const bad of [null, {}, { ...archive.preview, versionCount: -1 }, { ...archive.preview, name: "" }]) {
    expect(isProjectArchivePreview(bad)).toBe(false);
  }
  submit.mockRejectedValueOnce(new Error("Name unavailable")).mockResolvedValueOnce(imported);
  fireEvent.change(screen.getByLabelText("Destination folder"), { target: { value: "Band" } });
  fireEvent.click(confirm);
  expect((await screen.findByRole("alert")).textContent).toContain("Name unavailable");
  expect(close).not.toHaveBeenCalled();
  expect(submit).toHaveBeenNthCalledWith(1, archive.file, "Band", archive.token);
  fireEvent.click(confirm);
  await waitFor(() => expect(report).toHaveBeenCalledWith(null));
  expect(close).toHaveBeenCalledOnce();
  expect(submit).toHaveBeenNthCalledWith(2, archive.file, "Band", undefined);
  expect(load).toHaveBeenCalledWith(imported.id, expect.objectContaining({ generation: state().performanceWorkspaceGeneration }));
});

it("distinguishes a committed archive from its failed list refresh", async () => {
  const { submit, confirm, close, patches, load, report } = archiveDialog();
  submit.mockResolvedValue(imported);
  patches.mockRejectedValue(new Error("offline"));
  fireEvent.click(confirm);
  await waitFor(() => expect(report).toHaveBeenCalledWith(expect.stringContaining("Saved to the library")));
  expect(close).toHaveBeenCalledOnce();
  expect(load).not.toHaveBeenCalled();
});

it("does not replace a workspace opened during the archive refresh", async () => {
  const { submit, confirm, performances, load, report } = archiveDialog();
  submit.mockResolvedValue(imported);
  performances.mockImplementation(async () => { await state().newPerformanceWorkspace(); return []; });
  const generation = state().performanceWorkspaceGeneration;
  fireEvent.click(confirm);
  await waitFor(() => expect(state().performanceWorkspaceGeneration).toBe(generation + 1));
  expect(load).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
});

it("locks import during playback and rechecks engine state after confirmation", async () => {
  const { submit, confirm, close } = archiveDialog();
  act(() => useAppStore.setState({ activeSessionState: "running" }));
  expect(confirm.disabled).toBe(true);
  act(() => useAppStore.setState({ activeSessionState: "compiled" }));
  expect(confirm.disabled).toBe(false);
  await act(async () => {
    fireEvent.click(confirm);
    useAppStore.setState({ activeSessionState: "running" });
  });
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(button("Cancel"));
  expect(close).toHaveBeenCalledOnce();
});

it("requires an unambiguous target before overwriting in every language", () => {
  const titles = [{ name: "KEYS" }, { name: " Keys " }];
  for (const copy of Object.values(IMPORT_DIALOG_COPY)) {
    for (const kind of ["patch", "performance"] as const) {
      const item = { ...patch, kind };
      const patches = kind === "patch" ? titles : [];
      const performances = kind === "performance" ? titles : [];
      expect(validateImportConflictItems([item], patches, performances, copy)).toContain("Keys");
      expect(validateImportConflictItems([{ ...item, overwrite: false }], patches, performances, copy)).toBeNull();
      expect(validateImportConflictItems([item], titles.slice(0, 1), titles.slice(1), copy)).toBeNull();
    }
  }
});
