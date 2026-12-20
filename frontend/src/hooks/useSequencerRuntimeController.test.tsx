import { sequencerTransportSubunitsPerStep } from "../lib/sequencer";
// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import singerFixture from "../../../backend/tests/fixtures/singer/contract.json";
import fixture from "../../../backend/tests/fixtures/performances/arranger_seek.json";
import configFixture from "../../../backend/tests/fixtures/sequencers/arranger_seek.json";
import { LIVE_LAUNCH_GESTURE } from "../lib/livePads";
import { api } from "../api/client";
import { mergedSequencerState } from "../lib/mergedSequencerState";
import { buildPerformanceExportPayload } from "../lib/bundleImportExport";
import { buildSequencerPlaybackRange, buildBackendArpeggiatorConfigs } from "../appOrchestration";
import { arrangementRangeLanes } from "../lib/arrangementRange";
import { useAppStore } from "../store/useAppStore";
import type { SequencerState, SessionSequencerConfigRequest, SessionSequencerStatus } from "../types";
import { useBrowserClockAudioController } from "./useBrowserClockAudioController";
import { useSequencerRuntimeController } from "./useSequencerRuntimeController";
import { addClipLane, openClipEditor } from "../store/clipActions";

vi.mock("./useBrowserClockAudioController");
const noop = () => {};
const config = configFixture as SessionSequencerConfigRequest;
const buildConfig = vi.fn(() => config);
const buildArpeggiators = vi.fn(() => ({ tempo_bpm: 120, arpeggiators: [] }));
const setError = vi.fn();
const audition = vi.fn();
const startSequencer = vi.fn();
const deviceTransport = vi.fn();
let audioParams: Parameters<typeof useBrowserClockAudioController>[0];
const errors = { noActiveRuntimeSession: "Missing runtime", startInstrumentsFirstForSequencer: "Start first",
  noActiveInstrumentSessionForSequencer: "Missing session", failedToStartSequencer: "Start failed",
  failedToSyncSequencerStatus: "Sync failed", failedToUpdateSequencerConfig: "Config failed",
  sessionNotRunningSequencerStopped: "Stopped" };

function status(step: number, running = true): SessionSequencerStatus {
  return { running, current_step: step % 32, cycle: Math.floor(step / 32), step_count: 32,
    transport_subunit: step * sequencerTransportSubunitsPerStep(), tracks: [], controller_tracks: [], arpeggiators: [] } as unknown as SessionSequencerStatus;
}
function setup(playing: boolean, builders?: {
  sequencer: (state?: SequencerState) => SessionSequencerConfigRequest;
  arpeggiators: (state?: SequencerState) => ReturnType<typeof buildBackendArpeggiatorRequest>;
}) {
  useAppStore.getState().setSequencerPlaying(playing);
  const previewGestures = { current: new Map() };
  const workspaceGestures = { current: new Map() };
  return renderHook(() => {
    const store = useAppStore();
    return useSequencerRuntimeController({ ...store, previewGestures, workspaceGestures, activePage: "sequencer",
      sequencer: mergedSequencerState(store.sequencer, store.sequencerRuntime), sequencerConfig: store.sequencer,
      buildBackendSequencerConfig: builders?.sequencer ?? buildConfig, buildBackendArpeggiatorConfig: builders?.arpeggiators ?? buildArpeggiators,
      errors, setSequencerError: setError });
  });
}

function buildBackendArpeggiatorRequest(state = useAppStore.getState().sequencer) {
  return { tempo_bpm: state.timing.tempoBPM, arpeggiators: buildBackendArpeggiatorConfigs(state) };
}

