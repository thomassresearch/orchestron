import { arrangementHistoryStep } from "../../store/arrangementEdits";
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../../backend/tests/fixtures/sequencers/instrument_automation.json";
import { useAppStore } from "../../store/useAppStore";
import { generateAutomation } from "../../store/automationActions";
import { openClipEditor } from "../../store/clipActions";
import { arrangementTimings, migrateClipArrangement } from "../../lib/clipArranger/migration";
import { createClipGroup, editClipGroup } from "../../lib/clipArranger/clipGroups";
import { workingArrangement } from "../../lib/clipArranger/editSession";
import { QUARTER_TICKS } from "../../lib/clipArranger/model";
import { songDraftPlayback } from "../../lib/clipArranger/songDrafts";
import { buildPersistedAppStateSnapshot, capturePersistWatchState, shouldDeferSequencerPersistence } from "../../store/appStoreModel";
import { InstrumentOverview } from "./InstrumentOverview";
import { ClipPerformance } from "./ClipPerformance";
import { audioTemplate } from "../../lib/audioTemplates";
import { toPatchListItem } from "../../lib/patchCatalog";
import type { PerformanceControllerDefinition } from "../../types";
import { useStructureDraft } from "../../lib/clipArranger/structureStore";

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useStructureDraft.setState({ draft: null });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("PointerEvent", MouseEvent);
  Element.prototype.setPointerCapture = vi.fn();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 960, bottom: 72, width: 960, height: 72, toJSON() {} });
  const seq = structuredClone(useAppStore.getState().sequencer);
  seq.tracks = [seq.tracks[0]];
  seq.tracks[0].padLoopEnabled = true;
  seq.tracks[0].padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  seq.clipArrangement = migrateClipArrangement(seq).model!;
  const source = seq.clipArrangement.lanes[0];
  source.cycleTicks = null;
  useAppStore.setState({ sequencer: seq, patches: [{ ...toPatchListItem(audioTemplate("empty")), id: "synth", performance_controllers: fixture.controls as PerformanceControllerDefinition[] }],
    sequencerInstruments: [{ id: "rack", patchId: "synth", midiChannel: seq.tracks[0].midiChannel, level: 1, effectRoutes: [], effectSourceIds: [], performanceControllerMidiCCs: fixture.mappings }] });
  generateAutomation(source.id, source.clips[0].id, "rack");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("identifies a subpixel automation overlap on a group copy and accepts an exact 9.1 boundary", async () => {
  const seq = structuredClone(useAppStore.getState().sequencer);
  const model = seq.clipArrangement!, [notes, automation] = model.lanes;
  const note = notes.clips[0], curve = automation.clips[0], span = 16 * QUARTER_TICKS;
  automation.cycleTicks = null;
  note.start = curve.start = span;
  note.length = span;
  curve.length = span + 358;
  model.end = 4 * span;
  seq.clipArrangement = createClipGroup(model, new Set([note.id, curve.id]), arrangementTimings(seq));
  useAppStore.setState({ sequencer: seq });
  const view = render(<ClipPerformance language="english" renderEditor={() => null} />);
  const working = () => workingArrangement(useAppStore.getState().sequencer)!;
  const drag = () => {
    const handle = screen.getByRole("button", { name: "Move clip group · Clip Group" });
    const clientX = 100 + parseFloat(view.container.querySelector<HTMLElement>(`[data-arranger-clip="${note.id}"]`)!.style.width);
    fireEvent.pointerDown(handle, { button: 0, altKey: true, clientX: 100 });
    fireEvent.pointerMove(handle, { clientX });
    return () => fireEvent.pointerUp(handle, { clientX });
  };
  const release = drag();
  const detail = curve.name + " · Overlap 0.01776 master beats";
  expect(view.container.querySelector(".arranger-clip-overlap")?.textContent).toContain(detail);
  expect(view.container.querySelector(".arranger-clip-overlap")?.closest("[data-clip-lane]")?.getAttribute("data-clip-lane")).toBe(automation.id);
  release();
  expect(screen.getByRole("alert").textContent).toContain(detail);
  expect(working()).toBe(seq.clipArrangement);

  const toggle = screen.getByRole("button", { name: "Automation" });
  fireEvent.click(toggle);
  const hiddenRelease = drag();
  expect(view.container.querySelector(".arranger-clip-drop")?.textContent).toContain(detail);
  hiddenRelease();
  expect(working()).toBe(seq.clipArrangement);
  fireEvent.click(toggle);

  fireEvent.click(view.container.querySelector(`[data-arranger-clip="${curve.id}"] [data-clip-header]`)!);
  const length = screen.getByRole("spinbutton", { name: "Length · master beats" });
  fireEvent.change(length, { target: { value: "16" } });
  fireEvent.blur(length);
  const place = drag();
  expect(view.container.querySelector(".arranger-clip-overlap")).toBeNull();
  place();
  expect(working().clipGroups).toHaveLength(2);
  for (const lane of working().lanes.slice(0, 2)) expect(lane.clips.map(c => c.start)).toEqual([span, 2 * span]);
  expect(working().lanes[1].definitions).toEqual(automation.definitions);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
});

