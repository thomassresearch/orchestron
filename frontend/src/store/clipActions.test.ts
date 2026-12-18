import { arrangementHistoryStep, saveArrangementEdits } from "./arrangementEdits";
import { beforeEach, expect, it } from "vitest";
import { useAppStore } from "./useAppStore";
import { addClipLane, openClipEditor, removeClipLane, setClipEditIntent, renameClipPattern } from "./clipActions";
import { migrateClipArrangement } from "../lib/clipArranger/migration";
import { buildSequencerConfigSnapshot, parseSequencerConfigSnapshot } from "./appStoreModel";
import { attachClipSchedules, clipAuditionState, clipRuntimeView, runtimeSchedule } from "../lib/clipArranger/runtime";
import { clipEditorView } from "../lib/clipArranger/editorAdapter";
import { buildDrummerRowTrackConfigs } from "../appOrchestration";
import { addScoreTrack, updateScoreTrack } from "./scoreActions";
import { sourceKeys } from "../lib/clipArranger/migration";
import type { SourceKind } from "../lib/clipArranger/model";
import { buildSequencerPlaybackRange } from "../appOrchestration";

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  const s = structuredClone(useAppStore.getState().sequencer);
  s.tracks.forEach(t => { t.padLoopEnabled = true; t.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }, { type: "pad", padIndex: 0 }]; });
  s.clipArrangement = migrateClipArrangement(s).model!;
  useAppStore.setState({ sequencer: s });
});

it("keeps fractional-beat clip loop bounds through playback compilation and reload", () => {
  useAppStore.getState().setSequencerArrangerLoopSelection({ startStep: 2, endStep: 6 });
  const state = useAppStore.getState().sequencer;
  expect(state.arrangerLoopSelection).toEqual({ startStep: 2, endStep: 6 });
  const runtime = clipRuntimeView(state);
  const range = buildSequencerPlaybackRange(runtime, "runtime", true);
  expect(range).toEqual({ playback_start_step: 2, playback_end_step: 6, playback_loop: true });
  const restored = parseSequencerConfigSnapshot(buildSequencerConfigSnapshot(state, []), [], null).sequencer;
  expect(restored.arrangerLoopSelection).toEqual(state.arrangerLoopSelection);
  expect(buildSequencerPlaybackRange(clipRuntimeView(restored), "runtime", true)).toEqual(range);
});

it("preserves a one-tick pattern loop inside a transport step across save and reload", () => {
  const selection = { startStep: 9911 / 2520, endStep: 9912 / 2520 };
  useAppStore.getState().setSequencerArrangerLoopSelection(selection);
  const snapshot = buildSequencerConfigSnapshot(useAppStore.getState().sequencer, []);
  const restored = parseSequencerConfigSnapshot(snapshot, [], null).sequencer;
  expect(restored.arrangerLoopSelection).toEqual(selection);
  expect(buildSequencerPlaybackRange(restored, "runtime", true)).toEqual({
    playback_start_step: 3, playback_end_step: 4, playback_loop: true, playback_loop_subunits: [9911, 9912]
  });
  expect(buildSequencerPlaybackRange(restored, "export", true).playback_loop_subunits).toBeUndefined();
});

it("round-trips independent Manual devices beside an Arrangement lane", () => {
  const actions = useAppStore.getState();
  actions.addSequencerTrack();
  actions.addDrummerSequencerTrack();
  actions.addControllerSequencer();
  actions.addArpeggiator();
  addScoreTrack("Live score");
  const state = structuredClone(useAppStore.getState().sequencer);
  const laneId = state.clipArrangement!.lanes[0].id;
  for (const key of Object.values(sourceKeys)) {
    for (const device of state[key]) device.padLoopEnabled = false;
  }
  const restored = parseSequencerConfigSnapshot(buildSequencerConfigSnapshot(state, []), [], null).sequencer;
  for (const key of Object.values(sourceKeys)) {
    expect(restored[key].length).toBe(state[key].length);
    for (const device of restored[key]) expect(device.padLoopEnabled).toBe(device.id === laneId);
  }
});

it("keeps real melodic edits out of authored data and runtime until scoped save", () => {
  const before = structuredClone(useAppStore.getState().sequencer), lane = before.clipArrangement!.lanes[0], clip = lane.clips[0];
  openClipEditor({ laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 });
  const actions = useAppStore.getState();
  actions.setSequencerTrackStepNote(lane.id, 0, 77);
  actions.setSequencerTrackStepChord(lane.id, 0, "maj7");
  actions.setSequencerTrackStepStrum(lane.id, 0, "down", 75);
  actions.setSequencerTrackStepTimingOffset(lane.id, 0, 20);
  const state = useAppStore.getState(), draft = state.clipDrafts[state.clipEditingKey!];
  expect(state.sequencer.clipArrangement).toEqual(before.clipArrangement);
  expect(state.sequencer.tracks[0].pads).toEqual(before.tracks[0].pads);
  expect(draft.definition).toMatchObject({ payload: { steps: [expect.objectContaining({ note: 77, chord: "maj7", strumDirection: "down", strumSpreadPercent: 75, timingOffsetPercent: 20 }), ...before.tracks[0].pads[0].steps.slice(1)] } });
  const audition = clipAuditionState(state.sequencer, draft);
  expect(clipRuntimeView(audition.state).tracks[0].pads[audition.sequence[0]].steps[0].note).toBe(77);
  expect(buildSequencerConfigSnapshot(state.sequencer, []).sequencer.clipArrangement).toEqual(before.clipArrangement);
  setClipEditIntent("local");
  renameClipPattern("Variation");
  saveArrangementEdits();
  const next = useAppStore.getState().sequencer;
  const children = next.clipArrangement!.lanes[0].clips[0].children;
  expect(children[0]).not.toEqual(children[1]);
  expect(next.clipArrangement!.lanes[0].definitions).toHaveLength(9);
  const snapshot = buildSequencerConfigSnapshot(next, []);
  const restored = parseSequencerConfigSnapshot(snapshot, [], null).sequencer;
  expect(restored.clipArrangement).toEqual(next.clipArrangement);
  expect(restored.tracks[0].padLoopEnabled).toBe(true);
  expect(runtimeSchedule(restored, restored.clipArrangement!.lanes[0]).clips[0].content[0].pad).toBe(8);
});

