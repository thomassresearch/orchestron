import { createClipGroup, editClipGroup } from "./clipGroups";
import { mergeClips, splitClip } from "./clipWindows";
import { copyClipRange, editClipWindows, editTime, emptyClipHistory, readClipHistory, recordClipEdit, replayClipEdit } from "./operations";
import { expect, it } from "vitest";
import { authoredFormatVersions, defaultControllerSequencer, defaultDrummerSequencerTrack, defaultSequencerState } from "../../store/appStoreModel";
import { captureClips, pasteCapturedClips, prepareSelectionCopy, prepareClipTransfer, selectedClipSection, TransferError } from "./clipboard";
import { defaultScoreTrack } from "../scoreSequencer";
import { migrateClipArrangement } from "./migration";
import { QUARTER_TICKS as Q, type ClipArrangement } from "./model";
import { emptyOffsetPlan } from "./transposition";

function song() {
  const state = defaultSequencerState(), track = state.tracks[0];
  track.padLoopEnabled = true;
  track.padLoopRepeat = false;
  track.padLoopPattern = { groups: [], superGroups: [], rootSequence: [{ type: "pad", padIndex: 0 }] };
  state.tracks.push({ ...structuredClone(track), id: "another", name: "Answer" });
  const model = migrateClipArrangement(state).model!;
  model.version = 6; model.end = 20 * Q;
  const lane = model.lanes[0], pattern = lane.definitions[0], first = lane.clips[0];
  lane.transposeProfiles = [{ id: "profile", revision: 2, plan: emptyOffsetPlan() }];
  pattern.transposeProfileId = "profile";
  lane.definitions.push({ id: "group", kind: "group", name: "Group", revision: 3,
    children: [{ id: "phrase", definitionId: pattern.id, repeatIndex: 2, mode: "loop" }] });
  first.children = [{ id: "root", definitionId: "group" }];
  first.transposePlacements = [{ path: ["root", "phrase"], plan: emptyOffsetPlan() }];
  first.length = 2 * Q; first.offset = Q; first.continuityId = "cut"; first.windowGroupId = "join";
  lane.clips.push({ ...first, id: "joined", start: 2 * Q, offset: 3 * Q, children: [{ id: "joined-root", definitionId: "group" }],
    transposePlacements: [{ path: ["joined-root", "phrase"], plan: emptyOffsetPlan() }] });
  lane.clips.push({ ...first, id: "later", start: 8 * Q, windowGroupId: undefined, children: [{ id: "later-root", definitionId: "group" }],
    transposePlacements: [{ path: ["later-root", "phrase"], plan: emptyOffsetPlan() }] });
  const copied = captureClips(model, state, selectedClipSection(model, new Set([first.id, "later"])));
  return { model, state, copied, lane, pattern };
}

it("imports the historical definition graph once per paste, including cropped joined windows and nested placement paths", () => {
  const { model, state, copied, lane, pattern } = song();
  const historicalName = pattern.name;
  pattern.name = "Changed on this branch";
  const next = pasteCapturedClips(model, state, copied, 20 * Q, "place", false);
  const target = next.lanes[0], [a,b,c] = target.clips.slice(3);
  expect([a.start,b.start,c.start]).toEqual([20*Q,22*Q,28*Q]);
  expect(a.offset).toBe(Q); expect(b.offset).toBe(3*Q);
  expect(a.windowGroupId).toBe(b.windowGroupId); expect(a.windowGroupId).not.toBe("join");
  expect(a.continuityId).toBe(c.continuityId); expect(a.continuityId).not.toBe("cut");
  expect(target.definitions).toHaveLength(lane.definitions.length + 2);
  const group = target.definitions[target.definitions.length - 1];
  if (group.kind === "pattern") throw Error("Expected group");
  expect(group.id).not.toBe("group");
  expect([a,b,c].every(clip => "definitionId" in clip.children[0] && clip.children[0].definitionId === group.id)).toBe(true);
  expect(a.transposePlacements?.[0].path).toEqual([a.children[0].id, group.children[0].id]);
  const imported = target.definitions[target.definitions.length - 2];
  expect(group.children[0]).toMatchObject({ definitionId: imported.id, mode: "loop", repeatIndex: 2 });
  expect(imported.name).toBe(historicalName);
  expect(imported.transposeProfileId).toBe(target.transposeProfiles?.[1].id);
  expect(target.definitions[0].name).toBe("Changed on this branch");
  const repeated = pasteCapturedClips(next, state, copied, 32*Q, "place", false);
  expect(repeated.lanes[0].definitions[target.definitions.length].id).not.toBe(imported.id);
});