function addStoppedArp(clip = false) {
  useAppStore.setState({ activeSessionState: "idle" });
  const create = useAppStore.getState().addArpeggiator;
  const target = clip ? addClipLane("arpeggiator", create) : create();
  useAppStore.setState({ activeSessionState: "running" });
  return target;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", class { close() {} });
  useAppStore.setState(useAppStore.getInitialState(), true);
  useAppStore.getState().applySequencerConfigSnapshot(fixture.config);
  useAppStore.setState({ activeSessionId: "session", activeSessionState: "running" });
  audition.mockReset().mockResolvedValue({ ...status(0), auditions: {} });
  startSequencer.mockReset().mockImplementation(async (_session, request) => ({ ...status(request.positionStep), arranger_active: request.arrangerActive }));
  deviceTransport.mockReset().mockImplementation(async (_session, request) => ({ ...status(0, request.action === "play"),
    independent_sources: true, arranger_active: !!request.arranger && request.action === "play",
    arrangement_running: request.action === "play", arrangement_transport_subunit: (request.position_step ?? 0) * sequencerTransportSubunitsPerStep() }));
  const client = { audition, startSequencer, deviceTransport, prime: vi.fn().mockResolvedValue(undefined), connect: vi.fn().mockResolvedValue(undefined), stopSequencer: vi.fn().mockResolvedValue(status(0, false)) };
  const browser = { browserClockClientRef: { current: client as unknown as ReturnType<typeof useBrowserClockAudioController>["browserClockClientRef"]["current"] }, browserAudioError: null, browserAudioDiagnostics: null,
    browserAudioStatus: "live" as const, browserAudioTransport: "browser_clock" as const,
    disconnectBrowserAudio: noop, disconnectBrowserClockAudio: noop, displayedSequencerTransportSubunit: 0, readPlaybackTransportSubunit: () => null,
    effectiveAudioOutputMode: "browser_clock" as const, effectiveAudioOutputModeRef: { current: "browser_clock" as const },
    onApplyBrowserClockLatencySettings: noop, reportBrowserAudioConnectionError: noop, resetBrowserAudioState: noop,
    runtimeAudioOutputMode: "browser_clock" as const };
  vi.mocked(useBrowserClockAudioController).mockImplementation(params => { audioParams = params; return { ...browser, displayedSequencer: params.sequencer }; });
  vi.spyOn(api, "seekSessionSequencer").mockImplementation(async (_session, request) => status(request.position_step));
  vi.spyOn(api, "configureSessionSequencer").mockResolvedValue(status(0));
  vi.spyOn(api, "configureSessionArpeggiators").mockResolvedValue({ configuration_generation: 1, arpeggiators: [] });
  setError.mockClear();
  buildConfig.mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it.each([false, true])("sends a range edit with arpeggiators as one live configuration, including preparation failure=%s", async fail => {
  addStoppedArp();
  const arp = useAppStore.getState().sequencer.arpeggiators[0];
  useAppStore.getState().updateArpeggiator(arp.id, { playbackMode: "arranger", padLoopEnabled: true });
  const build = vi.fn((state = useAppStore.getState().sequencer): SessionSequencerConfigRequest => ({ ...config,
    timing: { ...config.timing, tempo_bpm: state.timing.tempoBPM },
    tracks: config.tracks.map((track, index) => ({ ...track, pad_loop_sequence: state.tracks[index]?.padLoopSequence ?? track.pad_loop_sequence })),
    arpeggiators: buildBackendArpeggiatorConfigs(state) }));
  const { result } = setup(false, { sequencer: build, arpeggiators: buildBackendArpeggiatorRequest });
  await act(() => result.current.transportDevice(null, true));
  await act(() => vi.advanceTimersByTimeAsync(100));
  vi.mocked(api.configureSessionSequencer).mockClear();
  vi.mocked(api.configureSessionArpeggiators).mockClear();
  startSequencer.mockClear(); deviceTransport.mockClear();
  if (fail) vi.mocked(api.configureSessionSequencer).mockRejectedValueOnce(new Error("Preparation failed"));
  else vi.mocked(api.configureSessionSequencer).mockResolvedValueOnce(status(0));
  const before = useAppStore.getState();
  const updates = arrangementRangeLanes(before.sequencer).map(lane => ({ id: lane.id, kind: lane.kind,
    rootSequence: [{ type: "pad" as const, padIndex: 0 }, { type: "pad" as const, padIndex: 0 }, { type: "pad" as const, padIndex: 1 }] }));
  act(() => before.applyArrangementRangeEdit(updates));
  const edited = useAppStore.getState().sequencer;
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(api.configureSessionSequencer).toHaveBeenCalledTimes(1);
  expect(api.configureSessionSequencer).toHaveBeenLastCalledWith("session", expect.objectContaining({
    tracks: expect.arrayContaining([expect.objectContaining({ pad_loop_sequence: [0, 0, 1] })]),
    arpeggiators: buildBackendArpeggiatorConfigs(edited) }));
  expect(api.configureSessionArpeggiators).not.toHaveBeenCalled();
  expect(startSequencer).not.toHaveBeenCalled(); expect(deviceTransport).not.toHaveBeenCalled();
  expect(useAppStore.getState().sequencerRuntime.transportSubunit).toBe(before.sequencerRuntime.transportSubunit);
  expect(arrangementRangeLanes(useAppStore.getState().sequencer).map(lane => lane.pattern.rootSequence)).toEqual(updates.map(update => update.rootSequence));
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(api.configureSessionSequencer).toHaveBeenCalledTimes(1);
  if (fail) expect(setError).toHaveBeenCalledWith(expect.stringContaining("Preparation failed"));
  // Once the arranger stops, restoring an earlier arp configuration must still
  // reach independently running devices, even if it matches the last block edit.
  await act(() => result.current.stopSequencerTransport(false));
  vi.mocked(api.configureSessionArpeggiators).mockClear();
  act(() => useAppStore.getState().updateArpeggiator(arp.id, { gateRatio: 0.65 }));
  await act(() => vi.advanceTimersByTimeAsync(100));
  act(() => useAppStore.getState().updateArpeggiator(arp.id, { gateRatio: arp.gateRatio }));
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(api.configureSessionArpeggiators).toHaveBeenCalledTimes(2);
  // Live-mode arp changes still use their dedicated endpoint because they do not
  // increment the authored arrangement revision.
  act(() => useAppStore.getState().updateArpeggiator(arp.id, { playbackMode: "live" }));
  await act(() => vi.advanceTimersByTimeAsync(100));
  vi.mocked(api.configureSessionArpeggiators).mockClear();
  act(() => useAppStore.getState().updateArpeggiator(arp.id, { gateRatio: 0.65 }));
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(api.configureSessionArpeggiators).toHaveBeenCalledTimes(1);
});

it("moves stopped playback locally without starting or contacting the runtime", async () => {
  const { result } = setup(false);
  await act(() => result.current.seekSequencerTransport(24));
  const { sequencerRuntime } = useAppStore.getState();
  expect(sequencerRuntime.transportSubunit).toBe(24 * sequencerTransportSubunitsPerStep());
  expect(sequencerRuntime.isPlaying).toBe(false);
  expect(api.seekSessionSequencer).not.toHaveBeenCalled();
});

it.each([false, true])("seeks to exact fractional clip song bounds when playing=%s", async playing => {
  useAppStore.setState(s => ({ sequencer: { ...s.sequencer, arrangerLoopSelection: null,
    clipArrangement: { version: 1, revision: 0, end: 6 * sequencerTransportSubunitsPerStep(), lanes: [] } } }));
  const { result } = setup(playing);
  await act(() => result.current.seekSequencerTransport(99));
  expect(useAppStore.getState().sequencerRuntime.transportSubunit).toBe(6 * sequencerTransportSubunitsPerStep());
  await act(() => result.current.seekSequencerTransport(2));
  expect(useAppStore.getState().sequencerRuntime.transportSubunit).toBe(2 * sequencerTransportSubunitsPerStep());
});

it("seeks running playback with the newly cleared loop and suppresses its debounced config request", async () => {
  useAppStore.getState().setSequencerArrangerLoopSelection({ startStep: 32, endStep: 40 });
  const { result } = setup(true);
  await act(async () => {
    useAppStore.getState().setSequencerArrangerLoopSelection(null);
    await result.current.seekSequencerTransport(8);
  });
  expect(buildConfig).toHaveBeenLastCalledWith(expect.objectContaining({ arrangerLoopSelection: null }));
  expect(api.seekSessionSequencer).toHaveBeenCalledExactlyOnceWith("session", { config, position_step: 8 });
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(api.configureSessionSequencer).not.toHaveBeenCalled();
  expect(useAppStore.getState().sequencerRuntime.isPlaying).toBe(true);
  expect(useAppStore.getState().sequencerRuntime.transportSubunit).toBe(8 * sequencerTransportSubunitsPerStep());
});

it("ignores an older seek response after a newer click", async () => {
  const responses: Array<(value: SessionSequencerStatus) => void> = [];
  vi.mocked(api.seekSessionSequencer).mockImplementation(() => new Promise(resolve => responses.push(resolve)));
  const { result } = setup(true);
  let first!: Promise<void>;
  let second!: Promise<void>;
  act(() => { first = result.current.seekSequencerTransport(8); second = result.current.seekSequencerTransport(24); });
  await act(async () => { responses[1](status(24)); await second; });
  await act(async () => { responses[0](status(8)); await first; });
  expect(useAppStore.getState().sequencerRuntime.transportSubunit).toBe(24 * sequencerTransportSubunitsPerStep());
});

it("ignores a seek response after Stop", async () => {
  let respond!: (value: SessionSequencerStatus) => void;
  vi.mocked(api.seekSessionSequencer).mockImplementation(() => new Promise(resolve => { respond = resolve; }));
  const { result } = setup(true);
  let seek!: Promise<void>;
  act(() => { seek = result.current.seekSequencerTransport(24); });
  await act(() => result.current.stopSequencerTransport(false));
  await act(async () => { respond(status(24)); await seek; });
  expect(useAppStore.getState().sequencerRuntime.isPlaying).toBe(false);
});


it("cancels a launch that is still preparing without sending a stale audition", async () => {
  let prepared!: (value: SessionSequencerStatus) => void;
  vi.mocked(api.configureSessionSequencer).mockImplementationOnce(() => new Promise(resolve => { prepared = resolve; }));
  const { result } = setup(true);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  let start!: Promise<void>;
  act(() => { start = result.current.auditionDevice(id, { type: "pad", padIndex: 1 }); });
  await act(() => result.current.auditionDevice(id, "cancel"));
  await act(async () => { prepared(status(0)); await start; });
  expect(audition).toHaveBeenCalledExactlyOnceWith("session", { action: "cancel", track_ids: [id] });
  expect(useAppStore.getState().performanceAuditions).toEqual({});
});

it("ignores audition responses from a replaced performance workspace", async () => {
  let respond!: (value: SessionSequencerStatus) => void;
  audition.mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
  const { result } = setup(true);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  let start!: Promise<void>;
  await act(async () => { start = result.current.auditionDevice(id, { type: "pad", padIndex: 1 }); await Promise.resolve(); });
  act(() => { useAppStore.setState(state => ({ performanceWorkspaceGeneration: state.performanceWorkspaceGeneration + 1 })); });
  await act(async () => { respond({ ...status(24), auditions: { [id]: { active: true, queued: null } } }); await start; });
  expect(useAppStore.getState().performanceAuditions).toEqual({});
  expect(useAppStore.getState().sequencerRuntime.transportSubunit).not.toBe(24 * sequencerTransportSubunitsPerStep());
});

it("releases a momentary gesture during preparation and suppresses its late launch", async () => {
  let prepared!: (value: SessionSequencerStatus) => void;
  vi.mocked(api.configureSessionSequencer).mockImplementationOnce(() => new Promise(resolve => { prepared = resolve; }));
  const { result } = setup(true);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  let start!: Promise<void>;
  act(() => { start = result.current.auditionDevice(id, { action: "preview_start", gestureId: "hold", item: { type: "pad", padIndex: 1 } }); });
  await act(() => result.current.auditionDevice(id, { action: "preview_end", gestureId: "hold" }));
  await act(async () => { prepared(status(0)); await start; });
  expect(audition).toHaveBeenCalledExactlyOnceWith("session", { action: "preview_end", gesture_id: "hold", revision: 2, track_ids: [id] });
});

it("transport stop cancels a prepared preview and its later release cannot resume a lane", async () => {
  let prepared!: (value: SessionSequencerStatus) => void;
  vi.mocked(api.configureSessionSequencer).mockImplementationOnce(() => new Promise(resolve => { prepared = resolve; }));
  const { result } = setup(true);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  let start!: Promise<void>;
  act(() => { start = result.current.auditionDevice(id, { action: "preview_start", gestureId: "hold", item: { type: "pad", padIndex: 1 } }); });
  await act(() => result.current.stopSequencerTransport(false));
  await act(async () => { prepared(status(0)); await start; });
  await act(() => result.current.auditionDevice(id, { action: "preview_end", gestureId: "hold" }));
  expect(audition).not.toHaveBeenCalled();
});

it("keeps Device Play in effect when a cold preview's buffered markers and status arrive late", async () => {
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  deviceTransport.mockResolvedValueOnce({ ...status(0), source_transport_revision: 1, auditions: {} });
  await act(() => result.current.transportDevice(id, true));
  const stopped = { kind: "stopped" as const, target_frame: 48000, target_frame_offset: 0, payload: {} };
  act(() => {
    audioParams.applyBrowserClockTransportEventsRef.current([
      { ...stopped, kind: "step", payload: { ...status(0), previous_step: 0,
        auditions: { [id]: { active: true, queued: null, preview_source_running: false } } } }, stopped
    ]);
    audioParams.applySequencerStatusRef.current(status(0, false));
  });
  expect(useAppStore.getState().sequencerRuntime.isPlaying).toBe(true);
  expect(useAppStore.getState().performanceAuditions).toEqual({});
  act(() => audioParams.applyBrowserClockTransportEventsRef.current([{ ...stopped, payload: { source_transport_revision: 1 } }]));
  expect(useAppStore.getState().sequencerRuntime.isPlaying).toBe(false);
});

it("keeps the stopped song cursor through preview status and audible clock updates, then resumes there", async () => {
  const { result } = setup(false);
  await act(() => result.current.seekSequencerTransport(8));
  audition.mockResolvedValueOnce({ ...status(16), arranger_active: false, auditions: {} });
  const id = useAppStore.getState().sequencer.tracks[0].id;
  await act(() => result.current.auditionDevice(id, { action: "preview_start", gestureId: "hold", item: { type: "pad", padIndex: 1 } }));
  expect(useAppStore.getState().sequencerRuntime).toMatchObject({
    isPlaying: true, arrangerActive: false, transportSubunit: 16 * sequencerTransportSubunitsPerStep(), arrangerTransportSubunit: 8 * sequencerTransportSubunitsPerStep()
  });
  act(() => audioParams.applyBrowserClockTransportEventsRef.current([{
    kind: "step", target_frame: 48000, target_frame_offset: 0, payload: { ...status(24), previous_step: 16, arranger_active: false }
  }]));
  expect(useAppStore.getState().sequencerRuntime).toMatchObject({
    transportSubunit: 24 * sequencerTransportSubunitsPerStep(), arrangerTransportSubunit: 8 * sequencerTransportSubunitsPerStep(), arrangerActive: false
  });
  await act(() => result.current.transportDevice(null, true));
  expect(buildConfig).toHaveBeenLastCalledWith(useAppStore.getState().sequencer, "runtime", true);
  expect(deviceTransport).toHaveBeenCalledWith("session", expect.objectContaining({ position_step: 8, arranger: true }), expect.any(Function));
  expect(useAppStore.getState().sequencerRuntime.arrangerActive).toBe(true);
});

it("compiles temporary workspace items without changing authored song order", async () => {
  const { result } = setup(false);
  const track = useAppStore.getState().sequencer.tracks[0];
  const original = structuredClone(track.padLoopPattern);
  await act(() => result.current.auditionDevice(track.id, { action: "workspace_start", gestureId: "workspace", items: [{ type: "pad", padIndex: 1 }, { type: "pause", lengthBeats: 2 }] }));
  expect(audition).toHaveBeenCalledWith("session", expect.objectContaining({ action: "workspace_start", sequence: [1, -2], track_ids: [track.id] }));
  expect(useAppStore.getState().sequencer.tracks[0].padLoopPattern).toEqual(original);
  await act(() => result.current.auditionDevice(track.id, { action: "workspace_end", gestureId: "workspace" }));
  expect(audition).toHaveBeenLastCalledWith("session", expect.objectContaining({ action: "workspace_end", revision: 2 }));
});

it("resumes the exact workspace sequence after a temporary pattern audition", async () => {
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  await act(() => result.current.auditionDevice(id, { action: "workspace_start", gestureId: "editor",
    items: [{ type: "pad", padIndex: 3 }, { type: "pause", lengthBeats: 2 }] }));
  await act(() => result.current.auditionDevice(id, { action: "workspace_start", gestureId: "generator",
    temporary: true, items: [{ type: "pad", padIndex: 1 }] }));
  await act(() => result.current.auditionDevice(id, { action: "workspace_end", gestureId: "generator", resumePrevious: true }));
  expect(audition).toHaveBeenLastCalledWith("session", expect.objectContaining({
    action: "workspace_start", gesture_id: "editor", sequence: [3, -2], revision: 3 }));
});

it("cancels workspace preparation without allowing a late launch", async () => {
  let prepared!: (value: SessionSequencerStatus) => void;
  vi.mocked(api.configureSessionSequencer).mockImplementationOnce(() => new Promise(resolve => { prepared = resolve; }));
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  let start!: Promise<void>;
  act(() => { start = result.current.auditionDevice(id, { action: "workspace_start", gestureId: "workspace", items: [{ type: "pad", padIndex: 0 }] }); });
  await act(() => result.current.auditionDevice(id, { action: "workspace_end", gestureId: "workspace" }));
  await act(async () => { prepared(status(0)); await start; });
  expect(audition).toHaveBeenCalledExactlyOnceWith("session", expect.objectContaining({ action: "workspace_end", revision: 2 }));
});

it("keeps speaker commands independent from workspace updates and ends all drummer rows together", async () => {
  useAppStore.getState().addDrummerSequencerTrack();
  const { result } = setup(false);
  const track = useAppStore.getState().sequencer.drummerTracks[0];
  const start = { action: "workspace_start" as const, gestureId: "workspace", items: [{ type: "pad" as const, padIndex: 0 }] };
  await act(() => result.current.auditionDevice(track.id, start));
  await act(() => result.current.auditionDevice(track.id, { action: "preview_start", gestureId: "speaker", item: { type: "pad", padIndex: 1 } }));
  await act(() => result.current.auditionDevice(track.id, { ...start, items: [{ type: "pad", padIndex: 2 }] }));
  await act(() => result.current.auditionDevice(track.id, { action: "preview_end", gestureId: "speaker" }));
  expect(audition.mock.calls.map(call => call[1].action)).toEqual(["workspace_start", "preview_start", "workspace_start", "preview_end"]);
  expect(audition.mock.calls.every(call => call[1].track_ids.length === track.rows.length)).toBe(true);
  expect(audition.mock.calls.map(call => call[1].revision)).toEqual([1, 2, 2, 3]);
});

it("retains a playing workspace after failed preparation and can still stop it", async () => {
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  const command = { action: "workspace_start" as const, gestureId: "workspace", items: [{ type: "pad" as const, padIndex: 0 }] };
  await act(() => result.current.auditionDevice(id, command));
  vi.mocked(api.configureSessionSequencer).mockRejectedValueOnce(new Error("Preparation failed"));
  await act(async () => { await expect(result.current.auditionDevice(id, { ...command, items: [{ type: "pad", padIndex: 1 }] })).rejects.toThrow("Preparation failed"); });
  expect(audition).toHaveBeenCalledTimes(1);
  expect(setError).toHaveBeenLastCalledWith("Preparation failed");
  await act(() => result.current.auditionDevice(id, { action: "workspace_end", gestureId: "workspace" }));
  expect(audition).toHaveBeenLastCalledWith("session", expect.objectContaining({ action: "workspace_end", revision: 3 }));
});

it("advances workspace highlighting only from audible markers, not render-ahead acknowledgments", async () => {
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  const initial = { active: true, queued: null, workspace_gesture: "workspace", workspace_active: true, workspace_sequence: [0, 1], workspace_position: 1 };
  audition.mockResolvedValueOnce({ ...status(0), auditions: { [id]: initial } });
  await act(() => result.current.auditionDevice(id, { action: "workspace_start", gestureId: "workspace", items: [{ type: "pad", padIndex: 0 }, { type: "pad", padIndex: 1 }] }));
  expect(useAppStore.getState().performanceAuditions[id].workspace_position).toBeNull();
  const emit = (value: typeof initial) => act(() => audioParams.applyBrowserClockTransportEventsRef.current([{
    kind: "step", target_frame: 48000, target_frame_offset: 0, payload: { ...status(0), previous_step: 0, auditions: { [id]: value } }
  }]));
  emit(initial);
  expect(useAppStore.getState().performanceAuditions[id].workspace_position).toBe(1);
  const replacement = { ...initial, workspace_sequence: [1, 0], workspace_position: 0 };
  audition.mockResolvedValueOnce({ ...status(0), auditions: { [id]: replacement } });
  await act(() => result.current.auditionDevice(id, { action: "workspace_start", gestureId: "workspace", items: [{ type: "pad", padIndex: 1 }, { type: "pad", padIndex: 0 }] }));
  expect(useAppStore.getState().performanceAuditions[id]).toMatchObject({ workspace_position: 1, workspace_sequence: [0, 1] });
  emit(replacement);
  expect(useAppStore.getState().performanceAuditions[id]).toMatchObject({ workspace_position: 0, workspace_sequence: [1, 0] });
});

it.each([4, 8])("launches above released workspace revisions from status and preparation (%i)", async revision => {
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  act(() => audioParams.applySequencerStatusRef.current({ ...status(0), workspace_revisions: { [id]: 6 } }));
  vi.mocked(api.configureSessionSequencer).mockResolvedValueOnce({ ...status(0), workspace_revisions: { [id]: revision } });
  await act(() => result.current.auditionDevice(id, {
    action: "workspace_start", gestureId: LIVE_LAUNCH_GESTURE, items: [{ type: "pad", padIndex: 0 }]
  }));
  expect(audition).toHaveBeenCalledWith("session", expect.objectContaining({ revision: Math.max(6, revision) + 1 }));
});

it("keeps the accepted Live queue while earlier PCM plays, without preparing each pad again", async () => {
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  const command = { action: "workspace_start" as const, gestureId: LIVE_LAUNCH_GESTURE };
  const first = { active: true, queued: null, workspace_gesture: LIVE_LAUNCH_GESTURE, workspace_revision: 1,
    workspace_active: true, workspace_sequence: [1], workspace_position: 0 };
  const next = { ...first, workspace_revision: 2, workspace_queued: true, workspace_pending_sequence: [2] };
  audition.mockResolvedValueOnce({ ...status(0), auditions: { [id]: first } });
  await act(() => result.current.auditionDevice(id, { ...command, items: [{ type: "pad", padIndex: 1 }] }));
  audition.mockResolvedValueOnce({ ...status(0), auditions: { [id]: next } });
  await act(() => result.current.auditionDevice(id, { ...command, items: [{ type: "pad", padIndex: 2 }] }));
  expect(api.configureSessionSequencer).toHaveBeenCalledTimes(1);

  const emit = (value: typeof first) => act(() => audioParams.applyBrowserClockTransportEventsRef.current([{
    kind: "step", target_frame: 48000, target_frame_offset: 0, payload: { ...status(0), previous_step: 0, auditions: { [id]: value } }
  }]));
  emit(first);
  expect(useAppStore.getState().performanceAuditions[id]).toMatchObject({ workspace_sequence: [1], workspace_pending_sequence: [2] });
  emit({ ...first, workspace_revision: 2, workspace_sequence: [2] });
  expect(useAppStore.getState().performanceAuditions[id].workspace_pending_sequence).toBeUndefined();
});

it.each(["transport", "performance"])("cancels workspace preparation on %s changes without late restoration", async reason => {
  let prepared!: (value: SessionSequencerStatus) => void;
  vi.mocked(api.configureSessionSequencer).mockImplementationOnce(() => new Promise(resolve => { prepared = resolve; }));
  const { result } = setup(true);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  let start!: Promise<void>;
  act(() => { start = result.current.auditionDevice(id, { action: "workspace_start", gestureId: "workspace", items: [{ type: "pad", padIndex: 0 }] }); });
  if (reason === "transport") await act(() => result.current.stopSequencerTransport(false));
  else act(() => { useAppStore.setState(state => ({ performanceWorkspaceGeneration: state.performanceWorkspaceGeneration + 1 })); });
  await act(async () => { prepared(status(0)); await start; });
  await act(() => result.current.auditionDevice(id, { action: "workspace_end", gestureId: "workspace" }));
  expect(audition).not.toHaveBeenCalled();
});


it.each(["controller", "arpeggiator"])("targets %s workspaces and preserves authored definitions", async kind => {
  if (kind === "controller") useAppStore.getState().addControllerSequencer();
  else addStoppedArp();
  const { result } = setup(false);
  const device = kind === "controller" ? useAppStore.getState().sequencer.controllerSequencers[0] : useAppStore.getState().sequencer.arpeggiators[0];
  const before = structuredClone(device.padLoopPattern);
  await act(() => result.current.auditionDevice(device.id, { action: "workspace_start", gestureId: "workspace", items: [{ type: "pad", padIndex: 0 }, { type: "pause", lengthBeats: 1 }] }));
  expect(audition).toHaveBeenCalledWith("session", expect.objectContaining({ sequence: [0, -1], ...(kind === "controller" ? { track_ids: [device.id] } : { arpeggiator_id: device.id }) }));
  expect(device.padLoopPattern).toEqual(before);
  await act(() => result.current.auditionDevice(device.id, { action: "workspace_end", gestureId: "workspace" }));
});

it.each(["workspace_start", "preview_start"] as const)("rejects prepared arpeggiator %s after a mode change", async action => {
  addStoppedArp();
  let prepared!: (value: SessionSequencerStatus) => void;
  vi.mocked(api.configureSessionSequencer).mockImplementationOnce(() => new Promise(resolve => { prepared = resolve; }));
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.arpeggiators[0].id;
  let start!: Promise<void>;
  act(() => { start = result.current.auditionDevice(id, action === "workspace_start"
    ? { action, gestureId: "pending", items: [{ type: "pad", padIndex: 0 }] }
    : { action, gestureId: "pending", item: { type: "pad", padIndex: 0 } }); });
  act(() => useAppStore.setState(state => ({ sequencer: { ...state.sequencer, arpeggiators: state.sequencer.arpeggiators.map(arp => ({ ...arp, playbackMode: "live" })) } })));
  await act(async () => { prepared(status(0)); await start; });
  expect(audition).not.toHaveBeenCalled();
});

it("sends the selected song start to the renderer only for Stop", async () => {
  const { result } = setup(false);
  act(() => useAppStore.getState().setSequencerArrangerLoopSelection({ startStep: 8, endStep: 16 }));
  await act(() => result.current.transportDevice(null, false));
  expect(deviceTransport.mock.lastCall?.[1]).not.toHaveProperty("reset_position_subunit");
  await act(() => result.current.transportDevice(null, false, true));
  expect(deviceTransport.mock.lastCall?.[1]).toMatchObject({ arranger: true, action: "stop", reset_position_subunit: 8 * sequencerTransportSubunitsPerStep() });
});

it("starts independent device transport with shared song bounds", async () => {
  const { result } = setup(false);
  await act(() => result.current.transportDevice(useAppStore.getState().sequencer.tracks[0].id, true));
  expect(buildConfig).toHaveBeenLastCalledWith(useAppStore.getState().sequencer, "runtime", true);
  expect(deviceTransport).toHaveBeenLastCalledWith("session", expect.objectContaining({ track_ids: [useAppStore.getState().sequencer.tracks[0].id] }), expect.any(Function));
});

it("uses explicit device Play after arranger Play/Stop without changing authored enablement", async () => {
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  const authored = useAppStore.getState().sequencer;
  const saved = useAppStore.getState().buildSequencerConfigSnapshot();
  await act(() => result.current.transportDevice(null, true));
  await act(() => result.current.transportDevice(null, false));
  await act(() => result.current.transportDevice(id, true));
  expect(deviceTransport.mock.calls.map(([, request]) => request.action)).toEqual(["play", "stop", "play"]);
  expect(deviceTransport).toHaveBeenLastCalledWith("session", expect.objectContaining({ track_ids: [id], action: "play", config }), expect.any(Function));
  expect(useAppStore.getState().sequencer).toBe(authored);
  expect(useAppStore.getState().sequencerRuntime.arrangerActive).toBe(false);
  expect(startSequencer).not.toHaveBeenCalled();
  const after = useAppStore.getState().buildSequencerConfigSnapshot();
  expect(after).toEqual(saved);
  const exported = buildPerformanceExportPayload({ snapshot: after, selectedPatches: [], performanceName: "Test", performanceDescription: "" });
  expect(JSON.stringify(exported.payload)).not.toMatch(/independentSources|arrangementPlaybackSubunit|pending_starts|source_origin/);
});

it("continues device Play when starting the engine replaces the stopped rack session", async () => {
  useAppStore.setState({ activeSessionState: "compiled" });
  const startSession = vi.fn(async () => {
    useAppStore.setState({ activeSessionId: null, activeSessionState: "idle" });
    await Promise.resolve();
    useAppStore.setState({ activeSessionId: "new-session", activeSessionState: "running" });
  });
  useAppStore.setState({ startSession });
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  await act(() => result.current.transportDevice(id, true));
  expect(startSession).toHaveBeenCalledOnce();
  expect(deviceTransport).toHaveBeenCalledWith("new-session", expect.objectContaining({ track_ids: [id], action: "play" }), expect.any(Function));
});

it("plays the editing pad in Manual pads mode without changing saved pad selection", async () => {
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  act(() => {
    useAppStore.getState().setSequencerTrackPadLoopEnabled(id, false);
    useAppStore.getState().selectSequencerEditingPad(id, 3);
  });
  const original = useAppStore.getState().sequencer.tracks[0].activePad;
  await act(() => result.current.transportDevice(id, true));
  expect(deviceTransport).toHaveBeenLastCalledWith("session", expect.objectContaining({ pad_index: 3 }), expect.any(Function));
  expect(useAppStore.getState().sequencer.tracks[0].activePad).toBe(original);
});

it("serializes backing-device starts and batches every drummer row", async () => {
  useAppStore.getState().addDrummerSequencerTrack();
  const { result } = setup(false);
  const store = useAppStore.getState();
  const melody = store.sequencer.tracks[0].id;
  const drummer = store.sequencer.drummerTracks[0];
  await act(async () => { await Promise.all([result.current.transportDevice(melody, true), result.current.transportDevice(drummer.id, true)]); });
  expect(deviceTransport).toHaveBeenCalledTimes(2);
  expect(deviceTransport.mock.calls[1][1].track_ids).toEqual(drummer.rows.map(row => `drumrow:${drummer.id}:${row.id}`));
});

it("Stop bypasses pending Play and ignores its late acknowledgment", async () => {
  const { result } = setup(false);
  const id = useAppStore.getState().sequencer.tracks[0].id;
  let resolve!: (value: SessionSequencerStatus) => void;
  deviceTransport.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  let play!: Promise<void>;
  await act(async () => { play = result.current.transportDevice(id, true); await Promise.resolve(); });
  await act(() => result.current.transportDevice(id, false));
  expect(deviceTransport.mock.calls[1][1].action).toBe("stop");
  await act(async () => { resolve(status(16)); await play; });
  expect(useAppStore.getState().sequencerRuntime.isPlaying).toBe(false);
});

it.each([true, false])("follows audible markers through a live bass clip loop and seek (independent sources: %s)", async independent => {
  const unit = sequencerTransportSubunitsPerStep();
  useAppStore.setState(s => ({ sequencer: { ...s.sequencer, arrangerLoopSelection: null,
    clipArrangement: { version: 1, revision: 0, end: 896 * unit, lanes: [] } } }));
  const { result } = setup(true);
  const song = (step: number) => ({
    ...status(independent ? 900 + step : step), arranger_active: true, independent_sources: independent,
    ...(independent ? { arrangement_running: true, arrangement_transport_subunit: step * unit } : {})
  });
  const audible = (step: number, kind: "step" | "pad_switches" = "step") => {
    act(() => audioParams.applyBrowserClockTransportEventsRef.current([{
      kind, target_frame: 48000, target_frame_offset: 0,
      payload: { ...song(step), previous_step: step - 1, switches: [] }
    }]));
  };
  const expectPosition = (step: number) => {
    const runtime = useAppStore.getState().sequencerRuntime;
    expect(runtime.arrangerTransportSubunit).toBe(step * unit);
    if (independent) expect(runtime.arrangementPlaybackSubunit).toBe(step * unit);
  };
  audible(32);
  let respond!: (value: SessionSequencerStatus) => void;
  vi.mocked(api.seekSessionSequencer).mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
  let seek!: Promise<void>;
  act(() => {
    useAppStore.getState().setSequencerArrangerLoopSelection({ startStep: 128, endStep: 256 });
    seek = result.current.seekSequencerTransport(128);
  });
  expectPosition(32);
  audible(33);
  await act(async () => { respond(song(128)); await seek; });
  expectPosition(33);
  audible(34);
  expectPosition(34);
  audible(128, "pad_switches");
  expectPosition(128);
  audible(255);
  act(() => audioParams.applySequencerStatusRef.current(song(129)));
  expectPosition(255);
  audible(128);
  expectPosition(128);
  vi.mocked(api.seekSessionSequencer).mockRejectedValueOnce(new Error("Preparation failed"));
  await act(() => result.current.seekSequencerTransport(224));
  expectPosition(128);
  expect(setError).toHaveBeenCalledWith("Preparation failed");
});

it("uses the song marker for the arranger cursor and retains it during independent playback", async () => {
  setup(true);
  const start = { ...status(100), independent_sources: true,
    arranger_active: true, arrangement_running: true, arrangement_transport_subunit: 8 * sequencerTransportSubunitsPerStep() };
  const before = useAppStore.getState().sequencerRuntime;
  act(() => audioParams.applySequencerStatusRef.current(start));
  expect(useAppStore.getState().sequencerRuntime.arrangerTransportSubunit).toBe(before.arrangerTransportSubunit ?? before.transportSubunit);
  act(() => audioParams.applyBrowserClockTransportEventsRef.current([{
    kind: "step", target_frame: 48000, target_frame_offset: 0, payload: { ...start, previous_step: 3 }
  }]));
  expect(useAppStore.getState().sequencerRuntime.arrangerTransportSubunit).toBe(8 * sequencerTransportSubunitsPerStep());
  act(() => audioParams.applySequencerStatusRef.current({ ...status(101), independent_sources: true,
    arranger_active: false, arrangement_running: false, arrangement_transport_subunit: 9 * sequencerTransportSubunitsPerStep() }));
  act(() => audioParams.applySequencerStatusRef.current({ ...status(110), independent_sources: true,
    arranger_active: false, arrangement_running: true, arrangement_transport_subunit: 16 * sequencerTransportSubunitsPerStep() }));
  expect(useAppStore.getState().sequencerRuntime.arrangerTransportSubunit).toBe(9 * sequencerTransportSubunitsPerStep());
  expect(useAppStore.getState().sequencerRuntime.transportSubunit).toBe(110 * sequencerTransportSubunitsPerStep());
});

it("applies song-loop toggles during playback without seeking or restarting", async () => {
  const build = (state = useAppStore.getState().sequencer) => ({ ...config, ...buildSequencerPlaybackRange(state, "runtime", true) });
  const { result } = setup(false, { sequencer: build, arpeggiators: buildBackendArpeggiatorRequest });
  await act(() => result.current.transportDevice(null, true));
  await act(() => vi.advanceTimersByTimeAsync(100));
  startSequencer.mockClear(); deviceTransport.mockClear();
  for (const enabled of [true, false]) {
    vi.mocked(api.configureSessionSequencer).mockClear();
    const before = useAppStore.getState().sequencerRuntime;
    act(() => useAppStore.getState().setSequencerArrangerSongLoopEnabled(enabled));
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(api.configureSessionSequencer).toHaveBeenCalledExactlyOnceWith("session", expect.objectContaining({ playback_loop: enabled }));
    expect(useAppStore.getState().sequencerRuntime).toEqual(before);
    expect(api.seekSessionSequencer).not.toHaveBeenCalled();
    expect(startSequencer).not.toHaveBeenCalled();
    expect(deviceTransport).not.toHaveBeenCalled();
  }
});

function mockInstrumentLifecycle() {
  const start = vi.fn(async () => { useAppStore.setState({ activeSessionId: "composer-session", activeSessionState: "running" }); });
  const stop = vi.fn(async () => { useAppStore.setState({ activeSessionState: "idle" }); });
  useAppStore.setState({ startSession: start, stopSession: stop });
  return { start, stop };
}

it("stops instruments started by composer Play, including after repeated Play", async () => {
  useAppStore.setState({ activeSessionId: null, activeSessionState: "idle" });
  const { start, stop } = mockInstrumentLifecycle();
  const { result } = setup(false);
  await act(() => result.current.transportDevice(null, true));
  await act(() => result.current.transportDevice(null, true));
  await act(() => result.current.transportDevice(null, false));
  expect(start).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(1);
});

it("leaves pre-existing instruments running on composer Stop", async () => {
  const { start, stop } = mockInstrumentLifecycle();
  const { result } = setup(false);
  await act(() => result.current.transportDevice(null, true));
  await act(() => result.current.transportDevice(null, false));
  expect(start).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
});

it("does not stop instruments manually restarted after composer startup", async () => {
  useAppStore.setState({ activeSessionId: null, activeSessionState: "idle" });
  const { stop } = mockInstrumentLifecycle();
  const { result } = setup(false);
  await act(() => result.current.transportDevice(null, true));
  act(() => useAppStore.setState({ activeSessionState: "idle" }));
  act(() => useAppStore.setState({ activeSessionState: "running" }));
  await act(() => result.current.transportDevice(null, false));
  expect(stop).not.toHaveBeenCalled();
});

it("stops an engine whose startup completes after composer Stop", async () => {
  useAppStore.setState({ activeSessionId: null, activeSessionState: "idle" });
  const { start, stop } = mockInstrumentLifecycle();
  let finish!: () => void;
  start.mockImplementationOnce(() => new Promise<void>(resolve => { finish = () => {
    useAppStore.setState({ activeSessionId: "composer-session", activeSessionState: "running" }); resolve();
  }; }));
  const { result } = setup(false);
  let play!: Promise<void>;
  let stopping!: Promise<void>;
  await act(async () => { play = result.current.transportDevice(null, true); await Promise.resolve(); });
  await act(async () => { stopping = result.current.transportDevice(null, false); await Promise.resolve(); });
  await act(async () => { finish(); await Promise.all([play, stopping]); });
  expect(stop).toHaveBeenCalledTimes(1);
  expect(deviceTransport.mock.calls.every(([, request]) => request.action === "stop")).toBe(true);
});

it("waits for engine shutdown before playing an edited song again", async () => {
  useAppStore.setState({ activeSessionId: null, activeSessionState: "idle" });
  const { start, stop } = mockInstrumentLifecycle();
  let finishStop!: () => void;
  stop.mockImplementationOnce(() => new Promise<void>(resolve => { finishStop = () => {
    useAppStore.setState({ activeSessionState: "compiled" });
    resolve();
  }; }));
  const { result } = setup(false);
  await act(() => result.current.transportDevice(null, true));
  let stopping!: Promise<void>, restarting!: Promise<void>;
  await act(async () => { stopping = result.current.transportDevice(null, false); });
  expect(stop).toHaveBeenCalledOnce();
  deviceTransport.mockClear();
  start.mockImplementationOnce(async () => {
    useAppStore.setState({ activeSessionId: "replacement", activeSessionState: "running" });
  });
  await act(async () => { restarting = result.current.transportDevice(null, true); });
  expect(deviceTransport).not.toHaveBeenCalled();
  // The session event can reach React before the Stop response arrives.
  act(() => useAppStore.setState({ activeSessionState: "compiled" }));
  await act(async () => { finishStop(); await Promise.all([stopping, restarting]); });
  expect(deviceTransport).toHaveBeenCalledExactlyOnceWith("replacement", expect.objectContaining({ action: "play", arranger: true }), expect.any(Function));
});

it("waits for an in-flight song Stop before starting clip audition instruments", async () => {
  useAppStore.setState(s => ({ activeSessionId: null, activeSessionState: "idle", sequencer: { ...s.sequencer,
    clipArrangement: { version: 1, revision: 0, end: 322560, lanes: [] },
    pianoRolls: s.sequencer.pianoRolls.map(p => ({ ...p, enabled: false })), midiControllers: [] } }));
  openClipEditor(addClipLane("sequencer", useAppStore.getState().addSequencerTrack)!);
  const draft = useAppStore.getState().clipDrafts[useAppStore.getState().clipEditingKey!];
  const { start, stop } = mockInstrumentLifecycle();
  let finishStop!: () => void;
  stop.mockImplementationOnce(() => new Promise<void>(resolve => { finishStop = () => {
    useAppStore.setState({ activeSessionState: "idle" }); resolve();
  }; }));
  const { result } = setup(false);
  await act(() => result.current.transportDevice(null, true));
  let stopping!: Promise<void>, editing!: Promise<void>;
  await act(async () => { stopping = result.current.transportDevice(null, false); await Promise.resolve(); });
  expect(stop).toHaveBeenCalledOnce();
  await act(async () => {
    useAppStore.setState({ clipAuditionDraft: draft });
    editing = result.current.auditionDevice(draft.target.laneId, { action: "workspace_start", gestureId: "edit", clipDraft: draft });
    await Promise.resolve();
  });
  expect(audition).not.toHaveBeenCalled();
  await act(async () => { finishStop(); await Promise.all([stopping, editing]); });
  expect(start).toHaveBeenCalledTimes(2);
  expect(audition).toHaveBeenCalledExactlyOnceWith("composer-session", expect.objectContaining({ action: "workspace_start" }));
  expect(useAppStore.getState().activeSessionState).toBe("running");
});

it("keeps a disabled arpeggiator's clip audition clock running until Stop edit", async () => {
  useAppStore.setState(s => ({ sequencer: { ...s.sequencer, tracks: [], drummerTracks: [], scoreTracks: [], controllerSequencers: [], arpeggiators: [],
    clipArrangement: { version: 1, revision: 0, end: 322560, lanes: [] } } }));
  openClipEditor(addStoppedArp(true)!);
  const draft = useAppStore.getState().clipDrafts[useAppStore.getState().clipEditingKey!], id = draft.target.laneId;
  useAppStore.setState(s => ({ clipAuditionDraft: draft,
    sequencer: { ...s.sequencer, arpeggiators: s.sequencer.arpeggiators.map(a => ({ ...a, enabled: false })) } }));
  audition.mockResolvedValueOnce({ ...status(12), arranger_active: false,
    auditions: { [id]: { active: true, queued: null, workspace_active: true, workspace_sequence: [1] } },
    arpeggiators: [{ arpeggiator_id: id, enabled: false, input_channel: 6, target_channel: 1, held_notes: [60, 64, 67],
      active_note: 64, step_index: 2, last_velocity: 100, active_pad: 1, state: "playing" }] });
  const { result } = setup(false, {
    sequencer: state => ({ ...config, arpeggiators: buildBackendArpeggiatorRequest(state).arpeggiators }),
    arpeggiators: buildBackendArpeggiatorRequest
  });
  await act(() => result.current.auditionDevice(id, { action: "workspace_start", gestureId: "edit", clipDraft: draft }));
  await act(() => vi.advanceTimersByTimeAsync(100));
  // The 80 ms rack-start timer holds only the saved pad. It must not replace the audition config.
  const configured = vi.mocked(api.configureSessionSequencer).mock.lastCall?.[1].arpeggiators?.find(arp => arp.arpeggiator_id === id);
  expect(configured?.pads).toHaveLength(2);
  expect(configured?.audition_schedule).toBeDefined();
  expect(api.configureSessionArpeggiators).not.toHaveBeenCalled();
  expect(useAppStore.getState().sequencerRuntime.isPlaying).toBe(true);
  expect(useAppStore.getState().performanceAuditions[id]?.workspace_active).toBe(true);
  // Runtime audition status also protects legacy workspace/preview clocks.
  act(() => useAppStore.setState({ clipAuditionDraft: null }));
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(useAppStore.getState().sequencerRuntime.isPlaying).toBe(true);
  audition.mockResolvedValueOnce({ ...status(12, false), auditions: {} });
  await act(() => result.current.auditionDevice(id, { action: "workspace_end", gestureId: "edit" }));
  expect(useAppStore.getState().sequencerRuntime.isPlaying).toBe(false);
});

it.each([false, true])("retains a pending clip audition across stopped-session replacement (reload=%s)", async reload => {
  useAppStore.setState(s => ({ activeSessionState: "idle", sequencer: { ...s.sequencer,
    clipArrangement: { version: 1, revision: 0, end: 322560, lanes: [] } } }));
  addClipLane("sequencer", useAppStore.getState().addSequencerTrack);
  const { result } = setup(false);
  if (reload) act(() => useAppStore.getState().applySequencerConfigSnapshot(useAppStore.getState().buildSequencerConfigSnapshot()));
  const lane = useAppStore.getState().sequencer.clipArrangement!.lanes[0];
  const draft = { baseRevision: 0, target: { laneId: lane.id, clipId: lane.clips[0].id, path: [lane.clips[0].children[0].id], pass: 0 }, definition: lane.definitions[0] };
  let finish!: () => void;
  useAppStore.setState({ startSession: vi.fn(() => {
    useAppStore.setState({ activeSessionId: "replacement", activeSessionState: "running" });
    return new Promise<void>(resolve => { finish = resolve; });
  }), clipAuditionDraft: draft });
  let play!: Promise<void>;
  await act(async () => {
    play = result.current.auditionDevice(lane.id, { action: "workspace_start", gestureId: "edit", clipDraft: draft });
    await Promise.resolve();
  });
  await act(async () => { finish(); await play; });
  expect(api.configureSessionSequencer).toHaveBeenCalledWith("replacement", expect.anything());
  expect(audition).toHaveBeenCalledExactlyOnceWith("replacement", expect.objectContaining({ action: "workspace_start" }));
});

it("resynchronizes on an observer gap, retries a failed baseline and resets on reconnect", async () => {
  const sockets: Observer[] = [];
  class Observer {
    static OPEN = 1;
    readyState = 1;
    send = vi.fn();
    close = vi.fn();
    onopen!: () => void;
    onmessage!: (event: { data: string }) => void;
    onclose!: () => void;
    constructor() { sockets.push(this); }
    event(sequence: number) { this.onmessage({ data: JSON.stringify({ sequence, type: "status", payload: {} }) }); }
  }
  vi.stubGlobal("WebSocket", Observer);
  const refresh = vi.fn().mockResolvedValue(undefined).mockRejectedValueOnce(new Error("offline"));
  vi.spyOn(api, "getMixer").mockResolvedValue({ mixer: useAppStore.getState().mixer, revision: 1,
    automation: { revision: 1, controls: [] } });
  useAppStore.setState({ refreshPerformanceControllers: refresh });
  setup(false);
  const first = sockets[0];
  await act(async () => first.onopen());
  expect(refresh).toHaveBeenCalledExactlyOnceWith("session");
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(refresh).toHaveBeenCalledTimes(2);
  await act(async () => { first.event(1); first.event(2); first.event(4); first.event(5); });
  expect(refresh).toHaveBeenCalledTimes(3);
  act(() => first.onclose());
  await act(() => vi.advanceTimersByTimeAsync(500));
  await act(async () => { sockets[1].onopen(); sockets[1].event(1); first.event(8); });
  expect(refresh).toHaveBeenCalledTimes(4);
  expect(api.getMixer).toHaveBeenCalledTimes(4);
});

it("sends Pause separately and keeps a composer-started engine until Stop", async () => {
  useAppStore.setState({ activeSessionId: null, activeSessionState: "idle" });
  const { start, stop } = mockInstrumentLifecycle();
  const { result } = setup(false);
  await act(() => result.current.transportDevice(null, true));
  await act(() => result.current.transportDevice(null, false, false));
  expect(deviceTransport.mock.lastCall?.[1]).toMatchObject({ action: "pause", arranger: true });
  expect(stop).not.toHaveBeenCalled();
  await act(() => result.current.transportDevice(null, true));
  expect(start).toHaveBeenCalledTimes(1);
  await act(() => result.current.transportDevice(null, false, true));
  expect(stop).toHaveBeenCalledTimes(1);
});

it("prepares a newly requested vocal variation even when Live already prepared the song", async () => {
  useAppStore.setState({ activeSessionState: "idle" });
  const doc = structuredClone(singerFixture.config);
  useAppStore.getState().applySequencerConfigSnapshot({
    ...doc, sequencer: { ...doc.sequencer, clipArrangement: structuredClone(singerFixture.clip) }
  });
  const lane = useAppStore.getState().sequencer.clipArrangement!.lanes[0];
  const verse = lane.definitions[0];
  const variation = { ...structuredClone(verse), id: "unused" };
  lane.definitions.push(variation);
  useAppStore.setState({ activeSessionState: "running" });
  const { result } = setup(false);
  const launch = (patternId: string) => act(() => result.current.auditionDevice(lane.id, {
    action: "workspace_start", gestureId: LIVE_LAUNCH_GESTURE, patternId,
  }));
  await launch(verse.id);
  await launch(variation.id);
  expect(api.configureSessionSequencer).toHaveBeenCalledTimes(2);
  expect(audition).toHaveBeenLastCalledWith("session", expect.objectContaining({ sequence: [1] }));
});