it("creates each source type with one placed pattern and captures real curve edits", () => {
  const state = useAppStore.getState();
  for (const [kind, create] of [["score", () => addScoreTrack("Score")], ["drummer", state.addDrummerSequencerTrack], ["arpeggiator", state.addArpeggiator], ["controller", state.addControllerSequencer]] as const) {
    const target = addClipLane(kind, create)!;
    expect(useAppStore.getState().clipEditingKey).toBeNull();
    if (kind === "controller") openClipEditor(target);
    expect(useAppStore.getState().sequencer.clipArrangement!.lanes.slice(-1)[0]).toMatchObject({ source: kind, definitions: [expect.objectContaining({ kind: "pattern" })], clips: [expect.objectContaining({ mode: "loop" })] });
  }
  const before = useAppStore.getState(), draft = before.clipDrafts[before.clipEditingKey!];
  if (draft.definition.kind !== "pattern" || draft.definition.source !== "controller") throw new Error("Expected controller");
  const point = draft.definition.payload.keypoints[0];
  before.setControllerSequencerKeypoint(draft.target.laneId, point.id, 0, 127);
  const current = useAppStore.getState();
  expect(current.clipDrafts[current.clipEditingKey!].definition).toMatchObject({ payload: { keypoints: expect.arrayContaining([expect.objectContaining({ id: point.id, value: 127 })]) } });
  expect(current.sequencer.clipArrangement).toEqual(before.sequencer.clipArrangement);
});

it("removes a source and its drafts without leaving dependent sync references", () => {
  const state = useAppStore.getState(), original = state.sequencer.tracks[0].id;
  addClipLane("sequencer", state.addSequencerTrack);
  const next = useAppStore.getState(), added = next.sequencer.tracks.slice(-1)[0].id;
  useAppStore.setState({ sequencer: { ...next.sequencer, tracks: next.sequencer.tracks.map(t => t.id === original ? { ...t, syncToTrackId: added } : t) } });
  removeClipLane(added);
  expect(useAppStore.getState().sequencer.tracks[0].syncToTrackId).toBeNull();
  expect(useAppStore.getState().clipEditingKey).toBeNull();
  expect(useAppStore.getState().sequencer.clipArrangement!.lanes.some(l => l.id === added)).toBe(false);
  arrangementHistoryStep(false);
  expect(useAppStore.getState().sequencer.tracks[0].syncToTrackId).toBe(added);
  arrangementHistoryStep(true);
  expect(useAppStore.getState().sequencer.tracks[0].syncToTrackId).toBeNull();
});

it.each((["sequencer", "score", "controller", "arpeggiator"] as SourceKind[]).flatMap(kind =>
  (["local", "all"] as const).map(scope => ({ kind, scope }))))("preserves $kind edits through audition, $scope scope and reload", ({ kind, scope }) => {
  const actions = useAppStore.getState();
  const create = { sequencer: actions.addSequencerTrack, score: () => addScoreTrack("Score"),
    drummer: actions.addDrummerSequencerTrack, controller: actions.addControllerSequencer, arpeggiator: actions.addArpeggiator };
  openClipEditor(addClipLane(kind, create[kind])!);
  const initial = useAppStore.getState(), key = initial.clipEditingKey!, target = initial.clipDrafts[key].target;
  const lane = initial.sequencer.clipArrangement!.lanes.find(l => l.id === target.laneId)!;
  const id = lane.id, source = sourceKeys[kind];
  // A second linked clip distinguishes a local save from a shared definition edit.
  lane.clips.push({ ...structuredClone(lane.clips[0]), id: "linked-clip", start: lane.clips[0].length,
    children: lane.clips[0].children.map(item => ({ ...item, id: "linked-child" })) });
  initial.sequencer.clipArrangement!.end = Math.max(initial.sequencer.clipArrangement!.end, lane.clips[0].length * 2);
  const original = structuredClone(lane.definitions[0]);
  const pads = structuredClone(initial.sequencer[source].find(t => t.id === id)!.pads);
  if (kind === "sequencer") {
    actions.setSequencerTrackStepNote(id, 0, 72);
    actions.setSequencerTrackStepChord(id, 0, "maj7");
    actions.setSequencerTrackStepVelocity(id, 0, 89);
    actions.setSequencerTrackStepTimingOffset(id, 0, 20);
  } else if (kind === "score") {
    updateScoreTrack(id, track => ({ ...track, pads: track.pads.map((pad, i) => i ? pad : { ...pad,
      notes: [{ id: "score-note", pitch: 67, velocity: 93, startTicks: 5040, durationTicks: 30240 }] }) }));
  } else if (kind === "controller") {
    actions.setControllerSequencerMode(id, "step");
    actions.setControllerSequencerStep(id, 2, 91);
    actions.setControllerSequencerMode(id, "gate");
    actions.setControllerSequencerGatePercent(id, 35);
    actions.setControllerSequencerStep(id, 0, 123);
    actions.setControllerSequencerStep(id, 1, "hold");
    const edited = useAppStore.getState().clipDrafts[key].definition;
    if (edited.kind !== "pattern" || edited.source !== "controller") throw Error("Missing controller draft");
    expect(edited.payload.gateSteps?.slice(0, 2)).toEqual([123, "hold"]);
    actions.setControllerSequencerMode(id, "curve");
    const point = clipEditorView(useAppStore.getState().sequencer, useAppStore.getState().clipDrafts[key]).controllerSequencers.find(t => t.id === id)!.keypoints[0];
    actions.setControllerSequencerKeypoint(id, point.id, 0, 123);
  } else {
    actions.updateArpeggiator(id, { pattern: "down", octaves: 3 });
  }
  const state = useAppStore.getState(), draft = state.clipDrafts[key];
  expect(draft.definition).not.toEqual(original);
  expect(state.sequencer[source].find(t => t.id === id)!.pads).toEqual(pads);
  expect(state.sequencer.clipArrangement!.lanes.find(l => l.id === id)!.definitions[0]).toEqual(original);
  const audition = clipAuditionState(state.sequencer, draft);
  expect(clipRuntimeView(audition.state)[source].find(t => t.id === id)!.pads[audition.sequence[0]]).toEqual(
    draft.definition.kind === "pattern" ? draft.definition.payload : null);
  setClipEditIntent(scope);
  renameClipPattern("Edited pattern");
  saveArrangementEdits();
  const saved = useAppStore.getState().sequencer;
  const restored = parseSequencerConfigSnapshot(buildSequencerConfigSnapshot(saved, []), [], null).sequencer;
  expect(restored.clipArrangement).toEqual(saved.clipArrangement);
  const restoredLane = restored.clipArrangement!.lanes.find(l => l.id === id)!;
  const schedule = runtimeSchedule(restored, restoredLane);
  const runtime = clipRuntimeView(restored)[source].find(t => t.id === id)!;
  expect(runtime.pads[schedule.clips[0].content[0].pad!]).toEqual(draft.definition.kind === "pattern" ? draft.definition.payload : null);
  expect(runtime.pads[schedule.clips[1].content[0].pad!]).toEqual(scope === "all" && draft.definition.kind === "pattern"
    ? draft.definition.payload : original.kind === "pattern" ? original.payload : null);
});


