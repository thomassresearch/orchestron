// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, api } from "../../api/client";
import { audioTemplate } from "../../lib/audioTemplates";
import { toPatchListItem } from "../../lib/patchCatalog";
import { defaultSequencerInstruments } from "../../store/appStoreModel";
import { useAppStore } from "../../store/useAppStore";
import { RuntimePanel } from "../RuntimePanel";
import { InstrumentControls } from "./InstrumentControls";
import { RackAddDialog } from "./RackAddDialog";
import { VersionDelete } from "./VersionDelete";
import { VersionLabelEditor } from "./VersionLabelEditor";

const state = useAppStore.getState;
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(["running", "replacement", "failure", "success"])("guards late starter creation on %s", async mode => {
  const add = vi.fn(), close = vi.fn();
  const starter = { ...audioTemplate("instrument"), id: "new-patch" };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const create = vi.spyOn(api, "createPatch").mockImplementation(async () => {
    await pending;
    if (mode === "failure") throw Error("Library unavailable");
    return starter;
  });
  render(<RackAddDialog language="english" onAdd={add} onClose={close} />);
  const trigger = screen.getAllByRole<HTMLButtonElement>("button").find(item => item.textContent !== "Cancel")!;
  fireEvent.click(trigger);
  expect(trigger.disabled).toBe(true);
  expect(button("Cancel").disabled).toBe(true);
  expect(create).toHaveBeenCalledWith(expect.objectContaining({ graph: starter.graph }));
  await act(async () => {
    if (mode === "replacement") await state().newPerformanceWorkspace();
    if (mode === "running") useAppStore.setState({ activeSessionState: "running" });
    release();
  });
  if (mode === "success") expect(add).toHaveBeenCalledExactlyOnceWith(starter.id);
  else expect(add).not.toHaveBeenCalled();
  if (mode === "failure") {
    expect(state().error).toContain("Library unavailable");
    expect(button("Cancel").disabled).toBe(false);
  } else {
    expect(state().patches[0].id).toBe(starter.id);
  }
  expect(close).toHaveBeenCalledTimes(mode === "replacement" || mode === "failure" ? 0 : 1);
});

it("shows one card per instance with the owner's inserts, bypass, sample editor and missing-patch guard", async () => {
  const voice = { ...toPatchListItem(audioTemplate("instrument")), has_sample_player: true };
  const effect = toPatchListItem(audioTemplate("effect"));
  const owner = { ...defaultSequencerInstruments([voice])[0], id: "voice" };
  const insert = { ...defaultSequencerInstruments([effect])[0], id: "fx" };
  const missing = { ...owner, id: "removed", patchId: "deleted" };
  const samples = vi.fn();
  useAppStore.setState({
    patches: [voice, effect], sequencerInstruments: [owner, insert, missing],
    audioGraph: { ...state().audioGraph, insertOwners: { fx: "voice" } },
  });
  const view = render(<InstrumentControls ids={["fx", "voice", "removed"]} language="english" onSamples={samples} />);
  expect([...view.container.querySelectorAll<HTMLElement>("[data-mix-detail-instance]")].map(n => n.dataset.mixDetailInstance))
    .toEqual(["voice", "fx", "removed"]);
  fireEvent.click(button("Samples"));
  expect(samples).toHaveBeenCalledExactlyOnceWith("voice");
  expect(screen.getAllByRole<HTMLButtonElement>("button", { name: "Edit patch" })[2].disabled).toBe(true);
  const bypass = button(/Bypass/);
  expect(bypass.disabled).toBe(false);
  fireEvent.click(bypass);
  expect(state().mixer.strips.fx.bypass).toBe(true);
  act(() => useAppStore.setState({ patches: [voice, { ...effect, always_on: false }] }));
  expect(bypass.disabled).toBe(true);
});

