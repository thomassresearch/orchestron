import { instrumentRows } from "../lib/clipArranger/instrumentLanes";
import { compileSequencerConfig } from "../sequencerConfig";
import { arrangementPlayback, arrangementHistoryStep, cancelArrangementEdits, saveArrangementEdits } from "./arrangementEdits";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "../api/client";
import { registerAutomationRuntime } from "../lib/clipArranger/automationRuntime";
import { sessionAudioSignature } from "./sessionSignature";
import fixture from "../../../backend/tests/fixtures/sequencers/instrument_automation.json";
import { useAppStore } from "./useAppStore";
import { addControllerLanes, addInstrumentAutomationCurve, generateAutomation, setAutomationCurveDuration } from "./automationActions";
import { buildSequencerConfigSnapshot, parseSequencerConfigSnapshot, buildPersistedAppStateSnapshot } from "./appStoreModel";
import { migrateClipArrangement, arrangementTimings } from "../lib/clipArranger/migration";
import { automationCandidates, AutomationMergeConflict, reconcileAutomation } from "../lib/clipArranger/automation";
import { runtimeSchedule, clipRuntimeView } from "../lib/clipArranger/runtime";
import { addInstrumentLane, assignInstrumentGroup, openClipEditor, setClipEditIntent, renameClipPattern } from "./clipActions";
import { audioTemplate } from "../lib/audioTemplates";
import { toPatchListItem } from "../lib/patchCatalog";
import type { PerformanceControllerDefinition } from "../types";
import { contentLength, validateArrangement } from "../lib/clipArranger/model";

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  const patch = { ...toPatchListItem(audioTemplate("empty")), id: "synth", name: "Test synth", performance_controllers: fixture.controls as PerformanceControllerDefinition[] };
  const state = structuredClone(useAppStore.getState().sequencer);
  state.tracks = [state.tracks[0]];
  state.tracks[0].midiChannel = 3;
  state.tracks[0].padLoopEnabled = true;
  state.tracks[0].padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  state.clipArrangement = migrateClipArrangement(state).model!;
  state.clipArrangement.end = fixture.durationTicks;
  state.clipArrangement.lanes[0].clips[0].length = fixture.durationTicks;
  useAppStore.setState({ sequencer: state, patches: [patch], sequencerInstruments: [{ id: "rack", patchId: "synth", midiChannel: 3, level: 1, effectRoutes: [], effectSourceIds: [], performanceControllerMidiCCs: fixture.mappings }] });
});
function generate() {
  const source = useAppStore.getState().sequencer.clipArrangement!.lanes[0];
  generateAutomation(source.id, source.clips[0].id, "rack");
}

it("generates one independent song-length clip per CC at the current rack value and is idempotent", () => {
  generate();
  const state = useAppStore.getState().sequencer;
  expect(state.controllerSequencers.map(t => [t.controllerNumber, t.targetChannels])).toEqual([[21, [3]], [22, [3]]]);
  expect(state.controllerSequencers[0].automationTarget?.controllerNodeIds).toEqual(["cutoff", "resonance"]);
  const lane = state.clipArrangement!.lanes[1];
  expect(lane.clips[0]).toMatchObject({ start: 0, length: fixture.durationTicks, mode: "once", offset: 0 });
  expect(lane.definitions[0]).toMatchObject({ payload: { curveDurationTicks: fixture.durationTicks, keypoints: [{ value: 72 }, { value: 72 }] } });
  expect(runtimeSchedule(state, lane).clips[0].content[0].length).toBe(fixture.durationTicks);
  generate();
  expect(useAppStore.getState().sequencer).toBe(state);
});

it("rejects overlapping generation atomically", () => {
  generate();
  const state = structuredClone(useAppStore.getState().sequencer);
  state.clipArrangement!.lanes[1].clips[0].length -= 20160;
  useAppStore.setState({ sequencer: state });
  expect(generate).toThrow(/overlap/);
  expect(useAppStore.getState().sequencer).toBe(state);
});