it.each(["local", "all"] as const)("keeps kick/snare rows independent through clip editing, audition and %s save", scope => {
  openClipEditor(addClipLane("drummer", useAppStore.getState().addDrummerSequencerTrack)!);
  const current = useAppStore.getState(), key = current.clipEditingKey!;
  const originalTrack = structuredClone(current.sequencer.drummerTracks[0]);
  const id = originalTrack.id, [kick, snare, ...others] = originalTrack.rows;
  const view = () => {
    const state = useAppStore.getState();
    return clipEditorView(state.sequencer, state.clipDrafts[key]).drummerTracks[0];
  };
  // The real UI reads row IDs and MIDI keys from this exact projection.
  expect(view().rows).toEqual(originalTrack.rows);
  current.setDrummerSequencerRowKey(id, view().rows[0].id, 35);
  current.setDrummerSequencerRowKey(id, view().rows[1].id, 38);
  others.forEach(row => current.removeDrummerSequencerRow(id, row.id));
  expect(view().rows).toEqual([{ id: kick.id, key: 35 }, { id: snare.id, key: 38 }]);
  current.toggleDrummerSequencerCell(id, kick.id, 0, true);
  current.toggleDrummerSequencerCell(id, snare.id, 4, true);
  current.toggleDrummerSequencerCell(id, kick.id, 0, false);
  expect(view().pads[0].rows.map(row => row.steps[0].active)).toEqual([false, false]);
  expect(view().pads[0].rows.map(row => row.steps[4].active)).toEqual([false, true]);
  current.toggleDrummerSequencerCell(id, kick.id, 0, true);
  current.setDrummerSequencerCellVelocity(id, kick.id, 0, 96);
  expect(view().pads[0].rows[1].steps[4].velocity).toBe(127);

  const state = useAppStore.getState(), draft = state.clipDrafts[key];
  expect(state.sequencer.drummerTracks[0].pads).toEqual(originalTrack.pads);
  const authoredDefinition = state.sequencer.clipArrangement!.lanes.find(l => l.id === id)!.definitions[0];
  expect(authoredDefinition).toMatchObject({ payload: originalTrack.pads[0] });
  const audition = clipAuditionState(state.sequencer, draft);
  const runtime = clipRuntimeView(audition.state);
  const tracks = buildDrummerRowTrackConfigs(runtime.drummerTracks[0]);
  expect(tracks.map(t => t.track_id)).toEqual([`drumrow:${id}:${kick.id}`, `drumrow:${id}:${snare.id}`]);
  expect(new Set(tracks.map(t => t.track_id)).size).toBe(2);
  const pad = audition.sequence[0];
  expect(tracks[0].pads![pad].steps[0]).toMatchObject({ note: 35, velocity: 96 });
  expect(tracks[0].pads![pad].steps[4]).toMatchObject({ note: null });
  expect(tracks[1].pads![pad].steps[0]).toMatchObject({ note: null });
  expect(tracks[1].pads![pad].steps[4]).toMatchObject({ note: 38 });
  const config = attachClipSchedules(audition.state, { timing: tracks[0].timing!, step_count: 8, tracks, controller_tracks: [], score_tracks: [] });
  expect(config.tracks.every(t => t.clip_schedule?.clips.length === 1)).toBe(true);
  setClipEditIntent(scope);
  renameClipPattern("Kick and snare");
  saveArrangementEdits();
  const saved = useAppStore.getState().sequencer;
  const restored = parseSequencerConfigSnapshot(buildSequencerConfigSnapshot(saved, []), [], null).sequencer;
  expect(restored.drummerTracks[0].rows).toEqual(view().rows);
  const played = buildDrummerRowTrackConfigs(clipRuntimeView(restored).drummerTracks[0]);
  const lane = restored.clipArrangement!.lanes.find(l => l.id === id)!;
  const savedPad = runtimeSchedule(restored, lane).clips[0].content[0].pad!;
  expect(played[0].pads![savedPad].steps[0]).toMatchObject({ note: 35, velocity: 96 });
  expect(played[1].pads![savedPad].steps[4]).toMatchObject({ note: 38 });
});

it('attaches song and audition schedules to CLI drum rows with more than eight clip patterns', () => {
  addClipLane('drummer', useAppStore.getState().addDrummerSequencerTrack);
  const state = structuredClone(useAppStore.getState().sequencer);
  const track = state.drummerTracks[0];
  const lane = state.clipArrangement!.lanes.find(l => l.id === track.id)!;
  const original = lane.definitions[0];
  if (original.kind !== 'pattern' || original.source !== 'drummer') throw Error('Expected drum pattern');
  const rowId = `${track.id}:key35:generated`;
  const oldRowId = track.rows[0].id;
  track.rows[0] = { id: rowId, key: 35 };
  lane.definitions = Array.from({ length: 12 }, (_, i) => ({
    ...structuredClone(original), id: `pattern-${i}`,
    payload: { ...structuredClone(original.payload), rows: original.payload.rows.map(row => ({
      ...structuredClone(row), rowId: row.rowId === oldRowId ? rowId : row.rowId
    })) }
  }));
  lane.clips[0].children = [{ id: 'last-pattern', definitionId: 'pattern-11' }];
  const compile = (input: typeof state) => {
    const tracks = buildDrummerRowTrackConfigs(clipRuntimeView(input).drummerTracks[0]);
    return attachClipSchedules(input, { timing: tracks[0].timing!, step_count: 8, tracks, controller_tracks: [] });
  };
  const config = compile(state);
  expect(config.tracks.every(t => t.pads?.length === 12)).toBe(true);
  for (const t of config.tracks) expect(t.clip_schedule?.clips[0].content[0].pad).toBe(11);
  const target = { laneId: lane.id, clipId: lane.clips[0].id, path: ['last-pattern'], pass: 0 };
  const audition = clipAuditionState(state, { target, baseRevision: state.clipArrangement!.revision, definition: structuredClone(lane.definitions[11]) });
  for (const t of compile(audition.state).tracks) {
    expect(t.clip_schedule).toBeDefined();
    expect(t.audition_schedule?.clips[0].content[0].pad).toBe(12);
  }
});

