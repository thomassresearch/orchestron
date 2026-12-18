import { beforeEach, expect, it } from "vitest";
import { useAppStore } from "./useAppStore";
import { addInstrumentLane, openClipEditor, removeClipLane, updateClipDraft } from "./clipActions";
import { applyOccurrenceTransposition, replaceOccurrence } from "../lib/clipArranger/occurrenceEdits";
import { applyStructure, beginStructure } from "../lib/clipArranger/structure";
import { inspectArrangementOccurrence, stageOccurrenceEdit, arrangementHistoryStep, arrangementPlayback, cancelArrangementEdits, flushArrangementEditors, saveArrangementEdits, stageArrangement, stageClipWindowEdit, withTrackSetup } from "./arrangementEdits";
import { useArrangementEdits, workingArrangement } from "../lib/clipArranger/editSession";
import { useStructureDraft } from "../lib/clipArranger/structureStore";
import { arrangementTimings, migrateClipArrangement } from "../lib/clipArranger/migration";
import { definitionAt, editClipWindows, duplicateClip, resolvedWindowIds, updateClip } from "../lib/clipArranger/operations";
import { prepareClipTransfer } from "../lib/clipArranger/clipboard";
import { transposeFingerprint, readTransposePlan } from "../lib/clipArranger/transposeEdits";
import { QUARTER_TICKS as Q, type Clip, type OccurrenceTarget } from "../lib/clipArranger/model";

const state = useAppStore.getState;
const authored = () => state().sequencer.clipArrangement!;
const working = () => workingArrangement(state().sequencer)!;
const timings = () => arrangementTimings(state().sequencer);
const history = () => state().sequencer.clipHistory;
const preview = () => arrangementPlayback(state().sequencer, state().clipDrafts, null, useStructureDraft.getState().draft).state.clipArrangement!;

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  const seq = structuredClone(state().sequencer), a = seq.tracks[0];
  a.padLoopEnabled = true;
  a.padLoopPattern = {groups:[], superGroups:[], rootSequence:[{type:"pad",padIndex:0}]};
  seq.tracks = [a, {...structuredClone(a), id:"second", name:"Second"}];
  seq.clipArrangement = migrateClipArrangement(seq).model!;
  for (const lane of seq.clipArrangement.lanes) lane.cycleTicks = null;
  const second = seq.clipArrangement.lanes[1];
  second.clips.push({...structuredClone(second.clips[0]), id:"linked", children:second.clips[0].children.map((item,i)=>({...item,id:"linked-"+i})), start:8*Q});
  seq.clipArrangement.end = 24*Q;
  useAppStore.setState({sequencer:seq});
  useArrangementEdits.setState({session:null});
  useStructureDraft.setState({draft:null});
});

