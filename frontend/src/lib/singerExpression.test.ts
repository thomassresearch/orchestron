import { describe, expect, it } from "vitest";
import { changeExpression, combinedSamples, curveAt, expressionSpans, putPoint, sampleSpline, simplifyCurve, withCurve, vibratoAt, type Point } from "./singerExpression";
import { pasteScoreNotes, readVocals, retainLyrics, type Vocals } from "./singer";
import { singerRepairFixture } from "../../tests/singerRepairFixture";
import { defaultScoreTrack } from "./scoreSequencer";
import { defaultSequencerState } from "../store/appStoreModel";

describe("Score expression", () => {
  it("uses a selection or natural phrase, then follows the same notes across edits and break changes", () => {
    const { prior } = singerRepairFixture(defaultScoreTrack(1, defaultSequencerState().timing).pads[0]);
    const v = prior.vocals!;
    const spans = (data: Vocals, ids: string[] = []) =>
      expressionSpans(prior.notes, data, "dynamicsDb", ids, 1 / 40320);
    expect(spans(v).get("first")?.noteIds).toEqual(["first"]);
    expect(spans(v).get("deleted")?.noteIds).toEqual(["deleted", "middle"]);
    const selection = spans(v, ["first", "middle"]).get("first")!;
    expect(selection.noteIds).toEqual(["first", "deleted", "middle"]);
    const points: Point[] = [[0, -12], [5000, 2], [10000, -6]];
    const saved = changeExpression(v, { noteId: "first", dynamicsDb: points }, "dynamicsDb", selection.noteIds);
    expect(saved.expression).toEqual(v.expression);
    expect(spans(saved).get("middle")?.row.dynamicsDb).toEqual(points);
    prior.notes[2].startTicks += 40320;
    expect(spans(v).get("middle")?.noteIds).toEqual(["middle"]);
    expect(spans(saved).get("middle")?.end).toBe(18 * 20160);
    expect(spans(saved).get("first")?.noteIds).toEqual(selection.noteIds);
    expect(changeExpression(saved, { noteId: "first" }, "dynamicsDb", selection.noteIds)).toEqual(v);
  });

  it("matches Singer's phrase time across a rest with an accent on only the second note", () => {
    const { prior } = singerRepairFixture(defaultScoreTrack(1, defaultSequencerState().timing).pads[0]);
    const v = prior.vocals!;
    v.silentNoteIds = ["first"];
    v.phraseExpression = [{ noteIds: ["first", "deleted", "middle"], control: "dynamicsDb",
      points: [[0, -12], [5000, 0], [10000, -12]] }];
    const [, first, second] = prior.notes;
    second.startTicks += 4 * 20160;
    const spans = expressionSpans(prior.notes, v, "dynamicsDb", [], 1 / 40320);
    expect(spans.has("first")).toBe(false);
    const span = spans.get(first.id)!;
    expect(span.count).toBe(2);
    const curve = sampleSpline(span.row.dynamicsDb!, "dynamicsDb", true);
    const a = combinedSamples(first, span, "dynamicsDb", [], curve);
    const b = combinedSamples(second, span, "dynamicsDb", [[0, 2]], curve);
    expect([curveAt(a, 0), curveAt(a, 10000)]).toEqual([-12, -5.25]);
    expect([curveAt(b, 0), curveAt(b, 10000)]).toEqual([2, -10]);
  });

  it("validates membership per control and remaps phrase curves with copied and deleted notes", () => {
    const { prior } = singerRepairFixture(defaultScoreTrack(1, defaultSequencerState().timing).pads[0]);
    const v = prior.vocals!;
    const entry = { noteIds: ["first", "deleted"], control: "dynamicsDb" as const, points: [[0, -9], [9000, 3]] as Point[] };
    v.phraseExpression = [entry, { ...entry, control: "pitchCents" }];
    expect(readVocals(v, prior.notes).vocals).toEqual(v);
    for (const invalid of [
      { noteIds: [] }, { noteIds: ["missing"] }, { noteIds: ["first", "first"] }, { control: "vibrato" },
      { points: [[0, -50]] }, { points: [[0, 0], [0, 5]] }, { points: [] },
    ]) {
      expect(() => readVocals({ ...v, phraseExpression: [{ ...entry, ...invalid }] }, prior.notes)).toThrow();
    }
    expect(() => readVocals({ ...v, phraseExpression: [entry, { ...entry, noteIds: ["deleted"] }] }, prior.notes)).toThrow();
    const pasted = pasteScoreNotes(prior, prior, 16 * 20160, 32 * 20160);
    expect(pasted.vocals?.phraseExpression?.[2]).toEqual({ ...entry, noteIds: pasted.notes.slice(3, 5).map(n => n.id) });
    const trimmed = retainLyrics({ ...prior, notes: prior.notes.slice(1) });
    expect(trimmed.vocals?.phraseExpression?.[0].noteIds).toEqual(["deleted"]);
    expect(retainLyrics({ ...trimmed, notes: [] }).vocals?.phraseExpression).toEqual([]);
    expect(entry.noteIds).toEqual(["first", "deleted"]);
  });

  it("edits one handle at a time and keeps positions ordered and unique at the limit", () => {
    const original: Point[] = [[0, -20], [3000, -5], [7100, 50], [10000, 3]];
    expect(putPoint(original, [3000, 35])[1]).toEqual([3000, 35]);
    expect(putPoint(original, [8300, 15], 1)[1]).toEqual([7099, 15]);
    expect(putPoint(original, [0, 15], 1)[1]).toEqual([1, 15]);
    expect(original[1]).toEqual([3000, -5]);
    const full: Point[] = Array.from({ length: 64 }, (_, i) => [i * 100, i]);
    expect(putPoint(full, [50, 5])).toBe(full);
    expect(putPoint(full, [100, -8])[1]).toEqual([100, -8]);
  });

  it("samples the same bounded spline as Singer with exact anchors and constant ends", () => {
    const original: Point[] = [[0, -12], [5000, 0], [10000, -12]];
    expect(curveAt(original, 2500)).toBe(-6);
    expect(curveAt(sampleSpline(original, "dynamicsDb"), 2500)).toBe(-5.25);
    expect(curveAt([[8000, -10]], 0)).toBe(-10);
    expect(curveAt([], 8300)).toBe(0);
    for (let n = 1; n <= 64; n++) {
      const points: Point[] = Array.from({ length: n }, (_, i) => [i < 3 ? i : i * 101, i % 3 ? 12 : -36]);
      const samples = sampleSpline(points, "dynamicsDb");
      expect(samples.length).toBeLessThanOrEqual(64);
      expect(samples.every(([x, y], i) => (!i || x > samples[i - 1][0]) && y >= -36 && y <= 12)).toBe(true);
      expect(points.every(([x, y]) => curveAt(samples, x) === y)).toBe(true);
    }
  });

  it("simplifies an old stroke explicitly and retains both ends and its peak", () => {
    const dense: Point[] = Array.from({ length: 64 }, (_, i) => [i * 100, 4 - Math.abs(i - 30) / 3]);
    const anchors = simplifyCurve(dense, "dynamicsDb");
    expect(anchors.length).toBeLessThanOrEqual(8);
    expect(anchors[0]).toBe(dense[0]);
    expect(anchors[anchors.length - 1]).toBe(dense[63]);
    expect(anchors).toContainEqual(dense[30]);
    expect(dense).toHaveLength(64);
  });

  it("preserves per-control spline settings and rejects dangling or duplicate names", () => {
    const row = withCurve({ noteId: "a", tension: [[0, 1]] }, "pitchCents", [[0, 2], [50, -30]]);
    const vocals = { version: 1, language: "en", words: [], expression: [row] };
    const notes = [{ id: "a" }];
    expect(readVocals(vocals, notes).vocals).toEqual(vocals);
    expect(withCurve(row, "pitchCents", [])).toEqual({ noteId: "a", tension: [[0, 1]] });
    for (const splines of [[], ["pitchCents", "pitchCents"], ["breathiness"], ["vibrato"], ["toString"], null]) {
      expect(() => readVocals({ ...vocals, expression: [{ ...row, splines }] }, notes)).toThrow();
    }
  });

  it("shows a delayed vibrato with the renderer's attack ramp and syllable restart", () => {
    const v = { delay: 2000, depthCents: 50, rateHz: 5 };
    expect(vibratoAt(v, 500, 1, 0)).toBe(0);
    expect(vibratoAt(v, 2500, 1, 0)).toBeCloseTo(50 * 50 / 55);
    expect(vibratoAt(v, 4500, 1, 0)).toBeCloseTo(50);
    expect(vibratoAt(v, 4500, 1, 4500)).toBe(0);
  });

  it("invalidates only the edited control's compatibility choice and keeps other note data", () => {
    const prior: Vocals = { version: 1, language: "en", words: [],
      expression: [{ noteId: "a", tension: [[0, 1]], breathiness: [[0, 1]] }, { noteId: "b", pitchCents: [[0, 45]] }],
      compatibilityChoices: (["breathiness", "tension"] as const).map(control =>
        ({ control, targetId: "a", profileDigest: "a".repeat(64), valueDigest: "b".repeat(64) })),
    };
    const updated = changeExpression(prior, { noteId: "a", tension: [[0, 1]] }, "breathiness");
    expect(updated.compatibilityChoices?.map(c => c.control)).toEqual(["tension"]);
    const cleared = changeExpression(updated, { noteId: "a" }, "tension");
    expect(cleared.expression).toEqual([prior.expression![1]]);
    expect(cleared.compatibilityChoices).toEqual([]);
    expect(prior.expression![0].breathiness).toEqual([[0, 1]]);
  });
});