it("keeps a child's complete device, earlier edits and sync references through deletion, reload and Undo", async () => {
  const { addInstrumentLane, commitClipArrangement } = await import("./clipActions");
  const { instrumentRows, instrumentPlaybackState } = await import("../lib/clipArranger/instrumentLanes");
  const { authoredFormatVersions } = await import("./appStoreModel");
  const state = () => useAppStore.getState();
  const binding = {id:"piano", patchId:"patch", midiChannel:1, level:10, effectRoutes:[], effectSourceIds:[]};
  useAppStore.setState({sequencerInstruments:[binding]});
  const original = state().sequencer.clipArrangement!;
  commitClipArrangement({...original, end: original.end + 20160, revision: original.revision + 1}, "Longer song");
  const id = addInstrumentLane("score", binding.id)!;
  const model = state().sequencer.clipArrangement!;
  const child = model.lanes.find(l => l.id === id)!;
  expect(child.clips).toEqual([]);
  expect(instrumentRows(model.lanes, state().sequencer, [binding]).find(row => row.instrument)?.lanes.map(l => l.id)).toContain(id);
  const pattern = child.definitions[0];
  const clip = {id:"piano-notes", name:"Chords", length:20160, start:0, offset:0, mode:"once" as const,
    children:[{id:"notes-use", definitionId:pattern.id}]};
  commitClipArrangement({...model, lanes:model.lanes.map(l => l === child ? {...l, clips:[clip]} : l)}, "Add chords");
  useAppStore.setState({sequencer:{...state().sequencer, tracks:state().sequencer.tracks.map(t=>({...t, syncToTrackId:id}))}});
  const device = state().sequencer.scoreTracks.find(t=>t.id===id);
  removeClipLane(id);
  expect(state().sequencer.tracks[0].syncToTrackId).toBeNull();
  expect(state().sequencer.clipHistory!.entries.map(e=>e.label)).toEqual(["Longer song","Add instrument lane","Add chords","Remove instrument lane"]);
  const snapshot = buildSequencerConfigSnapshot(state().sequencer, [binding]);
  expect(snapshot.version).toBe(31);
  expect(authoredFormatVersions(state().sequencer,[binding]).recovery).toBe(13);
  const {sequencer} = parseSequencerConfigSnapshot(snapshot, [], null);
  useAppStore.setState({sequencer, activeSessionState:"running"});
  expect(() => arrangementHistoryStep(false)).toThrow(/Stop/);
  expect(addInstrumentLane("drummer", binding.id)).toBeUndefined();
  useAppStore.setState({activeSessionState:"idle"});
  arrangementHistoryStep(false);
  expect(state().sequencer.clipArrangement!.lanes.find(l=>l.id===id)?.clips).toEqual([clip]);
  expect(state().sequencer.scoreTracks.find(t=>t.id===id)).toEqual(device);
  expect(state().sequencer.tracks[0].syncToTrackId).toBe(id);
  arrangementHistoryStep(true);
  expect(state().sequencer.scoreTracks.some(t=>t.id===id)).toBe(false);
  arrangementHistoryStep(false);
  state().updateSequencerInstrumentChannel(binding.id, 5);
  expect(state().sequencer.scoreTracks.find(t=>t.id===id)?.midiChannel).toBe(5);
  state().removeSequencerInstrument(binding.id);
  const replacement = {...binding,id:"new-piano",midiChannel:5};
  expect(instrumentPlaybackState(state().sequencer,[replacement]).scoreTracks.some(t=>t.id===id)).toBe(false);
  expect(state().sequencer.clipArrangement!.lanes.find(l=>l.id===id)?.clips).toEqual([clip]);
  const {assignInstrumentGroup} = await import("./clipActions");
  useAppStore.setState({sequencerInstruments:[replacement]});
  await assignInstrumentGroup(binding.id, replacement.id);
  useAppStore.setState({activeSessionState:"running"});
  expect(() => arrangementHistoryStep(false)).toThrow(/Stop/);
  useAppStore.setState({activeSessionState:"idle"});
  arrangementHistoryStep(false);
  expect(instrumentPlaybackState(state().sequencer,[replacement]).scoreTracks.some(t=>t.id===id)).toBe(false);
  arrangementHistoryStep(true);
  expect(instrumentPlaybackState(state().sequencer,[replacement]).scoreTracks.find(t=>t.id===id)?.midiChannel).toBe(5);
});

it("keeps legacy arpeggiator inputs and ambiguous instrument channels as standalone arranger lanes", async () => {
  const { instrumentRows } = await import("../lib/clipArranger/instrumentLanes");
  const state = useAppStore.getState().sequencer, lanes = state.clipArrangement!.lanes;
  const owner = {id:"one",patchId:"p",level:10,midiChannel:state.tracks[0].midiChannel,effectRoutes:[],effectSourceIds:[]};
  expect(instrumentRows(lanes,state,[owner,{...owner,id:"two"}])[0].instrument).toBeUndefined();
  const arp = {...state.arpeggiators[0], inputChannel:owner.midiChannel};
  expect(instrumentRows(lanes,{...state,arpeggiators:[arp]},[owner])[0].instrument).toBeUndefined();
  expect(instrumentRows([],state,[owner])).toEqual([{ownerId:owner.id,instrument:owner,lanes:[],automation:[]}]);
});