it("keeps more than 16 bound lanes through performance and app-state round trips", () => {
  const s = useAppStore.getState(), controls = Array.from({ length: 20 }, (_, i) => ({ ...fixture.controls[0], node_id: `control-${i}` })) as PerformanceControllerDefinition[];
  useAppStore.setState({ patches: [{ ...s.patches[0], performance_controllers: controls }], sequencerInstruments: [{ ...s.sequencerInstruments[0], performanceControllerMidiCCs: Object.fromEntries(controls.map((c, i) => [c.node_id, i + 1])) }] });
  generate();
  const state = useAppStore.getState();
  const snapshot = buildSequencerConfigSnapshot(state.sequencer, state.sequencerInstruments);
  expect(snapshot.version).toBe(24);
  const restored = parseSequencerConfigSnapshot(snapshot, state.patches, null).sequencer;
  expect(restored.controllerSequencers).toHaveLength(20);
  expect(restored.controllerSequencers.every(t => t.automationTarget)).toBe(true);
  expect(restored.clipArrangement).toEqual(state.sequencer.clipArrangement);
  expect(buildPersistedAppStateSnapshot(state).version).toBe(6);
});

it("locks routing, follows rack channels and suspends missing instances", () => {
  generate();
  const s = useAppStore.getState(), id = s.sequencer.controllerSequencers[0].id;
  s.setControllerSequencerNumber(id, 49); s.setControllerSequencerTargetChannels(id, [4, 5]);
  expect(useAppStore.getState().sequencer.controllerSequencers[0]).toMatchObject({ controllerNumber: 21, targetChannels: [3] });
  useAppStore.setState({ sequencerInstruments: [{ ...s.sequencerInstruments[0], midiChannel: 7 }] });
  expect(useAppStore.getState().sequencer.controllerSequencers[0].targetChannels).toEqual([7]);
  useAppStore.setState({ sequencerInstruments: [] });
  expect(useAppStore.getState().sequencer.controllerSequencers.every(t => t.automationSuspended)).toBe(true);
});

it("splits by control identity and requires a survivor for different merged music", () => {
  generate();
  const s = useAppStore.getState(), binding = s.sequencerInstruments[0];
  const splitBindings = [{ ...binding, performanceControllerMidiCCs: { ...fixture.mappings, resonance: 23 } }];
  const split = reconcileAutomation(s.sequencer, splitBindings, s.patches);
  expect(split.controllerSequencers.map(t => t.controllerNumber).sort()).toEqual([21, 22, 23]);
  const lane = split.clipArrangement!.lanes.find(l => split.controllerSequencers.find(t => t.id === l.id)?.controllerNumber === 23)!;
  const pattern = lane.definitions[0];
  if (pattern.kind === "pattern" && pattern.source === "controller") pattern.payload.keypoints[0].value = 90;
  expect(() => reconcileAutomation(split, [binding], s.patches)).toThrow(AutomationMergeConflict);
  const merged = reconcileAutomation(split, [binding], s.patches, { "rack:21": lane.id });
  expect(merged.controllerSequencers).toHaveLength(2);
  expect(merged.clipArrangement!.lanes.find(l => l.id === lane.id)?.definitions[0]).toMatchObject({ payload: { keypoints: [{ value: 90 }, { value: 72 }] } });
  validateArrangement(merged.clipArrangement!, arrangementTimings(merged));
});

it("keeps Off controls suspended and restores them on reassignment", () => {
  generate();
  const s = useAppStore.getState(), binding = s.sequencerInstruments[0];
  const off = reconcileAutomation(s.sequencer, [{ ...binding, performanceControllerMidiCCs: { accent: 22 } }], s.patches);
  expect(off.controllerSequencers.find(t => t.controllerNumber === 21)?.automationSuspended).toBe(true);
  const restored = reconcileAutomation(off, [binding], s.patches);
  expect(restored.controllerSequencers.every(t => !t.automationSuspended)).toBe(true);
});