it("keeps local links and forks content when redirected onto another track", () => {
  const { model, state, copied, lane } = song();
  const linked = pasteCapturedClips(model, state, copied, 20*Q, "place", true);
  expect(linked.lanes[0].definitions).toEqual(lane.definitions);
  expect(linked.lanes[0].clips[5].children[0]).toMatchObject({ definitionId: "group" });
  const moved = pasteCapturedClips(model, state, copied, 20*Q, "insert", true, new Map([[lane.id, "another"]]));
  expect(moved.lanes[0]).toEqual(lane);
  expect(moved.lanes[1].definitions).toHaveLength(model.lanes[1].definitions.length+2);
});

it("moves a joined window atomically with its crops, shared pattern and placement transposition", () => {
  const { model, state, lane } = song(), original = structuredClone(model);
  const move = prepareClipTransfer(model, state, new Set([lane.clips[0].id]), "another");
  expect(move.issueAt(0)).toBe("occupied");
  expect(() => move.place(0)).toThrow(TransferError);
  const next = move.place(20 * Q).model;
  const [first, second] = next.lanes[1].clips.slice(-2);
  expect(next.lanes[0].clips.map(c => c.id)).toEqual(["later"]);
  expect(next.lanes[0].definitions).toEqual(lane.definitions);
  expect([first.id, second.id]).toEqual(lane.clips.slice(0, 2).map(c => c.id));
  expect([first.start, second.start, first.offset, second.offset]).toEqual([20*Q, 22*Q, Q, 3*Q]);
  expect(first.windowGroupId).toBe(second.windowGroupId);
  const imported = next.lanes[1].definitions;
  const group = imported[imported.length - 1];
  if (group.kind === "pattern") throw Error("Expected the transferred group");
  for (const part of [first, second]) {
    expect(part.children[0]).toMatchObject({ definitionId: group.id });
    expect(part.transposePlacements?.[0].path).toEqual([part.children[0].id, group.children[0].id]);
  }
  expect(model).toEqual(original);
});

it("copies selected windows on several tracks, checking each interval including joined clips", () => {
  const { model, state, lane } = song();
  const other = model.lanes[1];
  other.clips[0].start = 3 * Q;
  other.clips[0].length = Q;
  const ids = new Set([lane.clips[0].id, "later", other.clips[0].id]);
  const placement = prepareSelectionCopy(model, state, ids);
  // The first copy fits at beat 6 only until its second part reaches the later clip.
  expect(placement.issueAt(6 * Q)).toBe("occupied");
  expect(placement.conflictAt(6 * Q)).toMatchObject({
    issue: "occupied", overlap: { laneId: lane.id, start: 8 * Q, end: 10 * Q },
  });
  expect(placement.conflictAt(4 * Q + 1)?.overlap).toMatchObject({ start: 8 * Q, end: 8 * Q + 1 });
  expect(() => placement.place(6 * Q)).toThrow(TransferError);
  // The original at beat 8 fits exactly between the two new windows.
  const { model: next, selection } = placement.place(4 * Q);
  expect(selection).toHaveLength(3);
  expect(selection.some(hit => ids.has(hit.clipId))).toBe(false);
  expect(next.lanes[0].clips.map(c => c.start / Q)).toEqual([0, 2, 4, 6, 8, 12]);
  expect(next.lanes[1].clips.map(c => c.start / Q)).toEqual([3, 7]);
  expect(next.lanes.map(l => l.definitions)).toEqual(model.lanes.map(l => l.definitions));
});

