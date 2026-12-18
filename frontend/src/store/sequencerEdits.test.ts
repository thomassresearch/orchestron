import { addScoreTrack } from "./scoreActions";
import { beforeEach, describe, expect, it } from "vitest";
import { mergedSequencerState } from "../lib/mergedSequencerState";
import { useAppStore } from "./useAppStore";
import { consumeSequencerEnablementCommands } from "./sequencerEdits";
import type { SessionSequencerConfigRequest } from "../types";
import { capturePersistWatchState, shouldDeferSequencerPersistence } from "./appStoreModel";

describe("authored configuration and sounding pads", () => {
  beforeEach(() => useAppStore.setState(useAppStore.getInitialState(), true));

  it.each([false, true])("copies only the edited note path (playing=%s)", playing => {
    const store = useAppStore.getState();
    store.addSequencerTrack();
    store.addDrummerSequencerTrack();
    store.addControllerSequencer();
    const id = useAppStore.getState().sequencer.tracks[0].id;
    store.selectSequencerEditingPad(id, 2);
    if (playing) store.syncSequencerRuntime({ isPlaying: true, playhead: 7,
      tracks: [{ trackId: id, activePad: 1, enabled: true, queuedPad: 3 }] });
    const before = useAppStore.getState();
    const snapshot = structuredClone(before.sequencer);
    store.setSequencerTrackStepNote(id, 0, 77);
    const after = useAppStore.getState();
    expect(before.sequencer).toEqual(snapshot);
    expect(after.sequencer.tracks[1]).toBe(before.sequencer.tracks[1]);
    for (const kind of ["scoreTracks", "drummerTracks", "controllerSequencers", "arpeggiators"] as const) {
      expect(after.sequencer[kind]).toBe(before.sequencer[kind]);
    }
    expect(after.sequencerRuntime).toBe(before.sequencerRuntime);
    before.sequencer.tracks[0].pads.forEach((pad, index) => {
      if (index !== 2) expect(after.sequencer.tracks[0].pads[index]).toBe(pad);
    });
    expect(after.sequencer.tracks[0].pads[2].steps[1]).toBe(before.sequencer.tracks[0].pads[2].steps[1]);
    expect(after.sequencerEditRevision).toBe(before.sequencerEditRevision + 1);
    store.setSequencerTrackStepNote(id, 0, 77);
    expect(useAppStore.getState().sequencer).toBe(after.sequencer);
    expect(useAppStore.getState().sequencerRuntime).toBe(after.sequencerRuntime);
    expect(useAppStore.getState().sequencerEditRevision).toBe(after.sequencerEditRevision);
  });

  it("retains hidden cells, shares untouched rows and skips invalid or unchanged edits", () => {
    const actions = useAppStore.getState();
    actions.addDrummerSequencerTrack();
    const before = useAppStore.getState().sequencer;
    const notes = before.tracks[0], drums = before.drummerTracks[0], row = drums.rows[0];
    for (const index of [-1, 0.5, NaN, 128]) {
      actions.setSequencerTrackStepVelocity(notes.id, index, 52);
      actions.setDrummerSequencerCellRatchets(drums.id, row.id, index, 3, 70);
    }
    actions.setDrummerSequencerCellRatchets(drums.id, "missing", 0, 3, 70);
    actions.setSequencerTrackStepNote("missing", 0, 67);
    expect(useAppStore.getState().sequencer).toBe(before);
    actions.setSequencerTrackStepVelocity(notes.id, 127, 52);
    actions.setDrummerSequencerCellRatchets(drums.id, row.id, 127, 3, 70);
    const updated = useAppStore.getState().sequencer;
    const pad = updated.drummerTracks[0].pads[drums.activePad];
    expect(pad.rows[0].steps[127]).toMatchObject({ ratchets: 3, ratchetEndVelocity: 70 });
    expect(pad.rows[0].steps[0]).toBe(drums.pads[drums.activePad].rows[0].steps[0]);
    expect(pad.rows[1]).toBe(drums.pads[drums.activePad].rows[1]);
    expect(updated.drummerTracks[0].pads[1]).toBe(drums.pads[1]);
    expect(updated.tracks[0].pads[notes.activePad].steps[127].velocity).toBe(52);
    actions.setSequencerTrackStepVelocity(notes.id, 127, 52);
    actions.setDrummerSequencerCellRatchets(drums.id, row.id, 127, 3, 70);
    expect(useAppStore.getState().sequencer).toBe(updated);
  });

  it("transposes hidden notes in one pad, copies their settings, and preserves other pads and playback", () => {
    const state = useAppStore.getState;
    const actions = state();
    const track = () => state().sequencer.tracks[0];
    const { id } = track();
    actions.selectSequencerEditingPad(id, 2);
    actions.syncSequencerRuntime({ isPlaying: true, tracks: [{ trackId: id, activePad: 3, queuedPad: 5 }] });
    const runtime = state().sequencerRuntime;
    actions.setSequencerTrackStepCount(id, 1);
    actions.setSequencerTrackMode(id, "dorian");
    actions.setSequencerTrackScale(id, "C", "neutral");
    expect(track().pads[2].mode).toBe("dorian");
    actions.setSequencerTrackScale(id, "C", "major");
    actions.setSequencerTrackStepNote(id, 0, 60);
    actions.setSequencerTrackStepNote(id, 127, 64);
    actions.setSequencerTrackStepVelocity(id, 127, 55);
    actions.setSequencerTrackStepTimingOffset(id, 127, -20);
    const original = track();
    const initial = structuredClone(original);
    actions.transposeSequencerTrackPadInScale(id, 2, 1);
    expect(track().pads[2].steps[127]).toMatchObject({ note: 65, velocity: 55, timingOffsetPercent: -20 });
    actions.copySequencerTrackPad(id, 2, 4);
    actions.transposeSequencerTrackPadDiatonic(id, 4, 1);
    expect(track().pads[4]).toMatchObject({ scaleRoot: "D", mode: "ionian", lengthBeats: 1 });
    expect(track().pads[4].steps[127]).toMatchObject({ note: 67, velocity: 55 });
    expect(track().pads[2].steps[0].note).toBe(62);
    expect(track().pads[4].steps[0].note).toBe(64);
    actions.clearSequencerTrackSteps(id);
    expect(track().pads[2].steps[127].note).toBeNull();
    expect(track().pads[4].steps[127].note).toBe(67);
    expect(original).toEqual(initial);
    expect(state().sequencerRuntime).toBe(runtime);
    for (const index of [0, 1, 3, 5, 6, 7]) expect(track().pads[index]).toBe(original.pads[index]);
  });

  it("clears only the displayed drum cells without interpreting step count as beats", () => {
    const state = useAppStore.getState;
    const s = state();
    s.addDrummerSequencerTrack();
    const track = () => state().sequencer.drummerTracks[0];
    const { id, rows } = track();
    s.selectSequencerEditingPad(id, 2);
    s.setDrummerSequencerTrackStepsPerBeat(id, 6);
    s.setDrummerSequencerTrackStepCount(id, 3);
    s.toggleDrummerSequencerCell(id, rows[0].id, 17, true);
    s.setDrummerSequencerCellRatchets(id, rows[0].id, 17, 3, 77);
    const before = track();
    expect(before.pads[2]).toMatchObject({ lengthBeats: 3, stepCount: 18 });
    s.copyDrummerSequencerPad(id, 2, 4);
    s.clearDrummerSequencerTrackSteps(id);
    expect(track().pads[2]).toMatchObject({ lengthBeats: 3, stepCount: 18 });
    expect(track().pads[2].rows[0].steps[17].active).toBe(false);
    expect(track().pads[4]).toEqual(before.pads[2]);
    expect(track().pads[4].rows[0].steps[17]).toMatchObject({ active: true, ratchets: 3, ratchetEndVelocity: 77 });
    for (const i of [0, 1, 3, 5, 6, 7]) expect(track().pads[i]).toBe(before.pads[i]);
  });

  it("ignores invalid pad edits instead of changing the first or last pad", () => {
    const state = useAppStore.getState;
    const s = state(), id = s.sequencer.tracks[0].id;
    s.addDrummerSequencerTrack();
    s.addControllerSequencer();
    const drums = state().sequencer.drummerTracks[0].id, cc = state().sequencer.controllerSequencers[0].id;
    s.setSequencerTrackStepNote(id, 0, 60);
    const before = state().sequencer;
    for (const index of [-1, 1.5, 8, NaN]) {
      s.copyDrummerSequencerPad(drums, 3, index);
      s.copyDrummerSequencerPad(drums, index, 3);
      s.copyControllerSequencerPad(cc, 3, index);
      s.copyControllerSequencerPad(cc, index, 3);
      s.copySequencerTrackPad(id, 0, index);
      s.copySequencerTrackPad(id, index, 3);
      s.transposeSequencerTrackPadInScale(id, index, 1);
      s.transposeSequencerTrackPadDiatonic(id, index, -1);
    }
    expect(state().sequencer).toBe(before);
  });

  it("keeps partial transport acknowledgments across ticks and clears queues on stop", () => {
    const actions = useAppStore.getState();
    addScoreTrack("Score");
    actions.addDrummerSequencerTrack();
    const authored = useAppStore.getState().sequencer;
    const note = authored.tracks[0], score = authored.scoreTracks[0], drum = authored.drummerTracks[0];
    const update = ({ id }: { id: string }) => ({ trackId: id, activePad: 2, queuedPad: 5, queuedEnabled: true,
      localStep: 18, stepCount: 16, padLoopPosition: 1 });
    actions.syncSequencerRuntime({ isPlaying: true, tracks: [update(note), update(score)], drummerTracks: [update(drum)] });
    actions.syncSequencerRuntime({ isPlaying: true, tracks: [{ trackId: score.id, enabled: true }] });
    const runtime = useAppStore.getState().sequencerRuntime;
    expect(runtime.trackLocalStepById).toMatchObject({ [note.id]: 2, [score.id]: 2 });
    expect(runtime.drummerTrackLocalStepById[drum.id]).toBe(2);
    for (const entry of [runtime.trackStateById[note.id], runtime.trackStateById[score.id], runtime.drummerStateById[drum.id]]) {
      expect(entry).toMatchObject({ activePad: 2, queuedPad: 5, queuedEnabled: true, padLoopPosition: 1 });
      expect(entry).not.toHaveProperty("steps");
    }
    actions.syncSequencerRuntime({ isPlaying: false });
    const stopped = useAppStore.getState().sequencerRuntime;
    for (const entry of [stopped.trackStateById[note.id], stopped.trackStateById[score.id], stopped.drummerStateById[drum.id]]) {
      expect(entry).toMatchObject({ activePad: 2, queuedPad: null, queuedEnabled: null, padLoopPosition: null });
    }
    expect(useAppStore.getState().sequencer).toBe(authored);
  });

  it("keeps playback, queue acknowledgments, enablement and controller status out of authorship", () => {
    useAppStore.getState().addControllerSequencer();
    const before = useAppStore.getState();
    const trackId = before.sequencer.tracks[0].id;
    const controllerSequencerId = before.sequencer.controllerSequencers[0].id;
    for (let tick = 0; tick < 1000; tick++) {
      useAppStore.getState().syncSequencerRuntime({ isPlaying: true, playhead: tick % 16, cycle: tick,
        tracks: [{ trackId, activePad: tick % 8, queuedPad: (tick + 1) % 8, enabled: tick % 2 === 0, padLoopPosition: tick % 4 }] });
      useAppStore.getState().syncControllerSequencerRuntime([{ controllerSequencerId,
        activePad: tick % 8, queuedPad: null, enabled: tick % 2 === 0, padLoopPosition: tick % 3,
        runtimePadStartSubunit: tick * 840 }]);
    }
    expect(useAppStore.getState().sequencer).toBe(before.sequencer);
    expect(useAppStore.getState().sequencerEditRevision).toBe(before.sequencerEditRevision);
  });

  it("edits the selected note pad while preserving the saved starting pad and transport", () => {
    const original = useAppStore.getState().sequencer.tracks[0];
    useAppStore.getState().selectSequencerEditingPad(original.id, 2);
    useAppStore.getState().syncSequencerRuntime({ isPlaying: true, playhead: 7, cycle: 2,
      tracks: [{ trackId: original.id, activePad: 2, enabled: true, queuedPad: 3 }] });
    const revision = useAppStore.getState().sequencerEditRevision;
    useAppStore.getState().setSequencerTrackStepNote(original.id, 0, 77);
    const state = useAppStore.getState();
    const track = state.sequencer.tracks[0];
    expect(track.activePad).toBe(original.activePad);
    expect(track.pads[0]).toEqual(original.pads[0]);
    expect(track.pads[2].steps[0].note).toBe(77);
    expect(state.sequencerEditRevision).toBe(revision + 1);
    const view = mergedSequencerState(state.sequencer, state.sequencerRuntime);
    expect(view).toMatchObject({ isPlaying: true, playhead: 7, cycle: 2 });
    expect(view.tracks[0]).toMatchObject({ activePad: 2, queuedPad: 3 });
    expect(view.tracks[0].steps).toBe(track.pads[2].steps);
    expect(state.buildSequencerConfigSnapshot().sequencer.tracks[0].activePad).toBe(original.activePad);
  });

  it("edits controller curves and observes arpeggiator arrangement additions", () => {
    useAppStore.getState().addControllerSequencer();
    const controller = useAppStore.getState().sequencer.controllerSequencers[0];
    useAppStore.getState().selectSequencerEditingPad(controller.id, 3);
    useAppStore.getState().syncControllerSequencerRuntime([{ controllerSequencerId: controller.id, activePad: 3 }]);
    const revision = useAppStore.getState().sequencerEditRevision;
    const point = controller.pads[3].keypoints[0];
    useAppStore.getState().setControllerSequencerKeypointValue(controller.id, point.id, 71);
    expect(useAppStore.getState().sequencer.controllerSequencers[0].pads[3].keypoints[0].value).toBe(71);
    expect(useAppStore.getState().sequencer.controllerSequencers[0].pads[0]).toEqual(controller.pads[0]);
    expect(useAppStore.getState().sequencerEditRevision).toBe(revision + 1);
    useAppStore.getState().renamePerformanceDevice("controllerSequencers", controller.id, "Renamed");
    useAppStore.getState().addArpeggiator();
    expect(useAppStore.getState().sequencerEditRevision).toBe(revision + 2);
  });

  it("discards playback overlays when the engine session is replaced", () => {
    useAppStore.setState({ activeSessionId: "old" });
    const track = useAppStore.getState().sequencer.tracks[0];
    useAppStore.getState().syncSequencerRuntime({ isPlaying: true, playhead: 12,
      tracks: [{ trackId: track.id, activePad: 5, queuedPad: 6, enabled: true }] });
    const authored = useAppStore.getState().sequencer;
    useAppStore.setState({ activeSessionId: "new" });
    const state = useAppStore.getState();
    expect(state.sequencer).toBe(authored);
    expect(state.sequencerRuntime.isPlaying).toBe(false);
    expect(state.sequencerRuntime.trackStateById).toEqual({});
    expect(mergedSequencerState(state.sequencer, state.sequencerRuntime).tracks[0].activePad).toBe(track.activePad);
  });

  it("consumes queued enablement on dispatch so later edits cannot replay it", () => {
    const id = useAppStore.getState().sequencer.tracks[0].id;
    useAppStore.getState().syncSequencerRuntime({ isPlaying: true, tracks: [{ trackId: id, enabled: false }] });
    useAppStore.getState().setSequencerTrackEnabled(id, true, true);
    const revision = useAppStore.getState().sequencerEditRevision;
    consumeSequencerEnablementCommands(useAppStore.setState, useAppStore.getState,
      { tracks: [{ track_id: id, queued_enabled: true }] } as SessionSequencerConfigRequest);
    let state = useAppStore.getState();
    expect(state.sequencer.tracks[0]).toMatchObject({ enabled: true, queuedEnabled: null });
    expect(mergedSequencerState(state.sequencer, state.sequencerRuntime).tracks[0]).toMatchObject({ enabled: false, queuedEnabled: true });
    expect(state.sequencerEditRevision).toBe(revision);
    state.syncSequencerRuntime({ isPlaying: true, tracks: [{ trackId: id, enabled: false, queuedEnabled: null }] });
    useAppStore.getState().setSequencerTrackEnabled(id, true, true);
    state = useAppStore.getState();
    expect(state.sequencerEditRevision).toBe(revision + 1);
  });

  it("preserves sequencer autosave deferral during playback and saves on stop or other changes", () => {
    const before = capturePersistWatchState(useAppStore.getState());
    useAppStore.getState().setSequencerBpm(137);
    const edited = capturePersistWatchState(useAppStore.getState());
    expect(shouldDeferSequencerPersistence(edited, before, true)).toBe(true);
    expect(shouldDeferSequencerPersistence(edited, before, false)).toBe(false);
    expect(shouldDeferSequencerPersistence({ ...edited, performanceName: "Renamed performance" }, before, true)).toBe(false);
  });

  it("defers incoming rack values until stop without deferring routing or settings changes", () => {
    const before = { ...capturePersistWatchState(useAppStore.getState()), sequencerInstruments: [{
      id: "bass", patchId: "patch", midiChannel: 1, level: 10, effectSourceIds: [], effectRoutes: [],
      performanceControllerValues: { tone: 100 }, performanceControllerMidiCCs: { tone: 1 }
    }] };
    const current = { ...before, sequencerInstruments: [{ ...before.sequencerInstruments[0],
      performanceControllerValues: { tone: 200 }, performanceControllerMidiCCs: { tone: 1 }
    }] };
    expect(shouldDeferSequencerPersistence(current, before, true)).toBe(true);
    expect(shouldDeferSequencerPersistence(current, before, false)).toBe(false);
    expect(shouldDeferSequencerPersistence({ ...current, guiLanguage: "german" }, before, true)).toBe(false);
    expect(shouldDeferSequencerPersistence({ ...current, sequencerInstruments: [{ ...current.sequencerInstruments[0],
      performanceControllerMidiCCs: { tone: 2 }
    }] }, before, true)).toBe(false);
  });
});