it("moves hidden automation with the group and blocks the whole move on a hidden collision", async () => {
  const seq = structuredClone(useAppStore.getState().sequencer);
  const model = seq.clipArrangement!, [notes, automation] = model.lanes;
  const note = notes.clips[0], curve = automation.clips[0], step = QUARTER_TICKS / 4;
  automation.cycleTicks = null;
  automation.clips.push({ ...curve, id: "blocker", start: curve.start + curve.length + step,
    children: curve.children.map(child => ({ ...child, id: "blocker-" + child.id })) });
  model.end = Math.max(model.end, curve.start + 2 * curve.length + step);
  seq.clipArrangement = createClipGroup(model, new Set([note.id, curve.id]), arrangementTimings(seq));
  const withHidden = createClipGroup(seq.clipArrangement, new Set([curve.id, "blocker"]), arrangementTimings(seq));
  seq.clipArrangement = editClipGroup(withHidden, withHidden.clipGroups![1].id, "Sweep", arrangementTimings(seq));
  useAppStore.setState({ sequencer: seq });
  const view = render(<ClipPerformance language="english" renderEditor={() => null} />);
  const automationToggle = screen.getByRole("button", { name: "Automation" });
  fireEvent.click(automationToggle);
  expect(view.container.querySelector(`[data-clip-lane="${automation.id}"]`)).toBeNull();
  expect(screen.getByRole("button", { name: "Move clip group · Sweep" })).toBeTruthy();
  const handle = screen.getByRole("button", { name: "Move clip group · Clip Group" });
  const working = () => workingArrangement(useAppStore.getState().sequencer)!;
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  const moved = working();
  expect(moved.lanes[0].clips[0].start).toBe(note.start + step);
  expect(moved.lanes[1].clips[0].start).toBe(curve.start + step);
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  expect(working()).toBe(moved);
  fireEvent.click(automationToggle);
  expect(view.container.querySelector(`[data-clip-lane="${automation.id}"]`)).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
  expect(working()).toEqual(seq.clipArrangement);
});