it("limits draft points to ten and preserves independent curve/step lengths and cells", () => {
  generate();
  const s = useAppStore.getState(), lane = s.sequencer.clipArrangement!.lanes[1], clip = lane.clips[0];
  openClipEditor({ laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 });
  for (let i = 1; i <= 12; i++) useAppStore.getState().addControllerSequencerKeypoint(lane.id, i / 14, i);
  setAutomationCurveDuration(20160 * 1024);
  const state = useAppStore.getState(), draft = state.clipDrafts[state.clipEditingKey!];
  expect(draft.definition).toMatchObject({ payload: { keypoints: expect.any(Array), curveDurationTicks: 20160 * 1024 } });
  if (draft.definition.kind === "pattern" && draft.definition.source === "controller") expect(draft.definition.payload.keypoints).toHaveLength(10);
  expect(state.sequencer.clipArrangement).toBe(s.sequencer.clipArrangement);
  setClipEditIntent("all");
  renameClipPattern("Sweep");
  saveArrangementEdits();
  useAppStore.getState().setControllerSequencerMode(lane.id, "step");
  const step = useAppStore.getState().sequencer;
  const stepLane = step.clipArrangement!.lanes[1];
  expect(contentLength(stepLane, stepLane.clips[0].children, arrangementTimings(step)[lane.id])).toBe(4 * 20160);
  expect(clipRuntimeView(step).controllerSequencers[0].pads[0].steps).toHaveLength(128);
  useAppStore.getState().setControllerSequencerMode(lane.id, "curve");
  const curve = useAppStore.getState().sequencer;
  expect(runtimeSchedule(curve, curve.clipArrangement!.lanes[1]).clips[0].content[0].length).toBe(20160 * 1024);
});

it("resolves only eligible instruments on the source output channel", () => {
  const state = useAppStore.getState(), lane = state.sequencer.clipArrangement!.lanes[0];
  expect(automationCandidates(state.sequencer, lane.id, state.sequencerInstruments, state.patches).map(b => b.id)).toEqual(["rack"]);
  expect(automationCandidates(state.sequencer, lane.id, state.sequencerInstruments, [{ ...state.patches[0], always_on: true }])).toEqual([]);
});

it("rejects generation over the lane limit without partially adding lanes", () => {
  const s = useAppStore.getState(), seq = structuredClone(s.sequencer), source = seq.clipArrangement!.lanes[0];
  for (let i = 1; i < 71; i++) seq.clipArrangement!.lanes.push({ ...source, id: `empty-${i}`, definitions: [], clips: [] });
  useAppStore.setState({ sequencer: seq });
  expect(generate).toThrow(/lanes/i);
  expect(useAppStore.getState().sequencer).toBe(seq);
});

it("keeps automation when its source lane is deleted", async () => {
  generate();
  const { removeClipLane } = await import("./clipActions");
  const s = useAppStore.getState().sequencer;
  removeClipLane(s.clipArrangement!.lanes[0].id);
  expect(useAppStore.getState().sequencer.controllerSequencers).toEqual(s.controllerSequencers);
  expect(useAppStore.getState().sequencer.clipArrangement!.lanes).toHaveLength(2);
});

it.each(["drummer", "score", "arpeggiator"] as const)("generates automation from %s clips and exposes multiple matching rack instances", source => {
  const s = useAppStore.getState(), seq = structuredClone(s.sequencer);
  const lane = seq.clipArrangement!.lanes[0];
  lane.source = source;
  const track = { ...seq.tracks[0], ...(source === "arpeggiator" ? { targetChannel: 3 } : { midiChannel: 3 }) };
  // The generator only reads source routing; empty definitions avoid unrelated editor data.
  lane.definitions = []; lane.clips[0].children = [{ id: "source-rest", restTicks: lane.clips[0].length }];
  Object.assign(seq, { [source === "drummer" ? "drummerTracks" : source === "score" ? "scoreTracks" : "arpeggiators"]: [track] });
  const bindings = [...s.sequencerInstruments, { ...s.sequencerInstruments[0], id: "second" }];
  useAppStore.setState({ sequencer: seq, sequencerInstruments: bindings });
  expect(automationCandidates(seq, lane.id, bindings, s.patches)).toHaveLength(2);
  generateAutomation(lane.id, lane.clips[0].id, "second");
  expect(useAppStore.getState().sequencer.controllerSequencers.every(t => t.automationTarget?.instrumentId === "second")).toBe(true);
});