function target(laneId:string, clip:Clip):OccurrenceTarget {
  return {laneId, clipId:clip.id, pass:0, path:[clip.children[0].id]};
}
function note(location:OccurrenceTarget, scope:"all"|"local", pitch:number) {
  openClipEditor(location,scope);
  const pattern = state().clipDrafts[state().clipEditingKey!].definition;
  if (pattern.kind!=="pattern" || pattern.source!=="sequencer") throw Error("Expected a melodic pattern");
  updateClipDraft({...pattern,payload:{...pattern.payload,steps:pattern.payload.steps.map((s,i)=>i?s:{...s,note:pitch})}});
}
it("moves all passes of a window with a pending local note edit and restores the draft in one Undo", () => {
  const before = authored(), [source, destination] = before.lanes;
  const clip = source.clips[0];
  Object.assign(clip, { mode: "loop", length: 12 * Q });
  note({ ...target(source.id, clip), pass: 1 }, "local", 89);
  const drafts = state().clipDrafts, editor = state().clipEditingKey;
  const priorSteps = useArrangementEdits.getState().session!.past.length;
  const move = (delta: number) => stageClipWindowEdit(base => {
    const ids = resolvedWindowIds(before, base, new Set([clip.id]), "delete");
    return prepareClipTransfer(base, state().sequencer, ids, destination.id).place(delta);
  });
  expect(() => move(0)).toThrow();
  expect(state().clipDrafts).toBe(drafts);
  expect(useArrangementEdits.getState().session!.past.length).toBe(priorSteps);
  move(12 * Q);
  expect(working().lanes[0].clips).toHaveLength(0);
  const moved = working().lanes[1].clips.filter(part => part.start >= 12 * Q);
  expect(moved.map(part => part.start)).toEqual([12 * Q, 16 * Q, 20 * Q]);
  const edited = definitionAt(working().lanes[1], target(destination.id, moved[1]));
  if (edited.kind !== "pattern" || edited.source !== "sequencer") throw Error("Expected the moved melody");
  expect(edited.payload.steps[0].note).toBe(89);
  expect(useArrangementEdits.getState().session!.past.length).toBe(priorSteps + 1);
  arrangementHistoryStep(false);
  expect(working()).toEqual(before);
  expect(state().clipDrafts).toEqual(drafts);
  expect(state().clipEditingKey).toBe(editor);
});
it("previews one cross-track batch, cancels it, saves it, and replays the exact identities after reload",()=>{
  const before = authored(), originalHistory = history();
  function edit() {
    const [lead,other] = working().lanes;
    const copy = duplicateClip(working(),lead.id,lead.clips[0].id,timings());
    stageArrangement(copy.model);
    note(target(lead.id,copy.clip),"local",89);
    const projected = flushArrangementEditors().model;
    stageArrangement(updateClip(projected,lead.id,copy.clip.id,{start:16*Q},timings()));
    note(target(other.id,other.clips[0]),"all",77);
    stageArrangement(editClipWindows(flushArrangementEditors().model, new Set([other.clips[0].id]), "delete", 0, timings()));
    return copy.clip.id;
  }
  edit();
  expect(authored()).toBe(before);
  expect(state().buildSequencerConfigSnapshot().sequencer.clipArrangement).toEqual(before);
  // Duplicate, create variation, edit its notes, move, edit linked notes, delete.
  expect(useArrangementEdits.getState().session?.past).toHaveLength(6);
  for(let i=0;i<6;i++) arrangementHistoryStep(false);
  expect(preview()).toEqual(before);
  for(let i=0;i<6;i++) arrangementHistoryStep(true);
  expect(preview().lanes[1].clips).toHaveLength(1);
  cancelArrangementEdits(); expect(history()).toBe(originalHistory); expect(preview()).toBe(before);
  const id=edit(), expected=preview();
  const [lead,other] = expected.lanes;
  expect(lead.clips[1]).toMatchObject({id,start:16*Q});
  expect(definitionAt(lead,target(lead.id,lead.clips[1]))).toMatchObject({payload:{steps:expect.arrayContaining([expect.objectContaining({note:89})])}});
  expect(definitionAt(other,target(other.id,other.clips[0]))).toMatchObject({payload:{steps:expect.arrayContaining([expect.objectContaining({note:77})])}});
  saveArrangementEdits();
  expect(authored()).toEqual(expected);expect(history()?.entries).toHaveLength(1);
  state().applySequencerConfigSnapshot(JSON.parse(JSON.stringify(state().buildSequencerConfigSnapshot())));
  arrangementHistoryStep(false);expect(authored()).toEqual(before);
  arrangementHistoryStep(true);expect(authored()).toEqual(expected);
});

it("preserves committed redo on Cancel, a no-op and invalid edits, and branches after a new commit",()=>{
  const base=authored();
  const resize=(end:number)=>stageArrangement({...working(),revision:working().revision+1,end});
  resize(30*Q); saveArrangementEdits(); arrangementHistoryStep(false);
  const branch=history();
  resize(28*Q); arrangementHistoryStep(false);
  expect(useArrangementEdits.getState().session?.future).toHaveLength(1);
  cancelArrangementEdits(); expect(history()).toBe(branch);
  resize(28*Q);resize(base.end);saveArrangementEdits();expect(history()).toBe(branch);
  resize(25*Q);expect(()=>resize(Q)).toThrow();expect(working().end).toBe(25*Q);expect(history()).toBe(branch);
  saveArrangementEdits();expect(history()?.entries).toHaveLength(1);arrangementHistoryStep(true);expect(authored().end).toBe(25*Q);
});

it("blocks conflicting device removal while permitting an unrelated setup action",()=>{
  const lane=working().lanes[0], result=duplicateClip(working(),lane.id,lane.clips[0].id,timings());
  stageArrangement(result.model);
  expect(()=>withTrackSetup([lane.id],()=>{})).toThrow(/Apply or Cancel/);
  expect(withTrackSetup(["unused"],()=>"ok")).toBe("ok");
  expect(working()).toBe(result.model);
});

it("removes an empty instrument lane after its only draft edit was undone", () => {
  const binding = { id: "piano", patchId: "patch", level: 10, midiChannel: 1, effectRoutes: [], effectSourceIds: [] };
  useAppStore.setState({ sequencerInstruments: [binding] });
  const id = addInstrumentLane("score", binding.id)!;
  const original = authored();
  stageArrangement({ ...original, lanes: [...original.lanes].reverse(), revision: original.revision + 1 });
  arrangementHistoryStep(false);
  expect(working()).toEqual(original);
  expect(useArrangementEdits.getState().session?.future).toHaveLength(1);

  removeClipLane(id);
  expect(working().lanes).toEqual(original.lanes.filter(lane => lane.id !== id));
  expect(state().sequencer.scoreTracks.some(track => track.id === id)).toBe(false);
  arrangementHistoryStep(false);
  expect(working()).toEqual(original);
  expect(state().sequencer.scoreTracks.some(track => track.id === id)).toBe(true);
});