it.each([false, true])("drag-copies a joined window and its transposition (cross-track %s)", crossTrack => {
  const { model, state, lane } = song();
  const target = crossTrack ? model.lanes[1] : lane;
  const transfer = prepareClipTransfer(model, state, new Set([lane.clips[0].id]), target.id, true);
  expect(transfer.issueAt(0)).toBe("occupied");
  const result = transfer.place(20 * Q);
  const dest = result.model.lanes.find(l => l.id === target.id)!;
  const [a, b] = dest.clips.slice(-2);
  expect(result.model.lanes[0].clips.slice(0, lane.clips.length)).toEqual(lane.clips);
  expect(a.id).toBe(result.selected);
  expect(a.id).not.toBe(lane.clips[0].id);
  expect(a.windowGroupId).toBe(b.windowGroupId);
  expect(a.windowGroupId).not.toBe("join");
  expect(a.continuityId).not.toBe("cut");
  expect([a.start, b.start, a.offset, b.offset]).toEqual([20*Q, 22*Q, Q, 3*Q]);
  const child = a.children[0];
  if (!("definitionId" in child)) throw Error("Expected a group");
  expect(child.definitionId === "group").toBe(!crossTrack);
  const group = dest.definitions.find(d => d.id === child.definitionId);
  if (group?.kind !== "group") throw Error("Expected a group definition");
  expect(a.transposePlacements?.[0].path).toEqual([child.id, group.children[0].id]);
});

it("preserves Score note timing across grids and rates, including notes beyond the crop", () => {
  const state = defaultSequencerState();
  state.tracks = [];
  state.scoreTracks = [1, 2].map(index => defaultScoreTrack(index, state.timing));
  const [piano, strings] = state.scoreTracks;
  for (const track of state.scoreTracks) {
    track.padLoopEnabled = true; track.padLoopRepeat = false;
    track.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  }
  piano.pads[0].notes = [{ id: "late", pitch: 72, velocity: 92, startTicks: 7*Q + 1, durationTicks: Q/2 }];
  strings.timing = { ...piano.timing, stepsPerBeat: 8, beatRateNumerator: 2 };
  const model = migrateClipArrangement(state).model!;
  const [source, dest] = model.lanes;
  dest.clips = [];
  const clip = source.clips[0];
  Object.assign(clip, { start: 2*Q, length: 3*Q, offset: Q, mode: "loop" });
  const next = prepareClipTransfer(model, state, new Set([clip.id]), dest.id).place(0).model;
  expect(next.lanes[0].clips).toHaveLength(0);
  expect(next.lanes[1].clips[0]).toMatchObject({ id: clip.id, start: 2*Q, length: 3*Q, offset: Q, mode: "loop" });
  const beats = piano.pads[0].lengthBeats * 2;
  const imported = next.lanes[1].definitions;
  expect(imported[imported.length - 1]).toMatchObject({ payload: { lengthBeats: beats, stepCount: beats * 8,
    notes: [{ ...piano.pads[0].notes[0], startTicks: (7*Q+1)*2, durationTicks: Q }] } });
  strings.timing = { ...strings.timing, beatRateNumerator: 1, beatRateDenominator: 2 };
  expect(() => prepareClipTransfer(model, state, new Set([clip.id]), dest.id)).toThrow(TransferError);
  expect(source.clips).toEqual([clip]);
});

it("leaves the destination intact on a collision, missing track or incompatible grid", () => {
  const { model, state, copied, lane } = song(), before: ClipArrangement = structuredClone(model);
  expect(() => pasteCapturedClips(model, state, copied, 0, "place", false)).toThrow(/overlap/);
  expect(() => pasteCapturedClips(model, state, copied, 0, "overwrite", false, new Map([[lane.id, "gone"]]))).toThrow(TransferError);
  state.tracks[0].timing.stepsPerBeat = 8;
  expect(() => pasteCapturedClips(model, state, copied, 0, "insert", false)).toThrow(TransferError);
  expect(model).toEqual(before);
});

it("preserves drum hits across renamed rows and rejects ambiguous destinations", () => {
  const state = defaultSequencerState(), track = defaultDrummerSequencerTrack();
  state.tracks = []; state.drummerTracks = [track];
  track.padLoopEnabled = true; track.padLoopRepeat = false;
  track.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  track.pads[0].rows[0].steps[0].active = true;
  const model = migrateClipArrangement(state).model!, lane = model.lanes[0];
  const copied = captureClips(model, state, selectedClipSection(model, new Set([lane.clips[0].id])));
  track.rows[0].id = "new-kick";
  const next = pasteCapturedClips(model, state, copied, model.end, "place", false);
  const pattern = next.lanes[0].definitions[lane.definitions.length];
  expect(pattern).toMatchObject({ payload: { rows: expect.arrayContaining([expect.objectContaining({ rowId: "new-kick" })]) } });
  track.rows.push({ ...track.rows[0], id: "another-kick" });
  expect(() => pasteCapturedClips(model, state, copied, model.end, "place", false)).toThrow(TransferError);
});