it("saves an older song's unambiguous parallel lanes with stable ownership on first save", () => {
  const state = useAppStore.getState().sequencer;
  const [first] = state.tracks;
  const binding = {id: "piano", patchId: "patch", midiChannel: first.midiChannel, level: 10, effectRoutes: [], effectSourceIds: []};
  const seq = {...state, tracks: [first, {...structuredClone(first), id: "countermelody"}]};
  seq.clipArrangement = migrateClipArrangement(seq).model!;
  const snapshot = buildSequencerConfigSnapshot(seq, [binding]);
  expect(snapshot.version).toBe(31);
  const restored = parseSequencerConfigSnapshot(snapshot, [], null).sequencer;
  expect(restored.clipArrangement!.lanes.map(l => [l.id, l.instrumentId])).toEqual([[first.id, "piano"], ["countermelody", "piano"]]);
  expect(buildSequencerConfigSnapshot(state, [binding]).version).toBeLessThan(31);
});

it("routes Melodic and Score chords by identity, transfers them on removal and restores the ARP after reload", async () => {
  const { addChordLane, assignNoteDestination } = await import("./clipActions");
  const { buildBackendArpeggiatorConfigs } = await import("../appOrchestration");
  const state = useAppStore.getState;
  const binding = { id: "synth", patchId: "patch", midiChannel: 6, level: 10, effectRoutes: [], effectSourceIds: [] };
  useAppStore.setState({ sequencerInstruments: [binding] });
  const id = addClipLane("arpeggiator", state().addArpeggiator)!.laneId;
  const lanes = () => state().sequencer.clipArrangement!.lanes;
  const chords = () => lanes().filter(l => l.arpeggiatorId === id);
  expect(chords()).toHaveLength(0);
  state().updateArpeggiator(id, { inputChannel: 5, targetChannel: 6 });
  const melodic = addChordLane("sequencer", id)!;
  const score = addChordLane("score", id)!;
  const notes = () => [...state().sequencer.tracks, ...state().sequencer.scoreTracks].filter(t => [melodic, score].includes(t.id));
  expect(notes().map(t => t.midiChannel)).toEqual([5, 5]);
  expect(chords().map(l => l.clips[0].start)).toEqual([0, 0]);
  const clips = chords().map(l => l.clips);
  state().updateSequencerInstrumentChannel(binding.id, 5);
  expect(state().sequencerInstruments[0].midiChannel).toBe(6);
  state().updateArpeggiator(id, { inputChannel: 7 });
  state().updateSequencerInstrumentChannel(binding.id, 8);
  expect(notes().map(t => t.midiChannel)).toEqual([7, 7]);
  const wire = () => buildBackendArpeggiatorConfigs(state().sequencer, undefined, state().sequencerInstruments).find(a => a.arpeggiator_id === id);
  expect(wire()).toMatchObject({ input_channel: 7, target_channel: 8, processing_mode: "active" });
  assignNoteDestination(score, 8);
  expect(chords()).toHaveLength(1);
  arrangementHistoryStep(false);
  expect(chords()).toHaveLength(2);
  removeClipLane(id);
  expect(notes().map(t => t.midiChannel)).toEqual([8, 8]);
  expect(lanes().filter(l => l.instrumentId === binding.id).map(l => l.clips)).toEqual(clips);
  const snapshot = JSON.parse(JSON.stringify(state().buildSequencerConfigSnapshot()));
  expect(snapshot.version).toBe(35);
  const restored = parseSequencerConfigSnapshot(snapshot, [], null).sequencer;
  useAppStore.setState({ sequencer: restored });
  arrangementHistoryStep(false);
  expect(chords().map(l => l.clips)).toEqual(clips);
  expect(notes().map(t => t.midiChannel)).toEqual([7, 7]);
  expect(wire()).toMatchObject({ input_channel: 7, target_channel: 8 });
  arrangementHistoryStep(true);
  expect(notes().map(t => t.midiChannel)).toEqual([8, 8]);
  arrangementHistoryStep(false);
  state().removeSequencerInstrument(binding.id);
  useAppStore.setState({ sequencerInstruments: [{ ...binding, id: "replacement", midiChannel: 8 }] });
  expect(wire()?.processing_mode).toBe("mute");
  state().updateArpeggiator(id, { targetChannel: 8 });
  expect(wire()?.processing_mode).toBe("active");
});

it("restores a free channel when undoing an ARP assignment after reload", async () => {
  const { assignNoteDestination } = await import("./clipActions");
  const state = useAppStore.getState;
  const track = () => state().sequencer.tracks[0];
  const original = track().midiChannel;
  const id = addClipLane("arpeggiator", state().addArpeggiator)!.laneId;
  const input = state().sequencer.arpeggiators.find(a => a.id === id)!.inputChannel;
  expect(input).not.toBe(original);
  assignNoteDestination(track().id, input);
  expect(track().midiChannel).toBe(input);
  const snapshot = JSON.parse(JSON.stringify(state().buildSequencerConfigSnapshot()));
  useAppStore.setState({ sequencer: parseSequencerConfigSnapshot(snapshot, [], null).sequencer });
  arrangementHistoryStep(false);
  expect(track().midiChannel).toBe(original);
  arrangementHistoryStep(true);
  expect(track().midiChannel).toBe(input);
});

it("refuses occupied ARP inputs and reports exhausted channel capacity", () => {
  const state = useAppStore.getState;
  const bindings = Array.from({length: 15}, (_,i) => ({id: String(i), patchId: "p", midiChannel: i+1, level: 10, effectRoutes: [], effectSourceIds: []}));
  useAppStore.setState({ sequencerInstruments: bindings, sequencer: { ...state().sequencer, arpeggiators: [] } });
  state().addArpeggiator();
  const arp = state().sequencer.arpeggiators[0];
  expect(arp.inputChannel).toBe(16);
  state().updateArpeggiator(arp.id, { inputChannel: 6 });
  expect(state().sequencer.arpeggiators[0].inputChannel).toBe(16);
  state().addArpeggiator();
  expect(state().sequencer.arpeggiators).toHaveLength(1);
  expect(state().error).toBeTruthy();
});