it("cancels conflicting merges without changing mapping or music", async () => {
  const { useAutomationMerge } = await import("../lib/clipArranger/automationMerge");
  generate();
  const s = useAppStore.getState();
  s.setPerformanceControllerMidiCC("rack", "resonance", 23);
  await s.flushPerformanceControllers();
  const seq = structuredClone(useAppStore.getState().sequencer);
  const track = seq.controllerSequencers.find(t => t.controllerNumber === 23)!;
  const def = seq.clipArrangement!.lanes.find(l => l.id === track.id)!.definitions[0];
  if (def.kind === "pattern" && def.source === "controller") def.payload.keypoints[0].value = 111;
  useAppStore.setState({ sequencer: seq });
  const before = useAppStore.getState();
  before.setPerformanceControllerMidiCC("rack", "resonance", 21);
  await Promise.resolve(); await Promise.resolve();
  expect(useAutomationMerge.getState().conflict).toBeTruthy();
  useAutomationMerge.getState().resolve!(null);
  await before.flushPerformanceControllers();
  expect(useAppStore.getState().sequencer).toBe(before.sequencer);
  expect(useAppStore.getState().sequencerInstruments).toBe(before.sequencerInstruments);
});

it("separates removed controls into suspended lanes without losing their music", () => {
  generate();
  const s = useAppStore.getState();
  useAppStore.setState({ patches: s.patches.map(p => ({ ...p, performance_controllers: p.performance_controllers!.filter(c => c.node_id !== "resonance") })) });
  const seq = useAppStore.getState().sequencer;
  const suspended = seq.controllerSequencers.find(t => t.automationSuspended)!;
  expect(suspended.automationTarget?.controllerNodeIds).toEqual(["resonance"]);
  expect(seq.clipArrangement!.lanes.find(l => l.id === suspended.id)?.definitions[0]).toMatchObject({ payload: { keypoints: [{ value: 72 }, { value: 72 }] } });
  expect(seq.controllerSequencers.find(t => t.controllerNumber === 21 && !t.automationSuspended)?.automationTarget?.controllerNodeIds).toEqual(["cutoff"]);
});

it("preserves generic controller delivery order when bound mappings change", () => {
  generate();
  const s = useAppStore.getState(), seq = structuredClone(s.sequencer);
  const generic = { ...seq.controllerSequencers[0], id: "generic", automationTarget: undefined };
  seq.controllerSequencers.push(generic);
  seq.clipArrangement!.lanes.push({ id: generic.id, source: "controller", definitions: [], clips: [], cycleTicks: null });
  const next = reconcileAutomation(seq, [{ ...s.sequencerInstruments[0], performanceControllerMidiCCs: { ...fixture.mappings, accent: 24 } }], s.patches);
  expect(next.controllerSequencers.map(t => t.id)).toEqual(seq.controllerSequencers.map(t => t.id));
});

it("materializes only the requested CC at the chosen beat and preserves prior lane history", () => {
  const state = () => useAppStore.getState().sequencer;
  const child = addInstrumentLane("score", "rack");
  addInstrumentAutomationCurve("rack", 21, 20160);
  expect(state().controllerSequencers).toHaveLength(1);
  const id = state().controllerSequencers[0].id;
  const lane = state().clipArrangement!.lanes.find(l => l.id === id)!;
  expect(lane.clips[0]).toMatchObject({ start: 20160, length: 4 * 20160 });
  expect(lane.definitions[0]).toMatchObject({ payload: { keypoints: [{ value: 72 }, { value: 72 }] } });
  const saved = state();
  addInstrumentAutomationCurve("rack", 21, 20160);
  expect(state()).toBe(saved);
  expect(() => addInstrumentAutomationCurve("rack", 21, 2 * 20160)).toThrow(/overlap/);
  expect(state()).toBe(saved);
  const current = useAppStore.getState();
  const snapshot = buildSequencerConfigSnapshot(current.sequencer, current.sequencerInstruments);
  const restored = parseSequencerConfigSnapshot(snapshot, current.patches, null);
  useAppStore.setState({ sequencer: restored.sequencer });
  arrangementHistoryStep(false);
  expect(state().clipArrangement!.lanes.find(l => l.id === id)!.clips).toEqual([]);
  arrangementHistoryStep(false);
  expect(state().scoreTracks.some(t => t.id === child)).toBe(false);
  arrangementHistoryStep(true);
  arrangementHistoryStep(true);
  expect(state().clipArrangement).toEqual(saved.clipArrangement);
});