it("keeps the chosen edit target through playback changes and does not persist audition overrides", () => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  const store = useAppStore.getState();
  const track = store.sequencer.tracks[0];
  store.selectSequencerEditingPad(track.id, 4);
  store.syncSequencerRuntime({ isPlaying: true, tracks: [{ trackId: track.id, activePad: 2, enabled: true }] });
  useAppStore.setState({ performanceAuditions: { [track.id]: { active: true, queued: null } } });
  store.setSequencerTrackStepNote(track.id, 0, 78);
  const edited = useAppStore.getState();
  expect(edited.sequencer.tracks[0].pads[4].steps[0].note).toBe(78);
  expect(edited.sequencer.tracks[0].pads[2]).toEqual(track.pads[2]);
  expect(edited.sequencerEditingPads[track.id]).toBe(4);
  const snapshot = edited.buildSequencerConfigSnapshot();
  expect(snapshot.sequencer.tracks[0].activePad).toBe(track.activePad);
  expect(snapshot.sequencer.tracks[0].enabled).toBe(track.enabled);
  expect(JSON.stringify(snapshot)).not.toContain("audition");
  store.setSequencerTrackActivePad(track.id, 4);
  expect(useAppStore.getState().sequencer.tracks[0].activePad).toBe(4);
});

describe.each(["tracks", "drummerTracks"] as const)("%s pad loops", kind => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState(), true);
    useAppStore.getState().addDrummerSequencerTrack();
  });

  it("changes only the target lane's channel and local clock, retaining hidden edits and the global tempo", () => {
    const state = useAppStore.getState;
    const lane = () => state().sequencer[kind][0];
    const id = lane().id;
    const s = state();
    const [channel, meter, denominator, grid, rate, enable] = kind === "tracks"
      ? [s.setSequencerTrackMidiChannel, s.setSequencerTrackMeterNumerator, s.setSequencerTrackMeterDenominator,
        s.setSequencerTrackStepsPerBeat, s.setSequencerTrackBeatRate, s.setSequencerTrackEnabled] as const
      : [s.setDrummerSequencerTrackMidiChannel, s.setDrummerSequencerTrackMeterNumerator, s.setDrummerSequencerTrackMeterDenominator,
        s.setDrummerSequencerTrackStepsPerBeat, s.setDrummerSequencerTrackBeatRate, s.setDrummerSequencerTrackEnabled] as const;
    if (kind === "tracks") s.setSequencerTrackStepNote(id, 15, 68);
    else s.toggleDrummerSequencerCell(id, s.sequencer.drummerTracks[0].rows[0].id, 15, true);
    channel(id, 23);
    meter(id, 7);
    denominator(id, 8);
    grid(id, 2);
    rate(id, 3, 2);
    enable(id, true, false);
    expect(lane()).toMatchObject({ enabled: true, queuedEnabled: null, midiChannel: 16, timing: {
      meterNumerator: 7, meterDenominator: 8, stepsPerBeat: 2, beatRateNumerator: 3, beatRateDenominator: 2
    } });
    expect(state().sequencer.timing).toEqual(s.sequencer.timing);
    grid(id, 4);
    if (kind === "tracks") expect(state().sequencer.tracks[0].pads[0].steps[15].note).toBe(68);
    else expect(state().sequencer.drummerTracks[0].pads[0].rows[0].steps[15].active).toBe(true);
    s.syncSequencerRuntime({ isPlaying: true, playhead: 4 });
    enable(id, false, true);
    expect(lane()).toMatchObject({ enabled: true, queuedEnabled: false });
    enable(id, true, true);
    expect(lane()).toMatchObject({ enabled: true, queuedEnabled: null });
  });

  it("keeps the legacy pattern, compiled pad order, queue and enablement aligned", () => {
    const state = useAppStore.getState;
    const lane = () => state().sequencer[kind][0];
    const id = lane().id;
    const other = kind === "tracks" ? "drummerTracks" : "tracks";
    const untouched = state().sequencer[other];
    const s = state();
    const [enable, repeat, append, remove, pattern, queue] = kind === "tracks"
      ? [s.setSequencerTrackPadLoopEnabled, s.setSequencerTrackPadLoopRepeat, s.addSequencerTrackPadLoopStep,
        s.removeSequencerTrackPadLoopStep, s.setSequencerTrackPadLoopPattern, s.setSequencerTrackQueuedPad] as const
      : [s.setDrummerSequencerTrackPadLoopEnabled, s.setDrummerSequencerTrackPadLoopRepeat, s.addDrummerSequencerTrackPadLoopStep,
        s.removeDrummerSequencerTrackPadLoopStep, s.setDrummerSequencerTrackPadLoopPattern, s.setDrummerSequencerTrackQueuedPad] as const;
    enable(id, true);
    expect(lane().padLoopEnabled).toBe(false);
    append(id, 3);
    expect(lane()).toMatchObject({ padLoopEnabled: true, padLoopSequence: [3] });
    enable(id, false);
    append(id, 2);
    repeat(id, true);
    expect(lane()).toMatchObject({ padLoopEnabled: false, padLoopRepeat: true, padLoopSequence: [3, 2] });
    pattern(id, { ...lane().padLoopPattern, rootSequence: [{ type: "pad", padIndex: 6 }, { type: "pad", padIndex: 4 }] });
    expect(lane().padLoopSequence).toEqual([6, 4]);
    expect(() => pattern(id, { ...lane().padLoopPattern, rootSequence: [{ type: "pad", padIndex: 12 }] })).toThrow();
    const before = state().sequencer;
    for (const invalid of [Number.NaN, -1, 0.5, 22]) remove(id, invalid);
    append("missing", 5);
    expect(state().sequencer).toBe(before);
    expect(lane().padLoopSequence).toEqual([6, 4]);
    enable(id, true);
    queue(id, 4);
    expect(lane().queuedPad).toBe(4);
    queue(id, null);
    remove(id, 0);
    expect(lane()).toMatchObject({ queuedPad: null, padLoopEnabled: true, padLoopSequence: [4] });
    remove(id, 0);
    expect(lane()).toMatchObject({ padLoopEnabled: false, padLoopSequence: [], padLoopPattern: { rootSequence: [] } });
    expect(state().sequencer[other]).toBe(untouched);
  });
});
