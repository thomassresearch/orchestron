// @vitest-environment jsdom
import { Suspense } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../backend/tests/fixtures/performances/device_names.json";
import { performanceDeviceKinds } from "../lib/performanceDeviceNames";
import { defaultScoreTrack } from "../lib/scoreSequencer";
import { performanceBaseline } from "../store/performanceChanges";
import { useAppStore } from "../store/useAppStore";
import { INITIAL_PANEL_COLLAPSE_STATE } from "./CollapsiblePanel";
import { SequencerPage } from "./SequencerPage";
import type { SequencerPageProps } from "./sequencer/sequencerPageContracts";

function actions<T>(): T {
  const noop = vi.fn();
  return new Proxy({}, { get: () => noop }) as T;
}
const actionProps = {
  instrumentActions: actions<SequencerPageProps["instrumentActions"]>(),
  transportActions: actions<SequencerPageProps["transportActions"]>(),
  melodicTrackActions: actions<SequencerPageProps["melodicTrackActions"]>(),
  drummerTrackActions: actions<SequencerPageProps["drummerTrackActions"]>(),
  pianoRollActions: actions<SequencerPageProps["pianoRollActions"]>(),
  midiControllerActions: actions<SequencerPageProps["midiControllerActions"]>(),
  controllerSequencerActions: actions<SequencerPageProps["controllerSequencerActions"]>(),
  arpeggiatorActions: actions<SequencerPageProps["arpeggiatorActions"]>()
};