it("restores an orphan group together and keeps curves for missing controller IDs suspended", async () => {
  const state = () => useAppStore.getState();
  const score = addInstrumentLane("score", "rack")!;
  const { updateScoreTrack } = await import("./scoreActions");
  state().setSequencerTrackMidiChannel(state().sequencer.tracks[0].id, 7);
  updateScoreTrack(score, t => ({ ...t, midiChannel: 7 }));
  expect(state().sequencer.tracks[0].midiChannel).toBe(3);
  expect(state().sequencer.scoreTracks[0].midiChannel).toBe(3);
  generate();
  const original = state().sequencerInstruments[0];
  state().removeSequencerInstrument(original.id);
  expect(state().sequencer.controllerSequencers.every(t => t.automationSuspended)).toBe(true);
  const replacement = { ...original, id: "new", midiChannel: 8, performanceControllerMidiCCs: { cutoff: 25, resonance: 25 } };
  useAppStore.setState({ sequencerInstruments: [replacement] });
  await assignInstrumentGroup(original.id, replacement.id);
  expect(state().sequencer.tracks[0].midiChannel).toBe(8);
  expect(state().sequencer.scoreTracks[0].midiChannel).toBe(8);
  expect(state().sequencer.controllerSequencers.map(t => [t.automationTarget?.instrumentId, t.controllerNumber, t.automationSuspended]))
    .toEqual([["new", 25, false], ["new", 22, true]]);
});

it("deletes a whole instrument row with inferred notes, score and hidden automation together", async () => {
  const { deleteInstrumentGroup } = await import("./clipActions");
  generate();
  addInstrumentLane("score", "rack");
  const before = useAppStore.getState();
  const ids = before.sequencer.clipArrangement!.lanes.map(l => l.id);
  expect(ids).toHaveLength(4);
  deleteInstrumentGroup("rack", []);
  expect(useAppStore.getState()).toBe(before);
  useAppStore.setState({ activeSessionState: "running" });
  deleteInstrumentGroup("rack", ids);
  expect(useAppStore.getState().sequencer).toBe(before.sequencer);
  useAppStore.setState({ activeSessionState: "idle" });
  deleteInstrumentGroup("rack", ids);
  const { sequencer, sequencerInstruments } = useAppStore.getState();
  expect(sequencerInstruments).toEqual([]);
  expect(sequencer.clipArrangement!.lanes).toEqual([]);
  expect(sequencer.tracks).toEqual([]);
  expect(sequencer.scoreTracks).toEqual([]);
  expect(sequencer.controllerSequencers).toEqual([]);
  const earlier = before.sequencer.clipHistory!;
  expect(sequencer.clipHistory!.cursor).toBe(earlier.cursor + 1);
  const snapshot = buildSequencerConfigSnapshot(sequencer, []);
  const restored = parseSequencerConfigSnapshot(JSON.parse(JSON.stringify(snapshot)), before.patches, null).sequencer;
  expect(restored.clipHistory!.cursor).toBe(earlier.cursor + 1);
  useAppStore.setState({ sequencer: restored, activeSessionState: "running" });
  expect(() => arrangementHistoryStep(false)).toThrow(/Stop/);
  useAppStore.setState({ activeSessionState: "idle" });
  arrangementHistoryStep(false);
  const undone = useAppStore.getState();
  expect(undone.sequencerInstruments).toEqual(before.sequencerInstruments);
  expect(undone.sequencer.clipArrangement).toEqual(before.sequencer.clipArrangement);
  expect(undone.sequencer.controllerSequencers.map(t => t.automationTarget)).toEqual(before.sequencer.controllerSequencers.map(t => t.automationTarget));
  expect(undone.sequencer.scoreTracks).toHaveLength(1);
  arrangementHistoryStep(false);
  expect(useAppStore.getState().sequencer.scoreTracks).toHaveLength(0);
  arrangementHistoryStep(true);
  arrangementHistoryStep(true);
  expect(useAppStore.getState().sequencerInstruments).toEqual([]);
  expect(useAppStore.getState().sequencer.clipArrangement!.lanes).toEqual([]);
});