it("rejects a controller reassignment on a matching lane ID", () => {
  const state = defaultSequencerState(), track = defaultControllerSequencer();
  state.tracks = []; state.controllerSequencers = [track];
  track.padLoopEnabled = true; track.padLoopRepeat = false;
  track.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  const model = migrateClipArrangement(state).model!, lane = model.lanes[0];
  const copied = captureClips(model, state, selectedClipSection(model, new Set([lane.clips[0].id])));
  track.controllerNumber++;
  expect(() => pasteCapturedClips(model, state, copied, model.end, "place", false)).toThrow(TransferError);
});

it("retains complete named groups across versions, mapping lanes and assigning fresh IDs on each paste", () => {
  const { model, state, lane } = song();
  const [first, , later] = lane.clips;
  const other = model.lanes[1].clips[0];
  const grouped = createClipGroup(model, new Set([first.id, other.id]));
  const ids = new Set([first.id, other.id, later.id]);
  const full = captureClips(grouped, state, selectedClipSection(grouped, ids));
  const partial = selectedClipSection(grouped, new Set([later.id, other.id]));
  expect(partial.clipGroups).toBeUndefined();
  const range = copyClipRange(grouped, grouped.lanes.map(l => l.id), 0, grouped.end);
  expect(range.clipGroups?.map(g => g.id)).toEqual(grouped.clipGroups!.map(g => g.id));
  expect(() => prepareClipTransfer(grouped, state, new Set([first.id]), model.lanes[1].id)).toThrow(TransferError);
  expect(() => prepareClipTransfer(grouped, state, new Set([first.id]), model.lanes[1].id, true)).toThrow(TransferError);
  const map = new Map([[lane.id, model.lanes[1].id], [model.lanes[1].id, lane.id]]);
  const a = pasteCapturedClips(model, state, full, model.end, "insert", false, map);
  const b = pasteCapturedClips(a, state, full, a.end, "overwrite", false, map);
  const [left, right] = b.clipGroups!;
  expect([left.label, right.label]).toEqual(["Clip Group", "Clip Group"]);
  expect(new Set([grouped.clipGroups![0].id, left.id, right.id]).size).toBe(3);
  expect(new Set([...left.memberIds, ...right.memberIds]).size).toBe(4);
  for (const group of [left, right]) {
    for (const lane of b.lanes) expect(lane.clips.filter(c => group.memberIds.includes(c.id))).toHaveLength(1);
  }
});

it("keeps membership on cuts, same-group merges, time edits and Undo across reload", () => {
  const { model, state, lane } = song();
  const first = lane.clips[0].id, other = model.lanes[1].clips[0].id;
  const grouped = createClipGroup(model, new Set([first, other]));
  const group = grouped.clipGroups![0];
  expect(createClipGroup(grouped, new Set([other, "later"])).version).toBe(9);
  expect(() => mergeClips(grouped, lane.id, [first, "later"])).toThrow(/Ungroup/);
  const split = splitClip(grouped, lane.id, first, 2 * Q);
  expect(split.model.clipGroups![0].memberIds).toEqual([first, split.selected, other]);
  const merged = mergeClips(split.model, lane.id, [first, split.selected]).model;
  expect(merged.clipGroups).toEqual(grouped.clipGroups);
  const inserted = editTime(grouped, [lane.id], Q, Q, "insert");
  expect(inserted.clipGroups![0].memberIds).toHaveLength(3);
  const removed = editClipWindows(grouped, new Set([other]), "delete", 0);
  expect(removed.clipGroups ?? []).toEqual([]);
  const copies = prepareSelectionCopy(grouped, state, new Set(group.memberIds)).place(20 * Q).model;
  const renamed = editClipGroup(copies, copies.clipGroups![1].id, "Verse Variant 1");
  expect(renamed.clipGroups!.map(g => g.label)).toEqual(["Clip Group", "Verse Variant 1"]);
  const history = recordClipEdit(emptyClipHistory(), grouped, renamed, "Copy and rename");
  const loaded = readClipHistory(JSON.parse(JSON.stringify(history)), renamed, {});
  expect(replayClipEdit(loaded, renamed, false).model).toEqual(grouped);
});