it.each(["local", "all"] as const)("edits points inside the clip, saves %s scope and supports Undo/Redo and discard", async scope => {
  const seq = structuredClone(useAppStore.getState().sequencer), model = seq.clipArrangement!, lane = model.lanes[1], clip = lane.clips[0];
  lane.clips.push({ ...structuredClone(clip), id: "linked", start: clip.length, children: clip.children.map(c => ({ ...c, id: "linked-child" })) });
  model.end = clip.length * 2;
  useAppStore.setState({ sequencer: seq });
  const target = { laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 };
  const watch = capturePersistWatchState(useAppStore.getState());
  const initialRevision = useAppStore.getState().sequencerEditRevision;
  openClipEditor(target, scope);
  expect(useAppStore.getState().sequencerEditRevision).toBe(initialRevision);
  const view = render(<ClipPerformance language="english" renderEditor={() => null} />);
  const svg = view.container.querySelector('[data-expanded="true"] [data-clip-timeline] svg')!;
  expect(svg).toBeTruthy();
  fireEvent.pointerDown(svg.querySelector("rect")!, { button: 0, clientX: 480, clientY: 15 });
  expect(screen.getByText("Curve points: 3/10")).toBeTruthy();
  expect(useAppStore.getState().sequencer.clipArrangement).toBe(model);
  const changed = useAppStore.getState();
  expect(changed.sequencerEditRevision).toBeGreaterThan(initialRevision);
  expect(buildPersistedAppStateSnapshot(changed).sequencer.clipArrangement).toEqual(model);
  const preview = songDraftPlayback(changed.sequencer, changed.clipDrafts).clipArrangement!;
  const previewLane = preview.lanes[1];
  const projectedPoints = previewLane.clips.map(c => {
    const child = c.children[0];
    const pattern = previewLane.definitions.find(d => "definitionId" in child && d.id === child.definitionId);
    return pattern?.kind === "pattern" && pattern.source === "controller" && pattern.payload.keypoints.length;
  });
  expect(projectedPoints).toEqual(scope === "all" ? [3, 3] : [3, 2]);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
  const saved = useAppStore.getState().sequencer.clipArrangement!;
  const savedLane = saved.lanes[1];
  expect(shouldDeferSequencerPersistence(capturePersistWatchState(useAppStore.getState()), watch, true)).toBe(false);
  expect(buildPersistedAppStateSnapshot(useAppStore.getState()).sequencer.clipArrangement).toEqual(saved);
  const firstId = "definitionId" in savedLane.clips[0].children[0] && savedLane.clips[0].children[0].definitionId;
  const secondId = "definitionId" in savedLane.clips[1].children[0] && savedLane.clips[1].children[0].definitionId;
  expect(firstId === secondId).toBe(scope === "all");
  act(() => arrangementHistoryStep(false));
  expect(useAppStore.getState().sequencer.clipArrangement!.lanes).toEqual(model.lanes);
  act(() => arrangementHistoryStep(true));
  expect(useAppStore.getState().sequencer.clipArrangement!.lanes).toEqual(saved.lanes);
  const currentClip = savedLane.clips[0];
  act(() => openClipEditor({ ...target, path: [currentClip.children[0].id] }, "all"));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Curve duration · master beats" }), { target: { value: "128" } });
  const committed = useAppStore.getState().sequencer;
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
  expect(useAppStore.getState().sequencer).toBe(committed);
  expect(useAppStore.getState().clipEditingKey).toBeNull();
  expect(Object.keys(useAppStore.getState().clipDrafts)).toHaveLength(0);
});

it("rescales point coordinates inside the clip while a longer duration is still a draft", () => {
  const seq = useAppStore.getState().sequencer, lane = seq.clipArrangement!.lanes[1], clip = lane.clips[0];
  openClipEditor({ laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 }, "all");
  const view = render(<ClipPerformance language="english" renderEditor={() => null} />);
  const length = clip.length / 20160;
  fireEvent.change(screen.getByRole("spinbutton", { name: "Curve duration · master beats" }), { target: { value: String(length * 2) } });
  const svg = view.container.querySelector('[data-expanded="true"] [data-clip-timeline] svg')!;
  fireEvent.pointerDown(svg.querySelector("rect")!, { button: 0, clientX: 480, clientY: 15 });
  const s = useAppStore.getState(), def = s.clipDrafts[s.clipEditingKey!].definition;
  if (def.kind !== "pattern" || def.source !== "controller") throw Error("Expected controller");
  expect(def.payload.keypoints[1].position).toBe(.25);
  expect(s.sequencer).toEqual(seq);
});