it("adds only chosen empty lanes and reuses the lane for a clip with a raw MIDI starting value", () => {
  const patch = { ...useAppStore.getState().patches[0], midi_inputs: [
    { node_id: "tone", cc: 74, label: "" }, { node_id: "mod", cc: 21, label: "Mod" },
  ] };
  useAppStore.setState({ patches: [patch] });
  addControllerLanes("rack", { ccs: [74] }, true);
  const state = useAppStore.getState().sequencer;
  expect(state.controllerSequencers).toHaveLength(1);
  expect(state.clipArrangement!.lanes[1].clips).toEqual([]);
  const snapshot = buildSequencerConfigSnapshot(state, useAppStore.getState().sequencerInstruments);
  const restored = parseSequencerConfigSnapshot(snapshot, [patch], null).sequencer;
  expect(restored.controllerSequencers[0].automationTarget?.controllerNodeIds).toEqual(["tone"]);
  expect(restored.clipArrangement).toEqual(state.clipArrangement);
  useAppStore.setState({ sequencer: restored });
  const source = state.clipArrangement!.lanes[0];
  generateAutomation(source.id, source.clips[0].id, "rack", { ccs: [74, 21], initial: { 74: 64 } });
  const next = useAppStore.getState().sequencer;
  expect(next.controllerSequencers.map(t => t.controllerNumber)).toEqual([74, 21]);
  expect(next.controllerSequencers[1].automationTarget?.controllerNodeIds).toEqual(["cutoff", "resonance", "mod"]);
  expect(next.clipArrangement!.lanes[1].definitions[0]).toMatchObject({ payload: {
    curveDurationTicks: fixture.durationTicks, keypoints: [{ value: 64 }, { value: 64 }]
  } });
  useAppStore.setState({ patches: [{ ...patch, midi_inputs: [] }] });
  expect(useAppStore.getState().sequencer.controllerSequencers[0].automationSuspended).toBe(true);
});

it("creates a four-beat curve without rack mappings and follows a changed opcode number", () => {
  const patch = { ...useAppStore.getState().patches[0], performance_controllers: [], midi_inputs: [{ node_id: "zero", cc: 0, label: "" }] };
  useAppStore.setState({ patches: [patch] });
  addControllerLanes("rack", { ccs: [0] }, false);
  expect(useAppStore.getState().sequencer.clipArrangement!.lanes[1].clips[0].length).toBe(4 * 20160);
  useAppStore.setState({ patches: [{ ...patch, midi_inputs: [{ ...patch.midi_inputs[0], cc: 127 }] }] });
  expect(useAppStore.getState().sequencer.controllerSequencers[0]).toMatchObject({ controllerNumber: 127, automationSuspended: false });
});

it("preserves prior undo and redo when adding empty automation lanes", () => {
  addInstrumentAutomationCurve("rack", 21, 0);
  addControllerLanes("rack", { ccs: [22] }, true);
  arrangementHistoryStep(false);
  expect(useAppStore.getState().sequencer.clipArrangement!.lanes.map(l => l.clips.length)).toEqual([1, 0, 0]);
  arrangementHistoryStep(true);
  expect(useAppStore.getState().sequencer.clipArrangement!.lanes.map(l => l.clips.length)).toEqual([1, 1, 0]);
});

afterEach(() => {
  registerAutomationRuntime(undefined);
  vi.restoreAllMocks();
});

function liveRemap() {
  generate();
  const state = useAppStore.getState();
  useAppStore.setState({ activeSessionId: "session", activeConfigurationGeneration: 7,
    activeSessionState: "running", activeSessionAudioSignature: sessionAudioSignature(state),
    activeSessionInstruments: [{ id: "rack", midi_channel: 3, patch_id: "synth" }] });
  registerAutomationRuntime(seq => ({
    timing: { tempo_bpm: seq.timing.tempoBPM, meter_numerator: 4, meter_denominator: 4,
      steps_per_beat: 4, beat_rate_numerator: 1, beat_rate_denominator: 1 },
    step_count: 16, tracks: [], controller_tracks: []
  }));
  const remote = { values: {}, midi_ccs: { ...fixture.mappings }, revisions: { resonance: 0 } };
  vi.spyOn(api, "getPerformanceControllers").mockImplementation(async () => ({ rack: structuredClone(remote) }));
  return { state, remote, update: vi.spyOn(api, "patchPerformanceControllers") };
}