it("keeps a sibling's staged notes while adding and deleting another instrument lane", () => {
  const lane = working().lanes[0], clip = lane.clips[0];
  const binding = { id: "piano", patchId: "patch", level: 10, midiChannel: 1, effectRoutes: [], effectSourceIds: [] };
  useAppStore.setState({ sequencerInstruments: [binding] });
  note(target(lane.id, clip), "all", 81);
  const editor = state().clipEditingKey!, draft = state().clipDrafts[editor];
  const id = addInstrumentLane("score", binding.id)!;
  expect(working().lanes.some(l => l.id === id)).toBe(true);
  expect(() => removeClipLane(lane.id)).toThrow(/Apply or Cancel/);
  removeClipLane(id);
  expect(working().lanes.some(l => l.id === id)).toBe(false);
  expect(state().clipDrafts[editor]).toBe(draft);
  saveArrangementEdits();
  const saved = authored().lanes.find(l => l.id === lane.id)!;
  expect(definitionAt(saved, target(lane.id, clip))).toMatchObject({payload: {steps: expect.arrayContaining([expect.objectContaining({note: 81})])}});
  expect(history()?.entries).toHaveLength(3);
});

it("puts a cropped looping copy in the first fitting gap with independent placement offsets",()=>{
  const base=structuredClone(authored()), lane=base.lanes[0], src=lane.clips[0];
  base.version=4; src.offset=Q; src.length=3*Q; src.mode="loop"; src.repeatIndexBase=2;
  src.transposePlacements=[{path:[src.children[0].id],plan:{base:{diatonicSteps:1,chromaticSemitones:2},repetitions:[]}}];
  const window=(id:string,start:number)=>({...src,id,start,children:src.children.map(i=>({...i,id:id+i.id})),transposePlacements:[]});
  lane.clips.push(window("occupied",4*Q),window("later",12*Q));
  const copy=duplicateClip(base,lane.id,src.id,timings());
  expect(copy.clip).toMatchObject({start:7*Q,mode:"loop",offset:Q,length:3*Q,repeatIndexBase:2});
  expect(copy.clip.children[0].id).not.toBe(src.children[0].id);
  expect(copy.clip.transposePlacements).toEqual([{...src.transposePlacements[0],path:[copy.clip.children[0].id]}]);
  expect(copy.model.lanes[0].definitions).toEqual(lane.definitions);
  expect(copy.model.end).toBe(base.end);
});

it("rejects a stale batch without altering the committed undo cursor or losing the draft",()=>{
  const base=authored();stageArrangement({...base,end:26*Q});saveArrangementEdits();arrangementHistoryStep(false);
  const savedHistory=history();
  stageArrangement({...authored(),end:30*Q});
  const pending=useArrangementEdits.getState().session;
  useAppStore.setState({sequencer:{...state().sequencer,clipArrangement:{...authored(),end:28*Q}}});
  expect(()=>saveArrangementEdits()).toThrow(/changed/);
  expect(authored().end).toBe(28*Q);expect(history()).toBe(savedHistory);
  expect(useArrangementEdits.getState().session).toBe(pending);
  cancelArrangementEdits();expect(authored().end).toBe(28*Q);
});

it("preserves musical and transposition drafts when definition fields are reordered", () => {
  const lane = working().lanes[0], location = target(lane.id, lane.clips[0]);
  note(location, "all", 88);
  const key = state().clipEditingKey!, draft = state().clipDrafts[key];
  const plan = readTransposePlan(working(), location, "shared");
  plan.base.chromaticSemitones = 3;
  useAppStore.setState({clipDrafts:{[key]:{...draft, transposeEdits:[{
    scope:"shared", plan, fingerprint:transposeFingerprint(working(), location)
  }]}}});
  const rebuilt = structuredClone(authored()), rebuiltLane = rebuilt.lanes[0];
  const { id, ...properties } = rebuiltLane.definitions[0];
  rebuiltLane.definitions[0] = {...properties, id};
  const child = rebuiltLane.clips[0].children[0];
  if (!("definitionId" in child)) throw Error("Expected pattern occurrence");
  rebuiltLane.clips[0].children[0] = {definitionId:child.definitionId, id:child.id};
  // Stage an independent window move alongside the rebuilt objects.
  rebuiltLane.clips[0].start += Q;
  stageArrangement(rebuilt);
  const projected = preview();
  saveArrangementEdits();
  expect(authored()).toEqual(projected);
  expect(definitionAt(authored().lanes[0], location)).toMatchObject({payload:{steps:expect.arrayContaining([expect.objectContaining({note:88})])}});
  expect(readTransposePlan(authored(), location, "shared")).toEqual(plan);
});