it("keeps a failed version rename editable and handles Escape, locked state and server acceptance", async () => {
  const version = { id: "v1", label: "Take", performance_id: "p", created_at: "2026-12-15", parent_id: null };
  const saved = { ...version, label: "Coda" };
  const rename = vi.spyOn(api, "renameVersion")
    .mockRejectedValueOnce(new ApiError(422, "invalid", JSON.stringify({ detail: [{loc: ["body", "label"]}] })))
    .mockRejectedValueOnce(new ApiError(409, "duplicate", JSON.stringify({ detail: "A version in this performance already has that name." })))
    .mockResolvedValueOnce(saved);
  const onSaved = vi.fn();
  function Editor({ locked }: { locked: boolean }) {
    const [editing, set] = useState(false);
    return <VersionLabelEditor language="english" version={version} editing={editing} edit={() => set(true)}
      finish={() => set(false)} disabled={locked} onSaved={onSaved} />;
  }
  const view = render(<Editor locked />);
  expect(button(/Rename version/).disabled).toBe(true);
  view.rerender(<Editor locked={false} />);
  fireEvent.click(button(/Rename version/));
  const input = screen.getByRole<HTMLInputElement>("textbox");
  fireEvent.change(input, { target: { value: "<>" } });
  fireEvent.click(button("Save name"));
  expect((await screen.findByRole("alert")).textContent).toContain("1–128");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(input, { target: { value: "Take B" } });
  fireEvent.click(button("Save name"));
  expect((await screen.findByRole("alert")).textContent).toContain("already has");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(onSaved).not.toHaveBeenCalled();
  fireEvent.click(button(/Rename version/));
  expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe(version.label);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "Coda" } });
  fireEvent.click(button("Save name"));
  await waitFor(() => expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved));
  expect(rename).toHaveBeenLastCalledWith("p", "v1", "Coda");
});

it("shows the newest ten events without changing the source and clears stale diagnostics", () => {
  const events = Array.from({ length: 12 }, (_, i) => ({
    session_id: "s", ts: "2026-12-15T00:00:00Z", type: "midi_" + i, payload: { note: i },
  }));
  const bind = vi.fn(), collapse = vi.fn();
  const props = { guiLanguage: "english" as const, events, onBindMidiInput: bind, onToggleCollapse: collapse,
    compileOutput: { orc: "instr 1", csd: "", diagnostics: [] },
    midiInputs: [{ id: "keys", backend: "host", selector: "port:1", name: "Stage" }] };
  const view = render(<RuntimePanel {...props} browserAudioTransport="browser_clock" browserAudioStatus="error"
    browserAudioError="Lost controller" browserAudioDiagnostics={{ playbackMode: "auto", playbackState: "live",
      sampleRate: 48000, queuedFrames: 480, lowWaterFrames: 240, highWaterFrames: 960, pendingRenderFrames: 96,
      underrunCount: 2, overrunCount: 0, renderTimeRatio: .125 }} />);
  expect(screen.getAllByText(/^midi_/).map(el => el.textContent)).toEqual(events.slice(2).reverse().map(e => e.type));
  expect(events[0].type).toBe("midi_0");
  expect(screen.getByText("10 ms")).toBeTruthy();
  expect(screen.getByText("2 ms")).toBeTruthy();
  expect(screen.getByText("13%")).toBeTruthy();
  expect(screen.getByText("instr 1")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "keys" } });
  expect(bind).toHaveBeenCalledWith("keys");
  fireEvent.click(button("Collapse runtime panel"));
  expect(collapse).toHaveBeenCalledOnce();
  view.rerender(<RuntimePanel {...props} compileOutput={null} events={[]} />);
  expect(screen.queryByText("Lost controller")).toBeNull();
  expect(screen.getByText("No events yet.")).toBeTruthy();
});

it.each(["current", "stale", "legacy"])("follows the exact revision changed by checkpoint deletion (%s)", async mode => {
  const version = { id: "v", parent_id: "parent", performance_id: "p", label: "Take", created_at: "2026-12-14" };
  const before = mode === "legacy" ? null : mode;
  useAppStore.setState({ currentPerformanceId: "p", currentVersionId: "v", currentPerformanceUpdatedAt: before });
  const refresh = vi.fn();
  const result = { removed: ["v"], parent: "parent", previous_updated_at: "current", updated_at: "after" };
  vi.spyOn(api, "deleteVersion").mockResolvedValue(result);
  render(<VersionDelete version={version} language="english" disabled={false} byParent={new Map()} refresh={refresh} />);
  fireEvent.click(button("Delete version · Take"));
  fireEvent.click(button("Delete version"));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(state().currentVersionId).toBe("parent");
  expect(state().currentPerformanceUpdatedAt).toBe(mode === "current" ? "after" : before);
});