it("uses the revision acknowledged by each remap when a concurrent local edit needs compensation", async () => {
  const { state, remote, update } = liveRemap();
  update.mockImplementation(async (_, __, change) => {
    const next = ++remote.revisions.resonance;
    remote.midi_ccs.resonance = change.midi_ccs!.resonance!;
    if (next === 1) state.setSequencerBpm(137);
    return { ...structuredClone(remote), configuration_generation: 7 + next };
  });
  state.setPerformanceControllerMidiCC("rack", "resonance", 23);
  await state.flushPerformanceControllers();
  expect(update.mock.calls.map(([, , call]) => call.sequencer_config?.expected_generation)).toEqual([7, 8, 9]);
  expect(update.mock.calls[1][2].sequencer_config?.timing.tempo_bpm).toBe(137);
  expect(useAppStore.getState().activeConfigurationGeneration).toBe(10);
  expect(useAppStore.getState().sequencer.timing.tempoBPM).toBe(137);
  expect(useAppStore.getState().sequencerInstruments[0].performanceControllerMidiCCs?.resonance).toBe(23);
});

it("restores committed notes when a draft is cancelled during a live remap", async () => {
  const { state, remote, update } = liveRemap();
  const lane = state.sequencer.clipArrangement!.lanes[0], clip = lane.clips[0];
  openClipEditor({ laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 }, "all");
  state.setSequencerTrackStepNote(lane.id, 0, 77);
  registerAutomationRuntime(seq => {
    const current = useAppStore.getState();
    const playback = arrangementPlayback(seq, current.clipDrafts, null, null);
    return compileSequencerConfig(playback.state, current.sequencerInstruments, "runtime", true, () => "Too many tracks");
  });
  update.mockImplementation(async (_, __, change) => {
    const next = ++remote.revisions.resonance;
    remote.midi_ccs.resonance = change.midi_ccs!.resonance!;
    if (next === 1) cancelArrangementEdits();
    return { ...structuredClone(remote), configuration_generation: 7 + next };
  });
  state.setPerformanceControllerMidiCC("rack", "resonance", 23);
  await state.flushPerformanceControllers();
  expect(update.mock.calls.map(([, , change]) => change.sequencer_config!.tracks[0].pads[0].steps[0]))
    .toMatchObject([{ note: 77 }, { note: null }, { note: null }]);
  expect(useAppStore.getState().performanceControllerSyncError).toBeNull();
});

it("discards a channel edit queued before another version of the same rack loads", async () => {
  const { state, remote, update } = liveRemap();
  const patch = { ...state.patches[0], id: "fx", always_on: true, instrument_type: "continuous" as const,
    performance_controllers: state.patches[0].performance_controllers!.map(d => ({ ...d, update_mode: "live" as const })) };
  const fx = { ...state.sequencerInstruments[0], id: "fx", patchId: "fx", midiChannel: 0, performanceControllerMidiCCs: { cutoff: 21 } };
  const patches = [...state.patches, patch];
  useAppStore.setState({ activeSessionState: "compiled", patches, sequencerInstruments: [...state.sequencerInstruments, fx] });
  useAppStore.setState({ activeSessionAudioSignature: sessionAudioSignature(useAppStore.getState()) });
  const config = buildSequencerConfigSnapshot(state.sequencer, [...state.sequencerInstruments, { ...fx, controllerMidiChannel: 12 }]);
  const row = { id: "song", name: "Song", description: "", created_at: "", updated_at: "", config };
  vi.spyOn(api, "getPerformance").mockResolvedValue(row);
  vi.spyOn(api, "loadVersion").mockResolvedValue(row);
  vi.spyOn(api, "listPatches").mockResolvedValue(patches);
  update.mockImplementation(async () => {
    await state.loadPerformance("song", undefined, "version");
    return { ...remote, configuration_generation: 8 };
  });
  state.setPerformanceControllerMidiCC("rack", "resonance", 23);
  state.setPerformanceControllerChannel("fx", 9);
  await state.flushPerformanceControllers();
  expect(useAppStore.getState().currentVersionId).toBe("version");
  expect(useAppStore.getState().sequencerInstruments[1].controllerMidiChannel).toBe(12);
});