it.each(["sequencer", "score", "drummer", "controller"] as const)(
  "keeps earlier edits and restores a standalone %s track after reload", async kind => {
    const { commitClipArrangement } = await import("./clipActions");
    const state = useAppStore.getState;
    const actions = state();
    const create = { sequencer: actions.addSequencerTrack, score: () => addScoreTrack("Score"),
      drummer: actions.addDrummerSequencerTrack, controller: actions.addControllerSequencer };
    const { laneId } = addClipLane(kind, create[kind])!;
    const initial = state().sequencer.clipArrangement!;
    commitClipArrangement({ ...initial, revision: initial.revision + 1, end: initial.end + 20160 }, "Extend song");
    const before = state().sequencer;
    const key = sourceKeys[kind];
    removeClipLane(laneId);
    const removed = state().sequencer;
    expect(removed.clipHistory?.entries.map(e => e.label)).toEqual(["Extend song", "Remove track"]);
    expect(removed[key].some(t => t.id === laneId)).toBe(false);
    const snapshot = JSON.parse(JSON.stringify(buildSequencerConfigSnapshot(removed, [])));
    useAppStore.setState({ sequencer: parseSequencerConfigSnapshot(snapshot, [], null).sequencer });
    arrangementHistoryStep(false);
    expect(state().sequencer.clipArrangement).toEqual(before.clipArrangement);
    expect(state().sequencer[key].map(t => t.id)).toEqual(before[key].map(t => t.id));
    arrangementHistoryStep(false);
    expect(state().sequencer.clipArrangement).toEqual(initial);
    arrangementHistoryStep(true);
    arrangementHistoryStep(true);
    expect(state().sequencer.clipArrangement).toEqual(removed.clipArrangement);
    expect(state().sequencer[key].some(t => t.id === laneId)).toBe(false);
  }
);

it.each([false, true])("keeps ARP routing when deleting a shared row (populated %s) across reload, Undo and Redo", async populated => {
  const { addChordLane, addInstrumentLane, deleteInstrumentGroup, assignNoteDestination } = await import("./clipActions");
  const { instrumentRows } = await import("../lib/clipArranger/instrumentLanes");
  const { buildBackendArpeggiatorConfigs } = await import("../appOrchestration");
  const state = useAppStore.getState;
  const binding = { id: "synth", patchId: "patch", midiChannel: 6, level: 10, effectRoutes: [], effectSourceIds: [] };
  useAppStore.setState({ sequencerInstruments: [binding] });
  const arp = addClipLane("arpeggiator", state().addArpeggiator)!.laneId;
  state().updateArpeggiator(arp, { inputChannel: 5, targetChannel: 6 });
  const chord = addChordLane("score", arp)!;
  const ids = populated ? [addInstrumentLane("drummer", binding.id)!] : [];
  const before = state();
  const lanes = () => state().sequencer.clipArrangement!.lanes;
  const rows = () => instrumentRows(lanes(), state().sequencer, state().sequencerInstruments);
  const check = (visible: boolean) => {
    expect(rows().some(row => row.ownerId === binding.id)).toBe(visible);
    expect(rows().find(row => row.arp?.id === arp)?.lanes.map(l => l.id)).toEqual([arp, chord]);
    expect(lanes().find(l => l.id === arp)?.targetInstrumentId).toBe(binding.id);
    expect(buildBackendArpeggiatorConfigs(state().sequencer, undefined, state().sequencerInstruments)
      .find(a => a.arpeggiator_id === arp)).toMatchObject({ input_channel: 5, target_channel: 6, processing_mode: "active" });
  };
  check(true);
  deleteInstrumentGroup(binding.id, ids);
  expect(state().sequencerInstruments).toBe(before.sequencerInstruments);
  expect(state().mixer).toBe(before.mixer);
  expect(state().audioGraph).toBe(before.audioGraph);
  check(false);
  const snapshot = JSON.parse(JSON.stringify(state().buildSequencerConfigSnapshot()));
  const parsed = parseSequencerConfigSnapshot(snapshot, [], null);
  useAppStore.setState({ sequencer: parsed.sequencer, sequencerInstruments: parsed.instruments });
  check(false);
  arrangementHistoryStep(false);
  check(true);
  expect(rows().find(row => row.ownerId === binding.id)?.lanes.map(l => l.id)).toEqual(ids);
  arrangementHistoryStep(true);
  check(false);
  assignNoteDestination(state().sequencer.tracks[0].id, 6);
  check(true);
  arrangementHistoryStep(false);
  check(false);
});

it("keeps an independent controller routed when hiding an empty instrument row", async () => {
  const { deleteInstrumentGroup, addInstrumentLane } = await import("./clipActions");
  const state = useAppStore.getState;
  const binding = { id: "pad", patchId: "synth", midiChannel: 9, level: 10, effectRoutes: [], effectSourceIds: [] };
  useAppStore.setState({ sequencerInstruments: [binding] });
  const { laneId } = addClipLane("controller", state().addControllerSequencer)!;
  const before = state().sequencer;
  useAppStore.setState({ sequencer: { ...before, controllerSequencers: before.controllerSequencers.map(t =>
    t.id === laneId ? { ...t, targetChannels: [9] } : t) } });
  deleteInstrumentGroup(binding.id, []);
  expect(state().sequencer.clipArrangement!.hiddenInstrumentIds).toEqual([binding.id]);
  expect(state().sequencerInstruments).toEqual([binding]);
  expect(state().sequencer.controllerSequencers.find(t => t.id === laneId)?.targetChannels).toEqual([9]);
  addInstrumentLane("sequencer", binding.id);
  expect(state().sequencer.clipArrangement!.hiddenInstrumentIds).toBeUndefined();
  arrangementHistoryStep(false);
  expect(state().sequencer.clipArrangement!.hiddenInstrumentIds).toEqual([binding.id]);
  arrangementHistoryStep(false);
  expect(state().sequencer.clipArrangement!.hiddenInstrumentIds).toBeUndefined();
});