it("inspects pending content and replaces one loop pass without consuming another editor on failure or Undo", () => {
  const model = authored(), lane = model.lanes[0], clip = lane.clips[0];
  Object.assign(clip, {mode: "loop", length: 12 * Q});
  const first = target(lane.id, clip), second = {...first, pass: 1};
  note(first, "local", 66);
  const drafts = state().clipDrafts, session = useArrangementEdits.getState().session;
  const inspected = inspectArrangementOccurrence(second);
  const current = definitionAt(inspected.model.lanes[0], inspected.target);
  const other = lane.definitions.find(d => d.kind === "pattern" && d.id !== current.id)!;
  expect(() => stageOccurrenceEdit(second, (base, to) => replaceOccurrence(base, to, current.id, timings()))).toThrow();
  expect(state().clipDrafts).toBe(drafts);
  expect(useArrangementEdits.getState().session).toBe(session);
  stageOccurrenceEdit(second, (base, to) => replaceOccurrence(base, to, other.id, timings()));
  const parts = [...working().lanes[0].clips].sort((a, b) => a.start - b.start);
  expect(parts.map(p => p.start)).toEqual([0, 4 * Q, 8 * Q]);
  expect(parts[1].children[0]).toMatchObject({definitionId: other.id});
  expect(parts[2].children[0]).toMatchObject({definitionId: current.id});
  expect(state().clipDrafts[state().clipEditingKey!].target.clipId).toBe(parts[0].id);
  arrangementHistoryStep(false);
  expect(state().clipDrafts).toEqual(drafts);
  expect(working()).toEqual(model);
});

it("applies transposition to the displayed copy in a pending structural draft", () => {
  const model = authored(), lane = model.lanes[0], clip = lane.clips[0];
  model.version = 4;
  clip.mode = "once";
  Object.assign(clip.children[0], {transpose: {base:{diatonicSteps:0, chromaticSemitones:-3}, repetitions:[]}});
  const original = beginStructure(model, lane.id, clip.id, 0);
  const draft = applyStructure(original, {kind:"duplicate", parent:[], ids:[clip.children[0].id]}, timings(), model);
  useStructureDraft.setState({draft: {...draft, editIntent:{scope:"local", explicit:true}}});
  const copied = {...target(lane.id, clip), path:[draft.roots[1].id]};
  stageOccurrenceEdit(copied, (base, to) => applyOccurrenceTransposition(base, to, timings()));
  const result = working().lanes[0], children = result.clips[0].children;
  const defs = children.map(item => definitionAt(result, {...copied, path:[item.id]}));
  expect(defs[0].id).toBe(lane.definitions[0].id);
  expect(defs[1].id).not.toBe(defs[0].id);
  expect(defs[1].name).toBe(defs[0].name + " trans -3");
  arrangementHistoryStep(false);
  expect(useStructureDraft.getState().draft?.roots).toEqual(draft.roots);
});

it.each(["local", "all"] as const)("keeps %s placement scope identical in playback, Cancel, Apply and history", async scope => {
  const { clipRuntimeView, runtimeSchedule } = await import("../lib/clipArranger/runtime");
  const before = authored(), lane = before.lanes[1];
  const location = target(lane.id, lane.clips[0]);
  const sounds = () => {
    const seq = arrangementPlayback(state().sequencer, state().clipDrafts, null, useStructureDraft.getState().draft).state;
    const live = clipRuntimeView(seq).tracks.find(t => t.id === lane.id)!;
    return runtimeSchedule(seq, seq.clipArrangement!.lanes[1]).clips.map(c => live.pads[c.content[0].pad!].steps[0].note);
  };
  const old = sounds();
  const expected = [87, scope === "all" ? 87 : old[1]];
  expect(old).toHaveLength(2);
  note(location, scope, 87);
  expect(sounds()).toEqual(expected);
  expect(state().buildSequencerConfigSnapshot().sequencer.clipArrangement).toEqual(before);
  cancelArrangementEdits();
  expect(sounds()).toEqual(old);
  note(location, scope, 87);
  saveArrangementEdits();
  expect(sounds()).toEqual(expected);
  state().applySequencerConfigSnapshot(JSON.parse(JSON.stringify(state().buildSequencerConfigSnapshot())));
  arrangementHistoryStep(false);
  expect(sounds()).toEqual(old);
  arrangementHistoryStep(true);
  expect(sounds()).toEqual(expected);
});