it("retains music and mapping after a stale coordinated write without retrying on a newer token", async () => {
  const { state, update } = liveRemap();
  update.mockRejectedValue(new ApiError(409, "Conflict", "Sequencer configuration changed"));
  state.setPerformanceControllerMidiCC("rack", "resonance", 23);
  await state.flushPerformanceControllers();
  expect(update).toHaveBeenCalledTimes(1);
  expect(useAppStore.getState().sequencer).toBe(state.sequencer);
  expect(useAppStore.getState().sequencerInstruments[0].performanceControllerMidiCCs).toEqual(fixture.mappings);
  expect(useAppStore.getState().performanceControllerSyncError).toContain("409");
});

it("keeps shared CC lanes independent, follows inserts and restores effect automation after Off", async () => {
  const current = () => useAppStore.getState();
  const s = current(), source = s.sequencerInstruments[0];
  const patch = { ...s.patches[0], id: "fx", always_on: true,
    performance_controllers: s.patches[0].performance_controllers!.map(d => ({ ...d, update_mode: "live" as const })) };
  const fx = { ...source, id: "filter", midiChannel: 0, patchId: "fx", performanceControllerMidiCCs: { cutoff: 21 } };
  const audioGraph = { ...s.audioGraph, insertOwners: { filter: source.id } };
  useAppStore.setState({ patches: [...s.patches, patch], sequencerInstruments: [source, fx], audioGraph });
  const lane = current().sequencer.clipArrangement!.lanes[0];
  expect(automationCandidates(current().sequencer, lane.id, current().sequencerInstruments, current().patches, current()).map(b => b.id)).toEqual(["rack", "filter"]);
  addControllerLanes(source.id, { ccs: [21] }, false);
  generateAutomation(lane.id, lane.clips[0].id, fx.id, { ccs: [21] });
  const routes = () => current().sequencer.controllerSequencers.filter(t => t.automationTarget);
  const target = () => routes().find(t => t.automationTarget!.instrumentId === fx.id)!;
  expect(routes().map(t => t.targetChannels)).toEqual([[3], [3]]);
  expect(instrumentRows(current().sequencer.clipArrangement!.lanes, current().sequencer, current().sequencerInstruments, audioGraph.insertOwners)
    .filter(row => row.ownerId).map(row => [row.instrument?.id, row.automation.length])).toEqual([["rack", 1], ["filter", 1]]);
  const original = target().id, history = current().sequencer.clipHistory;
  async function choose(choice: "auto" | "off" | number) {
    current().setPerformanceControllerChannel(fx.id, choice);
    await current().flushPerformanceControllers();
    expect(target().id).toBe(original);
    expect(current().sequencer.clipHistory).toBe(history);
    expect(routes()[0].targetChannels).toEqual([3]);
    expect(current().sequencerInstruments[1].midiChannel).toBe(0);
  }
  await choose(9);
  expect(target().targetChannels).toEqual([9]);
  await choose("off");
  expect(target().automationSuspended).toBe(true);
  const snapshot = buildSequencerConfigSnapshot(current().sequencer, current().sequencerInstruments);
  expect(snapshot.version).toBe(40);
  expect(snapshot.instruments[1]).toMatchObject({ controllerMidiChannel: "off", performanceControllerMidiCCs: { cutoff: 21 } });
  expect(buildPersistedAppStateSnapshot(current()).version).toBe(22);
  expect(() => parseSequencerConfigSnapshot({ ...snapshot, version: 39 }, current().patches, null)).toThrow(/version 40/);
  await choose("auto");
  expect(target()).toMatchObject({ targetChannels: [3], automationSuspended: false });
  current().setAudioGraph({ ...audioGraph, insertOwners: {} });
  expect(target().targetChannels).toEqual([16]);
  current().setMixerMidiChannel(12);
  expect(target().targetChannels).toEqual([12]);
});
