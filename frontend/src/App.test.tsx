// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ReactDOM from "react-dom/client";

import App from "./App";
import { api } from "./api/client";
import { useAppStore } from "./store/useAppStore";

// Keep the actual file inputs, dialogs, store and lifecycle. Leave canvas layout and
// full workspace rendering to tests/browser/acceptance.mjs in Chromium.
vi.mock("./components/AudioGraphEditor", () => ({ AudioGraphEditor: () => null }));
vi.mock("./components/SequencerPage", () => ({
  SequencerPage: ({ performanceActions, data }: {
    performanceActions: { onImportConfig: (file: File) => void };
    data: { transportError: string | null };
  }) => <>
    <button onClick={() => performanceActions.onImportConfig(new File(["{}"], "song.json"))}>Choose song</button>
    {data.transportError && <div role="alert">{data.transportError}</div>}
  </>
}));

const get = useAppStore.getState;
const definition = {
  sourcePatchId: "source", name: "Bells", instrumentType: "melody",
  graph: { nodes: [], connections: [], ui_layout: {} }
};
const instrument = { token: "upload", preview: definition };
const committed = { patches: [{ id: "new" }], performance: null };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}

function upload() {
  const input = document.querySelector<HTMLInputElement>('input[type=file][accept*="orch.instrument"]')!;
  fireEvent.change(input, { target: { files: [new File(["{}"], "instrument.json")] } });
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useAppStore.setState({
    activePage: "instrument", guiLanguage: "english", loading: false,
    loadBootstrap: vi.fn(async () => {}), loadPatch: vi.fn(async () => {}),
    refreshPatches: vi.fn(async () => []), refreshPerformances: vi.fn(async () => [])
  });
  vi.spyOn(api, "discardImport").mockResolvedValue(undefined);
  vi.spyOn(api, "commitStaged").mockResolvedValue(committed);
  vi.spyOn(api, "stageImport").mockResolvedValue(instrument);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("mounts the application entry point and opens a confirmed import in the initiating tab", async () => {
  const element = document.createElement("div");
  element.id = "root";
  document.body.appendChild(element);
  const createRoot = vi.spyOn(ReactDOM, "createRoot");
  try {
    await act(async () => { await import("./main"); });
    expect(get().loadBootstrap).toHaveBeenCalled();
    upload();
    await waitFor(() => expect(get().loadPatch).toHaveBeenCalledWith("new"));
    expect(api.discardImport).toHaveBeenCalledWith("upload");
  } finally {
    act(() => createRoot.mock.results[0]?.value?.unmount());
    element.remove();
  }
});

it.each(["edit", "switch", "unmount"])("cancels an instrument still staging on %s", async reason => {
  const stage = deferred<typeof instrument>();
  vi.mocked(api.stageImport).mockReturnValueOnce(stage.promise);
  const view = render(<App />);
  upload();
  act(() => {
    if (reason === "edit") get().setCurrentPatchMeta("Revision", "");
    if (reason === "switch") get().addInstrumentTab();
    if (reason === "unmount") view.unmount();
  });
  await act(async () => stage.resolve(instrument));
  expect(api.discardImport).toHaveBeenCalledWith("upload");
  expect(api.commitStaged).not.toHaveBeenCalled();
  expect(get().loadPatch).not.toHaveBeenCalled();
});

it("retains subsequent edits while an already submitted instrument import finishes", async () => {
  const pending = deferred<typeof committed>();
  vi.mocked(api.commitStaged).mockReturnValueOnce(pending.promise);
  render(<App />);
  upload();
  await waitFor(() => expect(api.commitStaged).toHaveBeenCalledTimes(1));
  act(() => get().setCurrentPatchMeta("Keep this work", ""));
  await act(async () => pending.resolve(committed));
  expect(get().refreshPatches).toHaveBeenCalled();
  expect(get().loadPatch).not.toHaveBeenCalled();
  expect(api.discardImport).toHaveBeenCalledWith("upload");
});

it("releases a stale performance archive after switching workspaces", async () => {
  const folders = deferred<string[]>();
  vi.spyOn(api, "listProjectFolders").mockReturnValueOnce(folders.promise);
  vi.mocked(api.stageImport).mockResolvedValue({
    token: "archive", preview: { format: "orchestron.project", name: "First", versionCount: 2 }
  });
  useAppStore.setState({ activePage: "sequencer" });
  render(<App />);
  fireEvent.click(await screen.findByText("Choose song"));
  await waitFor(() => expect(api.listProjectFolders).toHaveBeenCalled());
  act(() => useAppStore.setState({ performanceWorkspaceGeneration: get().performanceWorkspaceGeneration + 1 }));
  await act(async () => folders.resolve(["Songs"]));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(api.discardImport).toHaveBeenCalledWith("archive");
});


it("imports the latest selected instrument when responses arrive in reverse order", async () => {
  const first = deferred<typeof instrument>();
  vi.mocked(api.stageImport).mockReturnValueOnce(first.promise);
  render(<App />);
  upload();
  upload();
  await waitFor(() => expect(get().loadPatch).toHaveBeenCalledWith("new"));
  await act(async () => first.resolve({ ...instrument, token: "obsolete" }));
  expect(api.commitStaged).toHaveBeenCalledTimes(1);
  expect(api.discardImport).toHaveBeenCalledWith("obsolete");
  expect(get().loadPatch).toHaveBeenCalledTimes(1);
});

it("distinguishes a confirmed instrument write from failure to refresh its catalog", async () => {
  vi.mocked(get().refreshPatches).mockRejectedValueOnce(new Error("Offline"));
  render(<App />);
  upload();
  await screen.findByText(/Import saved.*not be refreshed/);
  const pending = deferred<[]>();
  vi.mocked(get().refreshPatches).mockRejectedValueOnce(new Error("Still offline")).mockReturnValueOnce(pending.promise);
  await act(async () => answer("Refresh list"));
  const retry = screen.getByRole<HTMLButtonElement>("button", { name: "Refresh list" });
  expect(retry.disabled).toBe(false);
  fireEvent.click(retry);
  expect(retry.disabled).toBe(true);
  await act(async () => pending.resolve([]));
  expect(screen.queryByText(/Import saved/)).toBeNull();
  expect(get().refreshPatches).toHaveBeenCalledTimes(3);
  expect(api.commitStaged).toHaveBeenCalledOnce();
  expect(get().loadPatch).not.toHaveBeenCalled();
  expect(api.discardImport).toHaveBeenCalledWith("upload");
});

const song = {
  token: "song", preview: {
    format: "orchestron.performance", version: 1,
    performance: { name: "Show", description: "", config: {
      version: 37, instruments: [{ patchId: "source", patchName: "Bells" }]
    } },
    patch_definitions: [definition]
  }
};

async function chooseSong() {
  vi.mocked(api.stageImport).mockResolvedValue(song);
  useAppStore.setState({ activePage: "sequencer", pendingPerformanceFolder: "Concerts",
    loadPerformance: vi.fn(async () => {}) });
  render(<App />);
  fireEvent.click(await screen.findByText("Choose song"));
  await screen.findByRole("checkbox", { name: "performance" });
}

function answer(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

it.each(["commit", "cancel", "changed", "refresh"])("keeps performance conflicts scoped to the chosen folder on %s", async action => {
  const record = { id: "other", name: "Show", folder: "", description: "", updated_at: "first" };
  useAppStore.setState({ performances: [record, { ...record, id: "local", folder: "Concerts", updated_at: "recent" }] });
  vi.mocked(api.commitStaged).mockResolvedValueOnce({ ...committed, performance: { id: "local" } });
  if (action === "refresh") vi.mocked(get().refreshPerformances).mockRejectedValueOnce(new Error("Offline"));
  await chooseSong();
  answer("Import");
  await screen.findByRole("dialog", { name: "Name Conflicts" });
  if (action === "changed") {
    act(() => useAppStore.setState({ performanceWorkspaceGeneration: get().performanceWorkspaceGeneration + 1 }));
  }
  answer(action === "cancel" ? "Cancel" : "Import");
  await waitFor(() => expect(api.discardImport).toHaveBeenCalledWith("song"));
  if (action === "cancel" || action === "changed") {
    expect(api.commitStaged).not.toHaveBeenCalled();
    expect(get().loadPerformance).not.toHaveBeenCalled();
    return;
  }
  const [[token, plan]] = vi.mocked(api.commitStaged).mock.calls;
  expect(token).toBe("song");
  expect(plan.performance).toMatchObject({
    type: "update", performanceId: "local", expected_updated_at: "recent",
    payload: { folder: "Concerts", config: { instruments: [{ patchId: plan.patches[0].id }] } }
  });
  if (action === "refresh") {
    expect(screen.getByRole("alert").textContent).toMatch(/Saved to the library/);
    expect(get().loadPerformance).not.toHaveBeenCalled();
  } else {
    expect(get().loadPerformance).toHaveBeenCalledWith("local", expect.objectContaining({
      generation: get().performanceWorkspaceGeneration
    }));
  }
});

it("cancels performance selection and releases a project preview on unmount", async () => {
  await chooseSong();
  answer("Cancel");
  await waitFor(() => expect(api.discardImport).toHaveBeenCalledWith("song"));
  vi.spyOn(api, "listProjectFolders").mockResolvedValue(["", "Concerts"]);
  vi.mocked(api.stageImport).mockResolvedValueOnce({
    token: "project", preview: { format: "orchestron.project", name: "Project", versionCount: 1 }
  });
  fireEvent.click(screen.getByText("Choose song"));
  await screen.findByRole("dialog", { name: "Import project with history" });
  cleanup();
  expect(api.discardImport).toHaveBeenCalledWith("project");
  expect(api.commitStaged).not.toHaveBeenCalled();
});
