import { describe, expect, it } from "vitest";
import fixture from "../../../../backend/tests/fixtures/clip_transposition/performance.json";
import { contentLength, QUARTER_TICKS as Q, resolveClip, type ClipArrangement, type Definition, type OccurrenceTarget, type PatternDefinition } from "./model";
import { applyOccurrenceTransposition, replaceOccurrence } from "./occurrenceEdits";
import { addOffsets, offsetAt, transposePitch } from "./transposition";
import { transposePlans } from "./transposeModel";

const scoreModel = () => structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
const target = (path: string[], pass = 1): OccurrenceTarget => ({ laneId: "transpose-score", clipId: "a", path, pass });
const plan = (diatonicSteps: number, chromaticSemitones: number) => ({ base: { diatonicSteps, chromaticSemitones }, repetitions: [] });

function passages(model: ClipArrangement) {
  const lane = model.lanes[0];
  return [...lane.clips].sort((a, b) => a.start - b.start).flatMap(clip =>
    resolveClip(lane, clip, clip.start, clip.start + clip.length).flatMap(segment => {
      const def = segment.definition;
      if (def?.source !== "score") return [];
      const offset = addOffsets(transposePlans(lane, clip, segment.path, segment.loopIteration)
        .map(p => offsetAt(p, (clip.repeatIndexBase ?? 0) + segment.pass)));
      return [{ name: def.name, id: def.id, offset, notes: def.payload.notes, start: segment.start,
        pitches: def.payload.notes.map(n => transposePitch(n.pitch, def.payload.scaleRoot, def.payload.mode, offset)).filter(n => n !== null) }];
    }));
}

describe("apply transposition", () => {
  it("writes the combined sounding pitches on a nested loop pass and keeps every other pass and sibling at pitch", () => {
    const model = scoreModel(), lane = model.lanes[0];
    const def = lane.definitions[0];
    if (def.kind !== "pattern" || def.source !== "score") throw Error();
    def.payload.notes.push({ id: "hidden", pitch: 56, startTicks: 4 * Q, durationTicks: 12, velocity: 71 },
      { id: "off-range", pitch: 125, startTicks: 2, durationTicks: Q, velocity: 90 });
    const original = structuredClone(model), before = passages(model);
    const next = applyOccurrenceTransposition(model, target(["as", "sg", "gp"]), {});
    const after = passages(next), copy = after[2];
    expect(model).toEqual(original);
    expect(next.lanes[0].definitions.find(d => d.id === def.id)).toEqual(def);
    expect(after.map(p => [p.start, p.pitches])).toEqual(before.map(p => [p.start, p.pitches]));
    expect(after.filter(p => p.id !== def.id)).toEqual([copy]);
    expect(copy).toMatchObject({ name: "Motif trans +3D +24", offset: plan(0, 0).base });
    expect(copy.notes.map(n => n.pitch)).toEqual(before[2].pitches);
    expect(copy.notes[2]).toMatchObject({ id: "hidden", durationTicks: 12, velocity: 71 });
  });

  it("isolates a generated content repeat and takes its offset from the loop clock", () => {
    const model = scoreModel(), lane = model.lanes[0], clip = lane.clips[0];
    model.version = 6;
    clip.mode = "once";
    Object.assign(clip.children[0], { mode: "loop" });
    clip.transposePlacements = [{ path: ["as"], plan: plan(0,0), loopPlan: {
      base: plan(0,0).base, repetitions: [{ index: 2, offset: plan(0,-5).base }] } }];
    const before = passages(model);
    const next = applyOccurrenceTransposition(model, { ...target(["as", "sg", "gp"], 0), loopIteration: 2 }, {});
    const after = passages(next);
    expect(after.map(p => [p.start, p.pitches])).toEqual(before.map(p => [p.start, p.pitches]));
    expect(after[4].offset).toEqual(plan(0,0).base);
    expect(after.filter(p => p.id !== "p")).toEqual([after[4]]);
  });

  it("revoices a diatonic step chord and preserves timing, strum and hidden steps", () => {
    const model = scoreModel(), lane = model.lanes[0], clip = lane.clips[0];
    const step = { note: 60, chord: "maj" as const, velocity: 85, hold: false, timingOffsetPercent: -10, strumDirection: "down" as const, strumSpreadPercent: 35 };
    const pattern: PatternDefinition = { kind: "pattern", source: "sequencer", id: "p", name: "Lead", revision: 1,
      payload: { mode: "ionian", scaleRoot: "C", scaleType: "major", lengthBeats: 1, stepCount: 4,
        steps: [step, {...step, note: null, hold: true}, step, step, {...step, note: 67}] } };
    lane.source = "sequencer"; lane.definitions = [pattern]; lane.clips = [clip];
    clip.children = [{id:"item", definitionId:"p", transpose:plan(1,0)}]; delete clip.transposePlacements;
    const next = applyOccurrenceTransposition(model, target(["item"]), {}), result = next.lanes[0].definitions.slice(-1)[0];
    if (result?.kind !== "pattern" || result.source !== "sequencer") throw Error();
    expect(result.name).toBe("Lead trans +1");
    expect(result.payload.steps[0]).toEqual({...step, note:62, chord:"min"});
    expect(result.payload.steps[1]).toEqual(pattern.payload.steps[1]);
    expect(result.payload.steps[4].note).toBe(69);
    Object.assign(step, {note:126});
    expect(() => applyOccurrenceTransposition(model, target(["item"]), {})).not.toThrow();
    Object.assign(step, {note:124});
    expect(() => applyOccurrenceTransposition(model, target(["item"]), {})).toThrow(/transposed chord/);
  });
});

describe("replace occurrence", () => {
  it.each([["p",["as","sg","gp"]],["g",["as","sg"]],["s",["as"]]] as const)("reuses an exact-length %s and retains other occurrences", (id, path) => {
    const model = scoreModel(), lane = model.lanes[0], original = lane.definitions.find(d => d.id === id)!;
    const other: Definition = { ...structuredClone(original), id:"other", name:"Other" };
    if (other.kind !== "pattern") other.children.forEach((item, i) => { item.id = "alt-" + i; });
    lane.definitions.push(other);
    const next = replaceOccurrence(model, target([...path]), "other", {});
    const updated = next.lanes[0], selected = updated.clips.find(c => c.id === "a")!;
    let items = selected.children, replacement;
    for (let depth = 0; depth < path.length; depth++) {
      const item = items[0];
      if (!("definitionId" in item)) throw Error();
      replacement = updated.definitions.find(d => d.id === item.definitionId)!;
      if (replacement.kind !== "pattern") items = replacement.children;
    }
    expect(replacement).toEqual(other);
    expect(selected.length).toBe(contentLength(lane, lane.clips[0].children));
    expect(passages(next).map(p => p.start)).toEqual(passages(model).map(p => p.start));
    expect(updated.clips.find(c => c.id === "b")).toEqual(lane.clips[1]);
    if (id !== "p") expect(selected.transposePlacements).toEqual([]);
  });

  it("rejects a different duration or an illegal nesting, even with matching durations", () => {
    const model = scoreModel();
    expect(() => replaceOccurrence(model, target(["as"]), "p", {})).toThrow(/same length/);
    expect(() => replaceOccurrence(model, target(["as","sg"]), "s", {})).toThrow(/fits this container/);
  });
});