it.each(["score", "sequencer", "drummer"] as const)("moves and detaches a %s track with reversible, persistent ownership", async kind => {
  const { assignNoteDestination } = await import("./clipActions");
  const { instrumentRows } = await import("../lib/clipArranger/instrumentLanes");
  const { compileSequencerConfig } = await import("../sequencerConfig");
  const state = useAppStore.getState;
  const bindings = ["piano", "strings"].map((id, index) => ({ id, patchId: id, midiChannel: index + 5, level: 10, effectRoutes: [], effectSourceIds: [] }));
  useAppStore.setState({ sequencerInstruments: bindings });
  const create = { score: () => addScoreTrack("Score"), sequencer: state().addSequencerTrack, drummer: state().addDrummerSequencerTrack };
  const id = addClipLane(kind, create[kind], { instrumentId: "piano" })!.laneId;
  const lane = () => state().sequencer.clipArrangement!.lanes.find(l => l.id === id)!;
  const device = () => state().sequencer[sourceKeys[kind]].find(t => t.id === id)!;
  const original = structuredClone(lane());
  const { buildPersistedAppStateSnapshot, normalizeSequencerState } = await import("./appStoreModel");
  const { buildPerformanceExportPayload, parsePerformanceExportPayload } = await import("../lib/bundleImportExport");
  expect(original.clips).toHaveLength(1);
  expect(device().midiChannel).toBe(5);
  assignNoteDestination(id, { instrumentId: "strings" });
  expect(device().midiChannel).toBe(6);
  expect(lane()).toEqual({ ...original, instrumentId: "strings" });
  expect(state().sequencerInstruments).toEqual(bindings);
  assignNoteDestination(id, { unassigned: true });
  const persisted = JSON.parse(JSON.stringify(buildPersistedAppStateSnapshot(state())));
  const recovered = normalizeSequencerState(persisted.sequencer);
  expect(recovered.clipArrangement?.lanes.find(l => l.id === id)).toEqual(lane());
  const snapshot = state().buildSequencerConfigSnapshot();
  const bundle = buildPerformanceExportPayload({ snapshot, selectedPatches: [], performanceName: "Detached", performanceDescription: "" });
  const saved = parsePerformanceExportPayload(JSON.parse(JSON.stringify(bundle.payload)))!;
  useAppStore.setState({ sequencer: parseSequencerConfigSnapshot(saved.performance.config, [], null).sequencer });
  const rows = instrumentRows([lane()], state().sequencer, bindings);
  expect(rows.find(r => r.lanes.length)?.ownerId).toBeUndefined();
  expect(rows.filter(r => r.instrument)).toHaveLength(2);
  for (const mode of ["runtime", "export"] as const) {
    const wire = compileSequencerConfig(state().sequencer, bindings, mode, true, () => "too many tracks");
    expect(JSON.stringify(wire)).not.toContain(id);
  }
  arrangementHistoryStep(false);
  expect(lane().instrumentId).toBe("strings");
  arrangementHistoryStep(false);
  expect(lane()).toEqual(original);
  expect(device().midiChannel).toBe(5);
  arrangementHistoryStep(true);
  arrangementHistoryStep(true);
  expect(lane().instrumentId).toBe(id);
  assignNoteDestination(id, { instrumentId: "piano" });
  expect(lane()).toEqual(original);
});

it("keeps silent creation separate from advanced MIDI routing through redo and reload", async () => {
  const { assignNoteDestination } = await import("./clipActions");
  const state = useAppStore.getState;
  const id = addClipLane("score", () => addScoreTrack("Score"), { unassigned: true })!.laneId;
  const lane = () => state().sequencer.clipArrangement!.lanes.find(l => l.id === id);
  expect(lane()?.instrumentId).toBe(id);
  arrangementHistoryStep(false);
  expect(lane()).toBeUndefined();
  arrangementHistoryStep(true);
  assignNoteDestination(id, { channel: 14 });
  arrangementHistoryStep(false);
  expect(lane()?.instrumentId).toBe(id);
  const saved = JSON.parse(JSON.stringify(state().buildSequencerConfigSnapshot()));
  useAppStore.setState({ sequencer: parseSequencerConfigSnapshot(saved, [], null).sequencer });
  arrangementHistoryStep(true);
  expect(lane()?.instrumentId).toBeUndefined();
  expect(state().sequencer.scoreTracks.find(t => t.id === id)?.midiChannel).toBe(14);
});

it("replaces a melodic pitch and chord together in the draft, keeping step expression", () => {
  const { sequencer, setSequencerTrackStepNote, setSequencerTrackStepStrum, setSequencerTrackStepTimingOffset } = useAppStore.getState();
  const lane = sequencer.clipArrangement!.lanes[0], clip = lane.clips[0];
  openClipEditor({ laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 });
  setSequencerTrackStepStrum(lane.id, 0, "down", 48);
  setSequencerTrackStepTimingOffset(lane.id, 0, 15);
  const check = (chord: string) => {
    const s = useAppStore.getState();
    expect(s.clipDrafts[s.clipEditingKey!].definition).toMatchObject({ payload: { steps: expect.arrayContaining([
      expect.objectContaining({ note: 62, chord, strumDirection: "down", strumSpreadPercent: 48, timingOffsetPercent: 15 })
    ]) } });
    expect(s.sequencer.clipArrangement).toEqual(sequencer.clipArrangement);
  };
  setSequencerTrackStepNote(lane.id, 0, 62, "min7");
  check("min7");
  setSequencerTrackStepNote(lane.id, 0, 62, "none");
  check("none");
});

it("routes a configurable CC exclusively to its rack instrument through channel changes and history", async () => {
  const { addInstrumentLane, deleteInstrumentGroup } = await import("./clipActions");
  const { compileSequencerConfig } = await import("../sequencerConfig");
  const state = useAppStore.getState;
  const binding = { id: "synth", patchId: "patch", midiChannel: 6, level: 10, effectRoutes: [], effectSourceIds: [] };
  useAppStore.setState({ sequencerInstruments: [binding] });
  const id = addInstrumentLane("controller", binding.id)!;
  const track = () => state().sequencer.controllerSequencers.find(t => t.id === id);
  expect(track()?.targetChannels).toEqual([6]);
  state().setControllerSequencerTargetChannels(id, [2, 6]);
  state().setControllerSequencerNumber(id, 24);
  expect(track()).toMatchObject({ targetChannels: [6], controllerNumber: 24 });
  state().updateSequencerInstrumentChannel(binding.id, 5);
  expect(track()?.targetChannels).toEqual([5]);
  const wire = (mode: "runtime" | "export") => compileSequencerConfig(state().sequencer, state().sequencerInstruments,
    mode, true, () => "Too many tracks").controller_tracks.find(t => t.track_id === id);
  for (const mode of ["runtime", "export"] as const)
    expect(wire(mode)).toMatchObject({ target_channels: [5], controller_number: 24 });
  deleteInstrumentGroup(binding.id, [id]);
  expect(track()).toBeUndefined();
  const snapshot = buildSequencerConfigSnapshot(state().sequencer, state().sequencerInstruments);
  const { sequencer } = parseSequencerConfigSnapshot(snapshot, [], null);
  useAppStore.setState({ sequencer });
  arrangementHistoryStep(false);
  expect(track()).toMatchObject({ targetChannels: [5], controllerNumber: 24 });
  useAppStore.setState({ sequencerInstruments: [{ ...binding, id: "replacement", midiChannel: 5 }] });
  expect(wire("runtime")).toBeUndefined();
  expect(wire("export")).toBeUndefined();
});


