import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { useArrangementEdits } from "../lib/clipArranger/editSession";
import { useClipResolution } from "../lib/clipArranger/draftResolution";
import { arrangementHistoryStep, cancelArrangementEdits, saveArrangementEdits, stageArrangement } from "./arrangementEdits";
import { buildPersistedAppStateSnapshot } from "./appStoreModel";
import { hasPerformanceChanges } from "./performanceChanges";
import { useAppStore } from "./useAppStore";

const state = useAppStore.getState;
const dirty = () => hasPerformanceChanges(state());
const item = { id: "project", name: "Midnight Groove", folder: "Songs", description: "", updated_at: "2026-12-05", created_at: "2026-12-05" };
const project = () => ({ ...item, config: state().buildSequencerConfigSnapshot() });

beforeEach(async () => {
  vi.useFakeTimers();
  useAppStore.setState(useAppStore.getInitialState(), true);
  await state().newPerformanceWorkspace();
  state().setCurrentPerformanceMeta(item.name, "");
  useAppStore.setState({ pendingPerformanceFolder: item.folder });
  vi.spyOn(api, "listPerformances").mockResolvedValue([item]);
  vi.spyOn(api, "createPerformance").mockImplementation(async payload => ({ ...item, ...payload }));
  vi.spyOn(api, "updatePerformance").mockImplementation(async (_, payload) => ({ ...project(), ...payload }));
});
afterEach(() => {
  cancelArrangementEdits();
  vi.restoreAllMocks();
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("keeps pending changes through a working-copy save and compares applied edits across undo and redo", async () => {
  expect(dirty()).toBe(true);
  expect(await state().saveCurrentPerformance()).toBe(true);
  const original = state().sequencer.clipArrangement!;
  stageArrangement({ ...original, end: original.end * 2, revision: original.revision + 1 });
  const session = useArrangementEdits.getState().session;
  expect(dirty()).toBe(false);
  state().setSequencerBpm(114);
  expect(dirty()).toBe(true);
  expect(await state().saveCurrentPerformance()).toBe(true);
  expect(vi.mocked(api.updatePerformance).mock.calls[0][1].config!.sequencer.clipArrangement).toEqual(original);
  expect(useClipResolution.getState().pending).toBeNull();
  expect(useArrangementEdits.getState().session).toBe(session);
  expect(dirty()).toBe(false);
  saveArrangementEdits();
  expect(dirty()).toBe(true);
  arrangementHistoryStep(false);
  expect(dirty()).toBe(false);
  arrangementHistoryStep(true);
  expect(dirty()).toBe(true);
});

it("ignores playback and canceled drafts, and tracks folder, engine and metadata changes", async () => {
  vi.spyOn(api, "getPerformance").mockResolvedValue(project());
  useAppStore.setState({ performances: [item] });
  await state().loadPerformance(item.id);
  expect(dirty()).toBe(false);
  state().syncSequencerTransportRuntime({ isPlaying: true, playhead: 3 });
  const model = state().sequencer.clipArrangement!;
  stageArrangement({ ...model, end: model.end * 2 });
  cancelArrangementEdits();
  expect(dirty()).toBe(false);
  useAppStore.setState({ pendingPerformanceFolder: "Live" });
  expect(dirty()).toBe(true);
  useAppStore.setState({ pendingPerformanceFolder: "Songs" });
  expect(dirty()).toBe(false);
  state().setCurrentPerformanceMeta("  Midnight Groove  ", "edited");
  expect(dirty()).toBe(true);
  state().setCurrentPerformanceMeta(item.name, "");
  expect(dirty()).toBe(false);
  useAppStore.setState({ engineConfig: { ...state().engineConfig, ksmps: 16 } });
  expect(dirty()).toBe(true);
});

it("retains changes on failure and edits made while a save is in flight", async () => {
  await state().saveCurrentPerformance();
  state().setSequencerBpm(100);
  vi.mocked(api.updatePerformance).mockRejectedValueOnce(new Error("offline"));
  expect(await state().saveCurrentPerformance()).toBe(false);
  expect(dirty()).toBe(true);
  const saving = state().saveCurrentPerformance();
  state().setCurrentPerformanceMeta("Second take", "changed");
  state().setSequencerBpm(130);
  expect(await saving).toBe(true);
  expect(state().performanceName).toBe("Second take");
  expect(dirty()).toBe(true);
  state().setCurrentPerformanceMeta(item.name, "");
  expect(dirty()).toBe(true);
  state().setSequencerBpm(100);
  expect(dirty()).toBe(false);
});

it("compares checkpoints to the working copy and keeps a separate version save dirty", async () => {
  const saved = project();
  vi.spyOn(api, "listPatches").mockResolvedValue([]);
  vi.spyOn(api, "getPerformance").mockResolvedValue(saved);
  vi.spyOn(api, "saveVersion").mockResolvedValue({ id: "v", performance_id: item.id, label: "Take", parent_id: null, created_at: item.created_at });
  expect(await state().savePerformanceVersion("Take")).toBe(true);
  expect(dirty()).toBe(false);
  state().setSequencerBpm(96);
  expect(await state().savePerformanceVersion("Another")).toBe(true);
  expect(dirty()).toBe(true);
  vi.spyOn(api, "loadVersion").mockResolvedValue(project());
  await state().loadPerformance(item.id, undefined, "v");
  expect(dirty()).toBe(true);
  state().setSequencerBpm(saved.config.sequencer.tempoBPM ?? 120);
  expect(dirty()).toBe(false);
});

it.each([false, true])("compares recovery with the saved library content (edited %s)", async edited => {
  state().addSequencerTrack();
  state().addDrummerSequencerTrack();
  state().setSequencerTrackStepNote(state().sequencer.tracks[0].id, 0, 68);
  await state().saveCurrentPerformance();
  vi.spyOn(api, "getPerformance").mockResolvedValue(project());
  if (edited) state().setSequencerBpm(101);
  const recovery = buildPersistedAppStateSnapshot(state());
  vi.spyOn(api, "listPatches").mockResolvedValue([]);
  vi.spyOn(api, "listOpcodes").mockResolvedValue([]);
  vi.spyOn(api, "listMidiInputs").mockResolvedValue([]);
  vi.spyOn(api, "getAppState").mockResolvedValue({ state: recovery, updated_at: item.updated_at });
  useAppStore.setState(useAppStore.getInitialState(), true);
  await state().loadBootstrap();
  expect(state().currentPerformanceId).toBe(item.id);
  expect(dirty()).toBe(edited);
});

it("tracks authored pad and mixer edits, leaving editor selection independent", async () => {
  state().addSequencerTrack();
  const track = state().sequencer.tracks[0];
  state().setMixerStrip("$master", { gainDb: -3 });
  await state().saveCurrentPerformance();
  state().selectSequencerEditingPad(track.id, 2);
  expect(dirty()).toBe(false);
  state().setMixerStrip("$master", { gainDb: -6 });
  expect(dirty()).toBe(true);
  state().setMixerStrip("$master", { gainDb: -3 });
  expect(dirty()).toBe(false);
  state().setSequencerTrackStepNote(track.id, 0, 72);
  expect(dirty()).toBe(true);
});

it("clears unsaved changes when mixer MIDI edits are reverted, retaining explicit live clears", async () => {
  state().setAudioGraph({ ...state().audioGraph, routes: [
    { id: "wet", kind: "send", sourceId: "one", targetId: "fx", sourcePort: "left", targetPort: "left",
      sourceStage: "strip", targetStage: "input" },
  ] });
  await state().saveCurrentPerformance();
  state().setMixerMidiChannel(8);
  expect(dirty()).toBe(true);
  state().setMixerMidiChannel(16);
  expect(dirty()).toBe(false);
  state().setMixerStrip("$master", { gainCC: 0, balanceCC: 22 });
  expect(dirty()).toBe(true);
  state().setMixerStrip("$master", { gainCC: null, balanceCC: null });
  expect(dirty()).toBe(false);
  state().setMixerSend(["wet"], { gainCC: 21 });
  expect(dirty()).toBe(true);
  state().setMixerSend(["wet"], { gainCC: null });
  expect(dirty()).toBe(false);
  expect(state().mixer.sends.wet.gainCC).toBeNull();
  expect(state().buildSequencerConfigSnapshot().mixer?.sends.wet).not.toHaveProperty("gainCC");
});

it("compares instance settings while ignoring runtime launch queues", async () => {
  state().addSequencerTrack();
  await state().saveCurrentPerformance();
  const sequencer = state().sequencer;
  useAppStore.setState({ sequencer: { ...sequencer, tracks: sequencer.tracks.map(t => ({ ...t, queuedPad: 3, queuedEnabled: true })) } });
  expect(dirty()).toBe(false);
  const rack = [{ id: "voice", patchId: "synth", midiChannel: 1, level: 10, effectSourceIds: [], effectRoutes: [] }];
  useAppStore.setState({ sequencerInstruments: rack });
  expect(dirty()).toBe(true);
  vi.spyOn(api, "getPatch").mockResolvedValue({ ...state().currentPatch, id: "synth", created_at: "", updated_at: "" });
  expect(await state().saveCurrentPerformance()).toBe(true);
  useAppStore.setState({ sequencerInstruments: [{ ...rack[0], performanceControllerValues: { cutoff: 0.5 } }] });
  expect(dirty()).toBe(true);
  useAppStore.setState({ sequencerInstruments: [{ ...rack[0], performanceControllerValues: {} }] });
  expect(dirty()).toBe(false);
});