const deletePerformance = vi.fn();
function Page({ performanceId = "first", workspace = false }: { performanceId?: string; workspace?: boolean }) {
  const { sequencer, renamePerformanceDevice } = useAppStore();
  return <SequencerPage {...actionProps} performWorkspace={workspace} collapsedPanels={INITIAL_PANEL_COLLAPSE_STATE} onPanelCollapsedChange={() => {}}
    performanceActions={new Proxy({ onRenamePerformanceDevice: renamePerformanceDevice }, {
      get: (target, key) => key === "onRenamePerformanceDevice" ? target.onRenamePerformanceDevice : key === "onDeletePerformance" ? deletePerformance : () => {}
    }) as SequencerPageProps["performanceActions"]}
    data={{ guiLanguage: "english", patches: [], performances: [], instrumentBindings: [], sequencer,
      sequencerTransportSubunit: 0, currentPerformanceId: performanceId, performanceName: "Test", performanceDescription: "",
      instrumentsRunning: false, sessionState: "stopped", midiInputName: null, transportError: null }} />;
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  useAppStore.setState(useAppStore.getInitialState(), true);
  useAppStore.getState().applySequencerConfigSnapshot(fixture.config);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([1, 8])("keeps the arranger visible when a performance contains only %i Score Sequencers", count => {
  const { sequencer } = useAppStore.getState();
  const scoreTracks = Array.from({ length: count }, (_, index) => {
    const track = defaultScoreTrack(index + 1, sequencer.timing);
    track.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
    track.padLoopEnabled = true;
    return track;
  });
  useAppStore.setState({ sequencer: { ...sequencer, scoreTracks, tracks: [], drummerTracks: [],
    controllerSequencers: [], arpeggiators: [], pianoRolls: [], midiControllers: [] } });
  const { container } = render(<Page />);
  expect(screen.getByRole("button", { name: "Multitrack Arranger" })).toBeTruthy();
  const arranger = container.querySelector("#multitrack-arranger")!;
  expect(within(arranger as HTMLElement).getAllByRole("region")).toHaveLength(count);
  for (const track of scoreTracks) expect(arranger.textContent).toContain(track.name);
});

it("shows editable names for all seven types and keeps sync out of the editor", () => {
  useAppStore.getState().addSequencerTrack();
  const { container } = render(<Page />);
  for (const kind of performanceDeviceKinds) {
    const oldName = fixture.config.sequencer[kind][0].name;
    fireEvent.click(screen.getByLabelText(`Rename: ${oldName}`));
    const editor = container.querySelector('input[aria-invalid]')!;
    fireEvent.change(editor, { target: { value: `Renamed ${kind}` } });
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(screen.getByLabelText(`Rename: Renamed ${kind}`)).toBeTruthy();
    if (["tracks", "scoreTracks", "drummerTracks", "controllerSequencers"].includes(kind)) {
      expect(screen.getAllByText(`Renamed ${kind}`).length).toBeGreaterThanOrEqual(2);
    }
  }
  expect(screen.queryByLabelText("Sync To")).toBeNull();
  expect(screen.queryByText("Warm Lead")).toBeNull();
}, 60_000);

it("discards the editor on a performance switch or device removal", () => {
  const { rerender, container } = render(<Page />);
  fireEvent.click(screen.getByRole("button", { name: "Rename: Warm Lead" }));
  fireEvent.change(container.querySelector('input[aria-invalid]')!, { target: { value: "Unsaved draft" } });
  act(() => useAppStore.setState(state => ({ performanceWorkspaceGeneration: state.performanceWorkspaceGeneration + 1 })));
  rerender(<Page performanceId="second" />);
  expect(container.querySelector('input[aria-invalid]')).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Rename: Warm Lead" }));
  expect((container.querySelector('input[aria-invalid]') as HTMLInputElement).value).toBe("Warm Lead");
  act(() => useAppStore.getState().removeSequencerTrack(useAppStore.getState().sequencer.tracks[0].id));
  expect(container.querySelector('input[aria-invalid]')).toBeNull();
});

it("shows renamed melodic sync choices only in Live and excludes the current track", async () => {
  useAppStore.getState().addSequencerTrack();
  const [leader, follower] = useAppStore.getState().sequencer.tracks;
  render(<Suspense fallback={null}><Page workspace /></Suspense>);
  fireEvent.click(await screen.findByRole("button", { name: "Live" }, { timeout: 4000 }));
  const selects = await screen.findAllByRole("combobox", { name: "Sync To" });
  expect(selects).toHaveLength(2);
  const sync = within(selects[1]);
  expect(sync.queryByRole("option", { name: follower.name })).toBeNull();
  act(() => useAppStore.getState().renamePerformanceDevice("tracks", leader.id, "Renamed lead"));
  expect(sync.getByRole("option", { name: "Renamed lead" })).toBeTruthy();
  fireEvent.change(selects[1], { target: { value: leader.id } });
  expect(actionProps.melodicTrackActions.onSequencerTrackSyncTargetChange).toHaveBeenCalledWith(follower.id, leader.id);
});

it.each([true, false])("shares the library save state and indicator (workspace %s)", async workspace => {
  await useAppStore.getState().newPerformanceWorkspace();
  const state = useAppStore.getState();
  useAppStore.setState({ currentPerformanceId: "first", savedPerformanceBaseline: performanceBaseline(state) });
  render(<Suspense fallback={null}><Page workspace={workspace} /></Suspense>);
  const save = await screen.findByRole<HTMLButtonElement>("button", { name: "Save Performance" });
  const marker = () => screen.queryByRole("img", { name: "Unsaved performance changes" });
  expect(save.disabled).toBe(true);
  expect(marker()).toBeNull();
  act(() => state.setCurrentPerformanceMeta("Second take", ""));
  expect(save.disabled).toBe(false);
  expect(marker()?.textContent?.trim()).toBe("*");
  act(() => useAppStore.setState({ sampleUploads: 1 }));
  expect(save.disabled).toBe(true);
  expect(marker()).toBeTruthy();
  act(() => {
    useAppStore.setState({ sampleUploads: 0 });
    state.setCurrentPerformanceMeta(state.performanceName, state.performanceDescription);
  });
  expect(save.disabled).toBe(true);
  expect(marker()).toBeNull();
});

it("requires explicit confirmation before deleting the named performance from Project", async () => {
  deletePerformance.mockClear();
  render(<Suspense fallback={null}><Page workspace /></Suspense>);
  const project = await screen.findByText("Project", { selector: "summary" }, { timeout: 4000 });
  async function requestDelete() {
    fireEvent.click(project);
    fireEvent.click(await within(project.parentElement!).findByRole("button", { name: "Delete" }));
    expect(deletePerformance).not.toHaveBeenCalled();
    return screen.getByRole("dialog", { name: "Test" });
  }
  const dialog = await requestDelete();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(dialog.isConnected).toBe(false);
  const reopened = await requestDelete();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(reopened.isConnected).toBe(false);
  fireEvent.click(within(await requestDelete()).getByRole("button", { name: "Delete" }));
  expect(deletePerformance).toHaveBeenCalledTimes(1);
});