it("restores a deleted rack with its destination library ID and controller overrides after transfer", async () => {
  const { addInstrumentLane, deleteInstrumentGroup } = await import("./clipActions");
  const { historyRackBindings, remapSnapshotPatchIds } = await import("../lib/patchCatalog");
  const state = useAppStore.getState;
  const binding = { id: "kit", patchId: "old-kit", midiChannel: 6, level: 10,
    effectRoutes: [], effectSourceIds: [], performanceControllerValues: { attack: 0.12 },
    performanceControllerMidiCCs: { attack: 20 } };
  useAppStore.setState({ sequencerInstruments: [binding] });
  const id = addInstrumentLane("drummer", binding.id)!;
  deleteInstrumentGroup(binding.id, [id]);
  expect(state().sequencerInstruments).toEqual([]);
  const saved = state().buildSequencerConfigSnapshot();
  const imported = remapSnapshotPatchIds(saved, new Map([["old-kit", "new-kit"]]), []);
  expect(historyRackBindings(saved)[0].patchId).toBe("old-kit");
  expect(historyRackBindings(imported)[0].patchId).toBe("new-kit");
  const { sequencer } = parseSequencerConfigSnapshot(JSON.parse(JSON.stringify(imported)), [], null);
  useAppStore.setState({ sequencer });
  arrangementHistoryStep(false);
  expect(state().sequencerInstruments[0]).toMatchObject({ ...binding, patchId: "new-kit" });
  expect(state().sequencer.drummerTracks.some(t => t.id === id)).toBe(true);
  arrangementHistoryStep(true);
  expect(state().sequencerInstruments).toEqual([]);
});

it("recovers the only sample owner through native import, Undo, active runtime assignments and Redo", async () => {
  const { importedSampler } = await import("../../tests/samplePlayerFixture");
  const sample = (await import("../../../backend/tests/fixtures/sample_player/performance.json")).default;
  const definition = (await import("../../../backend/tests/fixtures/patches/sample_player.patch.json")).default;
  const { addInstrumentLane, deleteInstrumentGroup } = await import("./clipActions");
  const { historyRackBindings } = await import("../lib/patchCatalog");
  const { buildPerformanceExportPayload, parsePerformanceExportPayload, resolveImportedPerformanceConfig,
    extractImportPatchDefinitions, resolvePatchImportOperation, planPatchImports } = await import("../lib/bundleImportExport");
  const { normalizeSessionInstrumentAssignments, buildPersistedAppStateSnapshot, normalizeSequencerState } = await import("./appStoreModel");
  const state = useAppStore.getState;
  const patch = importedSampler();
  const original = parseSequencerConfigSnapshot(sample, [patch], null).instruments[0];
  const binding = { ...original, midiChannel: 6 };
  useAppStore.setState({ patches: [patch], sequencerInstruments: [binding] });
  const lane = addInstrumentLane("drummer", binding.id)!;
  deleteInstrumentGroup(binding.id, [lane]);
  const assignment = () => normalizeSessionInstrumentAssignments(state().sequencerInstruments);
  expect(assignment).toThrow(/at least one sequencer instrument/);
  const snapshot = state().buildSequencerConfigSnapshot();
  expect(snapshot.sampleAssets).toBeUndefined();
  expect(historyRackBindings(snapshot)[0].sampleAssets).toEqual(binding.sampleAssets);
  const recovery = JSON.parse(JSON.stringify(buildPersistedAppStateSnapshot(state())));
  useAppStore.setState({ sequencer: normalizeSequencerState(recovery.sequencer) });
  arrangementHistoryStep(false);
  expect(state().sequencerInstruments[0].sampleAssets).toEqual(binding.sampleAssets);
  arrangementHistoryStep(true);
  const [source] = extractImportPatchDefinitions({ ...definition, sourcePatchId: patch.id });
  const create = resolvePatchImportOperation(source, [], new Map());
  if (create.type !== "create") throw Error("Expected sample player creation");
  const selectedPatches = [{ ...create.payload, id: patch.id, created_at: "", updated_at: "" }];
  const { payload } = buildPerformanceExportPayload({ snapshot, selectedPatches, performanceName: "Sample recovery", performanceDescription: "" });
  const exported = parsePerformanceExportPayload(JSON.parse(JSON.stringify(payload)))!;
  const { patchIdMap, catalog } = planPatchImports(exported.patch_definitions, [], new Map());
  const config = resolveImportedPerformanceConfig(exported, patchIdMap, catalog);
  const transferred = parseSequencerConfigSnapshot(config, catalog, null);
  expect(catalog[0].id).not.toBe(patch.id);
  useAppStore.setState({ patches: catalog, sequencer: transferred.sequencer, sequencerInstruments: transferred.instruments });
  expect(assignment).toThrow(/at least one sequencer instrument/);
  arrangementHistoryStep(false);
  const [active] = assignment();
  expect(active.patch_id).toBe(catalog[0].id);
  expect(active.sample_map).toEqual(normalizeSessionInstrumentAssignments([binding])[0].sample_map);
  expect(state().buildSequencerConfigSnapshot().sampleAssets).toEqual(binding.sampleAssets);
  arrangementHistoryStep(true);
  expect(assignment).toThrow(/at least one sequencer instrument/);
  expect(historyRackBindings(state().buildSequencerConfigSnapshot())[0].sampleAssets).toEqual(binding.sampleAssets);
});