it("preserves the group format for Redo after undoing creation and uses the older format without history", () => {
  const { model, state, lane } = song();
  const grouped = createClipGroup(model, new Set([lane.clips[0].id, model.lanes[1].clips[0].id]));
  const created = recordClipEdit(emptyClipHistory(), model, grouped, "Group clips");
  const undone = replayClipEdit(created, grouped, false);
  expect(undone.model).toEqual(model);
  expect(authoredFormatVersions({ ...state, clipArrangement: undone.model, clipHistory: undone.history }, []))
    .toEqual({ performance: 32, recovery: 14 });
  const ungrouped = editClipGroup(grouped, grouped.clipGroups![0].id, null);
  expect(ungrouped.version).toBe(6);
  expect(authoredFormatVersions({ ...state, clipArrangement: ungrouped }, []))
    .toEqual({ performance: 30, recovery: 12 });
});

it("prevents adjacent parts from joining automatically across a named group boundary", () => {
  const { model, lane } = song();
  lane.clips[2].windowGroupId = lane.clips[0].windowGroupId;
  const grouped = createClipGroup(model, new Set([lane.clips[0].id, model.lanes[1].clips[0].id]));
  expect(() => editClipWindows(grouped, new Set(["later"]), "move", -4 * Q)).toThrow(/Ungroup/);
  expect(grouped.lanes[0].clips[2].start).toBe(8 * Q);
});

it("preserves intersecting memberships across window edits, copies, and redo", () => {
  const { model, state, lane } = song();
  const first = lane.clips[0].id, other = model.lanes[1].clips[0].id;
  const a = createClipGroup(model, new Set([first, other]));
  const b = createClipGroup(a, new Set([first, "later"]));
  const both = createClipGroup(b, new Set([first, other]));
  const ids = new Set([first, other]);
  const moved = editClipWindows(both, ids, "move", 12 * Q);
  expect(moved.clipGroups).toEqual(both.clipGroups);
  expect(moved.lanes[0].clips.find(c => c.id === "later")?.start).toBe(8 * Q);
  expect(moved.lanes[0].clips.find(c => c.id === first)?.start).toBe(12 * Q);
  expect(() => mergeClips(both, lane.id, [first, "later"])).toThrow(/Ungroup/);
  const cut = splitClip(both, lane.id, first, Q);
  expect(cut.model.clipGroups!.every(g => g.memberIds.includes(cut.selected))).toBe(true);
  expect(mergeClips(cut.model, lane.id, [first, cut.selected]).model.clipGroups).toEqual(both.clipGroups);
  expect(editClipWindows(both, new Set([first]), "delete", 0).clipGroups).toBeUndefined();

  const selected = selectedClipSection(both, ids);
  const range = copyClipRange(both, model.lanes.map(l => l.id), 0, 4 * Q);
  expect(copyClipRange(both, [lane.id], 0, 9 * Q).clipGroups).toBeUndefined();
  expect(copyClipRange(both, model.lanes.map(l => l.id), Q, 3 * Q).clipGroups).toBeUndefined();
  for (const section of [range, selected]) {
    const captured = captureClips(both, state, section);
    const pasted = pasteCapturedClips(both, state, captured, 20 * Q, "place", true);
    expect(pasted.clipGroups).toHaveLength(5);
    const copies = pasted.clipGroups!.slice(3);
    expect(copies[0].id).not.toBe(copies[1].id);
    expect(copies[0].memberIds).toEqual(copies[1].memberIds);
    expect(copies[0].memberIds.every(id => !ids.has(id))).toBe(true);
    expect(pasted.lanes.flatMap(l => l.clips.filter(c => c.start >= 20 * Q))).toHaveLength(3); // One window has two parts.
  }
  const noOverlap = editClipGroup(b, b.clipGroups![1].id, null);
  expect(noOverlap.version).toBe(8);
  const history = recordClipEdit(emptyClipHistory(), b, noOverlap, "Ungroup");
  expect(authoredFormatVersions({ ...state, clipArrangement: noOverlap, clipHistory: history }, []))
    .toEqual({ performance: 33, recovery: 15 });
  expect(replayClipEdit(readClipHistory(history, noOverlap, {}), noOverlap, false).model).toEqual(b);
});
