// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../../backend/tests/fixtures/singer/contract.json";
import { useAppStore } from "../../store/useAppStore";
import { confirmDelete } from "../../lib/confirmDelete";
import { useArrangementEdits, workingArrangement } from "../../lib/clipArranger/editSession";
import { useStructureDraft } from "../../lib/clipArranger/structureStore";
import { applyStructure, beginStructure } from "../../lib/clipArranger/structure";
import { arrangementHistoryStep, arrangementPlayback } from "../../store/arrangementEdits";
import { livePatternNames, LIVE_LAUNCH_GESTURE } from "../../lib/livePads";
import { runtimeSchedule } from "../../lib/clipArranger/runtime";
import { ClipPerformance } from "./ClipPerformance";

const store = useAppStore.getState;
const saved = () => store().sequencer.clipArrangement!.lanes[0];
const working = () => workingArrangement(store().sequencer)!.lanes[0];
const ids = () => working().definitions.map(d => d.id);
const button = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  useAppStore.setState(useAppStore.getInitialState(), true);
  useArrangementEdits.setState({ session: null });
  useStructureDraft.setState({ draft: null });
  const doc = structuredClone(fixture.config);
  store().applySequencerConfigSnapshot({ ...doc, sequencer: { ...doc.sequencer, clipArrangement: structuredClone(fixture.clip) } });
  const lane = saved();
  const extra = (id: string) => ({ ...structuredClone(lane.definitions[0]), name: id, id });
  lane.definitions.unshift(extra("First"));
  lane.definitions.push(extra("Second"), extra("Hidden"), extra("Reserved"),
    { id: "group", name: "Group", kind: "group", revision: 0, children: [{ id: "link", definitionId: "Reserved" }] });
  lane.clips[0].children.push({ id: "tail", definitionId: "Hidden" });
  render(<ClipPerformance language="english" renderEditor={() => null} />);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function open() {
  fireEvent.click(screen.getByRole("button", { name: /^Track menu ·/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Manage patterns" }));
  return within(screen.getByRole("dialog", { name: /^Manage patterns/ }));
}

it("protects clips and saved groups, filters by eligibility and stages one selected deletion", () => {
  const original = structuredClone(saved());
  const dialog = open();
  expect(dialog.getByText("In saved group")).toBeTruthy();
  expect(dialog.getByText("Hidden in clip")).toBeTruthy();
  expect(dialog.getByText("Verse").closest("tr")?.textContent).toContain("1In clips");
  expect(dialog.getAllByRole("checkbox")).toHaveLength(3);
  fireEvent.click(dialog.getByLabelText("First"));
  fireEvent.click(dialog.getByLabelText("Unused only"));
  expect(dialog.queryByText("Reserved")).toBeNull();
  expect(dialog.queryByText("Hidden")).toBeNull();
  fireEvent.click(button("Delete selected (1)"));
  expect(saved()).toEqual(original);
  expect(ids()).toEqual(["verse", "Second", "Hidden", "Reserved", "group"]);
  const song = arrangementPlayback(store().sequencer, {}, null, null).state;
  expect(livePatternNames(saved(), working()).definitions[0].pattern.id).toBe("verse");
  expect(runtimeSchedule(song, working()).clips[0].content[0].pad).toBe(0);
  fireEvent.click(button("Undo"));
  expect(working()).toEqual(original);
  fireEvent.click(button("Redo"));
  expect(ids()).not.toContain("First");
  fireEvent.click(button("Cancel"));
  expect(working()).toEqual(original);
});

it("deletes all unused patterns as a single edit and restores their lyrics and order after reload", async () => {
  const original = structuredClone(saved());
  fireEvent.contextMenu(screen.getByRole("button", { name: /▸/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Manage patterns" }));
  fireEvent.click(button("Delete all unused"));
  expect(ids()).toEqual(["verse", "Hidden", "Reserved", "group"]);
  expect(working().clips).toEqual(original.clips);
  await act(async () => { fireEvent.click(button("Apply")); });
  expect(store().sequencer.clipHistory?.entries).toHaveLength(1);
  const snapshot = JSON.parse(JSON.stringify(store().buildSequencerConfigSnapshot()));
  act(() => store().applySequencerConfigSnapshot(snapshot));
  fireEvent.click(button("Undo"));
  expect(saved()).toEqual(original);
  fireEvent.click(button("Redo"));
  expect(ids()).toEqual(["verse", "Hidden", "Reserved", "group"]);
  const dialog = open();
  expect(button("Delete all unused").hasAttribute("disabled")).toBe(true);
  fireEvent.click(dialog.getByLabelText("Unused only"));
  expect(dialog.getByText("No unused patterns on this track.")).toBeTruthy();
});

function adoptFirst() {
  const lane = saved();
  const draft = beginStructure(store().sequencer.clipArrangement!, lane.id, lane.clips[0].id, 0);
  const next = applyStructure(draft, { kind: "insert", target: { path: [], index: 1 }, definition: lane.definitions[0], variation: false });
  useStructureDraft.setState({ draft: { ...next, editIntent: { scope: "local", explicit: true } } });
}

it("keeps a pending adoption and its structural history while deleting a different pattern", () => {
  act(adoptFirst);
  const dialog = open();
  expect(dialog.getByText("Pending edit")).toBeTruthy();
  const draft = useStructureDraft.getState().draft!;
  fireEvent.click(button("Delete all unused"));
  expect(ids()).toContain("First");
  expect(ids()).not.toContain("Second");
  expect(useStructureDraft.getState().draft?.roots).toEqual(draft.roots);
  expect(useStructureDraft.getState().draft?.basis).toEqual(working());
});

it("rejects the whole batch if a pending edit adopts an unused pattern during confirmation", () => {
  let confirm!: () => void;
  vi.mocked(confirmDelete).mockImplementationOnce((_action, _name, apply) => { confirm = apply; });
  const dialog = open();
  fireEvent.click(button("Delete all unused"));
  act(adoptFirst);
  act(confirm);
  expect(dialog.getByRole("alert").textContent).toContain("arrangement changed");
  expect(ids()).toContain("First");
  expect(ids()).toContain("Second");
});

it("protects active and queued Live slots when deleting or undoing a cleanup", () => {
  const launch = () => useAppStore.setState({ performanceAuditions: { [saved().id]: {
    active: true, queued: "start", workspace_gesture: LIVE_LAUNCH_GESTURE, workspace_pending_sequence: [1],
  } } });
  act(launch);
  const dialog = open();
  expect(button("Delete all unused").hasAttribute("disabled")).toBe(true);
  expect(dialog.getByRole("alert").textContent).toContain("Live");
  act(() => useAppStore.setState({ performanceAuditions: {} }));
  fireEvent.click(button("Delete all unused"));
  act(launch);
  expect(() => arrangementHistoryStep(false)).toThrow("Live");
  expect(ids()).not.toContain("First");
});