it("keeps an edited curve visible on the collapsed controller lane until Cancel restores it", async () => {
  const seq = useAppStore.getState().sequencer;
  const [source, lane] = seq.clipArrangement!.lanes;
  const clip = lane.clips[0];
  const view = render(<ClipPerformance language="english" renderEditor={() => null} />);
  const track = (id: string) => view.container.querySelector<HTMLElement>(`[data-clip-lane="${id}"]`)!;
  const displayedPath = () => track(lane.id).querySelector("[data-clip-timeline] svg path")!.getAttribute("d");
  const savedPath = displayedPath();
  const target = { laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 };
  act(() => openClipEditor(target, "all"));
  const svg = track(lane.id).querySelector("svg:has(circle)")!;
  fireEvent.pointerDown(svg.querySelector("rect")!, { button: 0, clientX: 480, clientY: 10 });
  const revision = useAppStore.getState().sequencerEditRevision;
  fireEvent.click(within(track(source.id)).getByRole("button", { name: /[▾▸] / }));
  expect(displayedPath()).not.toBe(savedPath);
  expect(useAppStore.getState().sequencerEditRevision).toBe(revision);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
  expect(displayedPath()).toBe(savedPath);
  expect(useAppStore.getState().sequencerEditRevision).toBeGreaterThan(revision);
  expect(useAppStore.getState().sequencer.clipArrangement).toBe(seq.clipArrangement);
});

it("edits the second automation repetition inline and previews its local curve on the compact track", () => {
  const seq = structuredClone(useAppStore.getState().sequencer), model = seq.clipArrangement!;
  const lane = model.lanes[1], clip = lane.clips[0], item = clip.children[0];
  if (!("definitionId" in item)) throw Error("Expected an automation placement");
  model.version = 6;
  item.mode = "loop";
  clip.mode = "once";
  clip.length *= 2;
  model.end = Math.max(model.end, clip.start + clip.length);
  useAppStore.setState({ sequencer: seq });
  const second = workingArrangement(seq)!.lanes[1].clips[0].children[1];
  openClipEditor({ laneId: lane.id, clipId: clip.id, path: [second.id], pass: 0 }, "local");
  const view = render(<ClipPerformance language="english" renderEditor={() => null} />);
  const track = view.container.querySelector<HTMLElement>(`[data-clip-lane="${lane.id}"]`)!;
  const editor = track.querySelector("svg:has(circle)")!;
  expect(editor).toBeTruthy();
  expect(track.querySelectorAll("svg:has(circle)")).toHaveLength(1);
  fireEvent.pointerDown(editor.querySelector("rect")!, { button: 0, clientX: 480, clientY: 12 });
  expect(screen.getByText("Curve points: 3/10")).toBeTruthy();
  fireEvent.click(within(track).getByRole("button", { name: /^▾ / }));
  const paths = track.querySelectorAll("[data-clip-content] svg[role=img] path");
  expect(paths).toHaveLength(2);
  expect(paths[0].getAttribute("d")).not.toBe(paths[1].getAttribute("d"));
});

