import { expect, it } from "vitest";
import { defaultControllerSequencer, defaultDrummerSequencerTrack, defaultSequencerState } from "../../store/appStoreModel";
import { captureClips, pasteCapturedClips, selectedClipSection, TransferError } from "./clipboard";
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
