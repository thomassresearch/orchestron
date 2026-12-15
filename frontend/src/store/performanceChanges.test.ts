import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "../api/client";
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

it("keeps the loaded revision and the edited working copy when another writer saves", async () => {
  vi.spyOn(api, "getPerformance").mockResolvedValue(project());
  await state().loadPerformance(item.id);
  vi.mocked(api.listPerformances).mockResolvedValue([{ ...item, updated_at: "2026-12-08" }]);
  await state().refreshPerformances();
  state().setCurrentPerformanceMeta("Edited title", "");
  vi.mocked(api.updatePerformance).mockRejectedValue(new ApiError(409, "Conflict", "changed"));
  expect(await state().saveCurrentPerformance()).toBe(false);
  expect(api.updatePerformance).toHaveBeenCalledWith(item.id, expect.objectContaining({ expected_updated_at: item.updated_at }));
  expect(state().performanceName).toBe("Edited title");
  expect(state().error).toMatch(/Clone/);
  expect(dirty()).toBe(true);
  expect(buildPersistedAppStateSnapshot(state()).currentPerformanceUpdatedAt).toBe(item.updated_at);
});

it.each([true, false])("does not adopt a newer library revision on recovery (legacy %s)", async legacy => {
  await state().saveCurrentPerformance();
  const recovery = buildPersistedAppStateSnapshot(state());
  if (legacy) delete recovery.currentPerformanceUpdatedAt;
  vi.spyOn(api, "listPatches").mockResolvedValue([]);
  vi.spyOn(api, "listOpcodes").mockResolvedValue([]);
  vi.spyOn(api, "listMidiInputs").mockResolvedValue([]);
  vi.spyOn(api, "getPerformance").mockResolvedValue({ ...project(), updated_at: "2026-12-08" });
  vi.spyOn(api, "getAppState").mockResolvedValue({ state: recovery, updated_at: "2026-12-10" });
  useAppStore.setState(useAppStore.getInitialState(), true);
  await state().loadBootstrap();
  vi.mocked(api.updatePerformance).mockRejectedValue(new ApiError(409, "Conflict", "changed"));
  expect(await state().saveCurrentPerformance()).toBe(false);
  if (legacy) expect(api.updatePerformance).not.toHaveBeenCalled();
  else expect(api.updatePerformance).toHaveBeenCalledWith(item.id, expect.objectContaining({ expected_updated_at: item.updated_at }));
  expect(state().error).toMatch(/Clone/);
});

it("retains the saved ID and revision after a failed list refresh", async () => {
  vi.mocked(api.listPerformances).mockRejectedValueOnce(new Error("503"));
  expect(await state().saveCurrentPerformance()).toBe(true);
  expect(state().currentPerformanceId).toBe(item.id);
  expect(state().performances).toMatchObject([{ id: item.id }]);
  expect(state().error).toMatch(/refresh/);
  vi.mocked(api.updatePerformance).mockResolvedValue({ ...project(), updated_at: "2026-12-10" });
  expect(await state().saveCurrentPerformance()).toBe(true);
  expect(api.createPerformance).toHaveBeenCalledTimes(1);
  expect(api.updatePerformance).toHaveBeenCalledWith(item.id, expect.objectContaining({ expected_updated_at: item.updated_at }));
  expect(state().currentPerformanceUpdatedAt).toBe("2026-12-10");
});

it("saves the current tempo to recovery during playback without stopping the transport", async () => {
  const save = vi.spyOn(api, "saveAppState").mockResolvedValue(undefined);
  useAppStore.setState({ hasLoadedBootstrap: true });
  await state().saveCurrentPerformance();
  state().syncSequencerTransportRuntime({ isPlaying: true, playhead: 3 });
  state().setSequencerBpm(137);
  expect(await state().saveCurrentPerformance()).toBe(true);
  expect(state().sequencerRuntime.isPlaying).toBe(true);
  expect(save.mock.calls[save.mock.calls.length - 1][0].sequencer.timing.tempoBPM).toBe(137);
  expect(dirty()).toBe(false);
});

it("warns about a pending recovery separately and retries with the newest edit", async () => {
  const save = vi.spyOn(api, "saveAppState").mockRejectedValueOnce(new Error("503")).mockResolvedValue(undefined);
  useAppStore.setState({ hasLoadedBootstrap: true });
  expect(await state().saveCurrentPerformance()).toBe(true);
  expect(state().error).toMatch(/recovery is pending/);
  state().setSequencerBpm(165);
  await vi.advanceTimersByTimeAsync(1000);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1][0].sequencer.timing.tempoBPM).toBe(165);
  expect(state().error).toBeNull();
});

it("builds the recovery snapshot just once for a burst of fader changes", async () => {
  const save = vi.spyOn(api, "saveAppState").mockResolvedValue(undefined);
  useAppStore.setState({ hasLoadedBootstrap: true });
  await vi.advanceTimersByTimeAsync(500);
  save.mockClear();
  const history = state().arrangerHistory;
  const clone = vi.spyOn(globalThis, "structuredClone");
  const historyClones = () => clone.mock.calls.filter(([arg]) => arg === history).length;
  for (let i = 0; i < 100; i++) state().setMixerStrip("$master", { gainDb: -0.1 * i });
  expect(historyClones()).toBe(0);
  expect(save).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(historyClones()).toBe(1);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][0].mixer?.strips.$master.gainDb).toBeCloseTo(-9.9);
});

it("clones a stale working copy without keeping the old version base, even if the catalog is offline", async () => {
  useAppStore.setState({ currentPerformanceId: "other", currentVersionId: "other-version",
    currentPerformanceUpdatedAt: null, pendingPerformanceFolder: "Songs" });
  vi.mocked(api.listPerformances).mockRejectedValueOnce(new Error("offline"));
  const generation = state().performanceWorkspaceGeneration;
  expect(await state().saveCurrentPerformance({ cloneName: "Midnight (copy)" })).toBe(true);
  const payload = vi.mocked(api.createPerformance).mock.calls[0][0];
  expect(payload).toMatchObject({ name: "Midnight (copy)", folder: "Songs" });
  expect(payload.config).not.toHaveProperty("versionBase");
  expect(state()).toMatchObject({ currentPerformanceId: item.id, currentVersionId: null,
    currentPerformanceUpdatedAt: item.updated_at, performanceWorkspaceGeneration: generation + 1 });
  expect(state().error).toMatch(/Saved to the library/);
  expect(dirty()).toBe(false);
  state().setSequencerBpm(88);
  await state().saveCurrentPerformance();
  expect(api.updatePerformance).toHaveBeenCalledWith(item.id, expect.objectContaining({ expected_updated_at: item.updated_at }));
});