it("folds instrument groups independently of track details, automation visibility and authored state", () => {
  const { sequencer, sequencerInstruments, sequencerEditRevision } = useAppStore.getState();
  useAppStore.setState({ sequencerInstruments: [...sequencerInstruments, { ...sequencerInstruments[0], id: "other", midiChannel: 16 }] });
  const view = render(<ClipPerformance language="english" renderEditor={() => null} />);
  const row = (id: string) => view.container.querySelector<HTMLElement>(`[data-instrument-row="${id}"]`)!;
  const toggle = (id: string) => row(id).querySelector("[data-instrument-toggle]")!;
  const notes = () => view.container.querySelector(`[data-clip-lane="${sequencer.tracks[0].id}"]`);
  fireEvent.click(notes()!.querySelector("button[aria-expanded]")!);
  fireEvent.click(within(row("rack")).getByRole("button", { name: "Automation" }));
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  expect(notes()).toBeNull();
  expect(row("rack").querySelectorAll(".instrument-music-line i")).toHaveLength(1);
  expect(row("rack").querySelectorAll(".instrument-automation-line i")).toHaveLength(1);
  expect(row("other").querySelectorAll("i")).toHaveLength(0);
  fireEvent.click(row("rack").querySelector("[data-instrument-overview]")!);
  expect(notes()?.getAttribute("data-expanded")).toBe("true");
  expect(within(row("rack")).getByRole("button", { name: "Automation" }).getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle("other"), { altKey: true });
  expect(notes()).toBeNull();
  expect(toggle("other").getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
  fireEvent.click(toggle("rack"), { altKey: true });
  expect(toggle("rack").getAttribute("aria-expanded")).toBe("true");
  expect(toggle("other").getAttribute("aria-expanded")).toBe("false");
  expect(useAppStore.getState().sequencer).toBe(sequencer);
  expect(useAppStore.getState().sequencerEditRevision).toBe(sequencerEditRevision);
});

it("merges touching and overlapping windows but keeps gaps, muted content and independent curve lengths", () => {
  const [lane, automation] = useAppStore.getState().sequencer.clipArrangement!.lanes;
  const clip = lane.clips[0];
  const music = { ...lane, clips: [
    { ...clip, start: 8, length: 2, children: clip.children.map(item => ({ ...item, muted: true as const })) },
    { ...clip, start: 3, length: 2 }, { ...clip, start: 0, length: 3 }
  ] };
  const other = { ...lane, clips: [{ ...clip, start: 1, length: 3 }] };
  const curve = { ...automation, clips: [{ ...automation.clips[0], start: 2, length: 10 }] };
  const view = render(<InstrumentOverview lanes={[music, other]} automation={[curve]} unit={2}
    name="Piano" onExpand={() => {}}>{null}</InstrumentOverview>);
  const bars = (kind: string) => Array.from(view.container.querySelectorAll<HTMLElement>(`.instrument-${kind}-line i`),
    ({ style }) => [style.left, style.width, style.opacity]);
  expect(bars("music")).toEqual([["16px", "4px", "0.35"], ["0px", "10px", "1"]]);
  expect(bars("automation")).toEqual([["4px", "20px", "1"]]);
});

it("warns about shared MIDI and allows a second rack instance to keep its own lane", () => {
  const s = useAppStore.getState();
  const patch = { ...s.patches[0], name: "Insert", id: "effect", always_on: true,
    performance_controllers: s.patches[0].performance_controllers!.map(d => ({ ...d, update_mode: "live" as const })) };
  const insert = { ...s.sequencerInstruments[0], id: "fx", patchId: patch.id, midiChannel: 0, performanceControllerMidiCCs: { cutoff: 21 } };
  useAppStore.setState({ sequencerInstruments: [...s.sequencerInstruments, insert], patches: [...s.patches, patch],
    audioGraph: { ...s.audioGraph, insertOwners: { fx: "rack" } } });
  const view = render(<ClipPerformance language="english" renderEditor={() => null} />);
  const header = within(view.container.querySelector<HTMLElement>('[data-instrument-header="fx"]')!);
  expect(header.queryByRole("combobox")).toBeNull();
  fireEvent.click(header.getByRole("button", { name: /Add controller lanes/ }));
  const dialog = within(screen.getByRole("dialog", { name: "Add controller lanes" }));
  expect(dialog.getByText(/Shared MIDI address/)).toBeTruthy();
  fireEvent.click(dialog.getByText("Select all"));
  fireEvent.click(dialog.getByRole("button", { name: /Apply/ }));
  const lanes = useAppStore.getState().sequencer.controllerSequencers.filter(t => t.controllerNumber === 21);
  expect(lanes.map(t => t.automationTarget?.instrumentId)).toEqual(["rack", "fx"]);
  expect(lanes[0].targetChannels).toEqual(lanes[1].targetChannels);
});
