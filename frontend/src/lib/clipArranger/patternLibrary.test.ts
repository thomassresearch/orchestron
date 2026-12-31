import { expect, it } from "vitest";
import { defaultSequencerPads } from "../../store/appStoreModel";
import { QUARTER_TICKS as Q, validateArrangement, type ClipArrangement, type DefinitionDraft, type PatternDefinition } from "./model";
import { patternUsage, pendingPatternDependencies, removeUnusedPatterns } from "./patternLibrary";
import { arrangementImpact } from "./editImpact";

const pattern = (id: string): PatternDefinition => ({
  id, kind: "pattern", name: "Same name", revision: 0, source: "sequencer",
  payload: { ...defaultSequencerPads()[0], lengthBeats: 4 },
});
function arrangement(): ClipArrangement {
  return { version: 13, revision: 3, end: 12 * Q, lanes: [{
    id: "lane", source: "sequencer", cycleTicks: null,
    definitions: [pattern("a"), pattern("b"), pattern("c"),
      { kind: "group", id: "g", revision: 0, name: "Group", children: [{ id: "leaf", definitionId: "a" }] },
      { kind: "supergroup", id: "s", revision: 0, name: "Supergroup", children: [{ id: "item", definitionId: "g" }] }],
    clips: [{ id: "clip", name: "Clip", mode: "loop", start: 0, offset: Q, length: 12 * Q,
      children: [{ id: "use", definitionId: "s", muted: true }] }],
  }] };
}
const empty = pendingPatternDependencies("lane", null, {}, null);

it("counts partial and muted repeats through a supergroup and rejects mixed or stale selections atomically", () => {
  const model = arrangement();
  validateArrangement(model);
  const rows = patternUsage(model.lanes[0], undefined, empty);
  expect(rows.map(r => r.occurrences)).toEqual([4, 0, 0]);
  for (const id of ["a", "s", "g", "missing"]) {
    expect(removeUnusedPatterns(model, "lane", new Set(["b", id]), undefined, empty)).toBeNull();
  }
  expect(model.lanes[0].definitions).toHaveLength(5);
});

it("protects musical drafts, their additions and audition references by lane and ID", () => {
  const model = arrangement();
  const draft: DefinitionDraft = { target: { laneId: "lane", clipId: "clip", path: ["use"], pass: 0 },
    definition: pattern("b"), additions: [{ kind: "group", id: "draft", name: "Draft", revision: 0,
      children: [{ id: "copy", definitionId: "c" }] }], baseRevision: 0 };
  for (const pending of [pendingPatternDependencies("lane", null, { draft }, null),
    pendingPatternDependencies("lane", null, {}, draft)]) {
    expect(removeUnusedPatterns(model, "lane", new Set(["b", "c"]), undefined, pending)).toBeNull();
    expect(patternUsage(model.lanes[0], undefined, pending).map(r => r.status)).toEqual(["arranged", "pending", "pending"]);
  }
  expect(pendingPatternDependencies("other", null, { draft }, draft).ids.size).toBe(0);
});

it("removes matching IDs, keeps shared transposition profiles and reports deleted names without changing clips", () => {
  const model = arrangement(), lane = model.lanes[0];
  lane.transposeProfiles = ["shared", "private"].map(id => ({
    id, revision: 0, plan: { base: { diatonicSteps: 1, chromaticSemitones: 0 }, repetitions: [] },
  }));
  lane.definitions[0].transposeProfileId = lane.definitions[1].transposeProfileId = "shared";
  lane.definitions[2].transposeProfileId = "private";
  const next = removeUnusedPatterns(model, "lane", new Set(["b", "c"]), undefined, empty)!;
  validateArrangement(next);
  expect(next.lanes[0].transposeProfiles).toEqual([lane.transposeProfiles[0]]);
  expect(next.lanes[0].clips).toBe(lane.clips);
  expect(next.lanes[0].definitions.map(d => d.id)).toEqual(["a", "g", "s"]);
  expect(arrangementImpact(model, next).get("lane")?.removedPatterns?.map(d => d.id)).toEqual(["b", "c"]);
  expect(lane.definitions).toHaveLength(5);
});
