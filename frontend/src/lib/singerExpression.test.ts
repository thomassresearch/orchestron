import { describe, expect, it } from "vitest";
import { changeExpression, curveAt, paintCurve, vibratoAt, type Point } from "./singerExpression";
import type { Vocals } from "./singer";

describe("Score expression", () => {
  it("keeps the rest of a hand drawn curve and interpolates between exact anchors", () => {
    const original: Point[] = [[0, -20], [3000, -5], [7100, 50], [10000, 3]];
    const changed = paintCurve(original, [[2700, 10], [4700, 40]]);
    expect(changed).toEqual([[0, -20], [2700, 10], [4700, 40], [7100, 50], [10000, 3]]);
    expect(original[1]).toEqual([3000, -5]);
    expect(curveAt(changed, 3700)).toBe(25);
    expect(curveAt([[8000, -10]], 0)).toBe(-10);
    expect(curveAt([], 8300)).toBe(0);
  });

  it("limits a dense stroke to 64 points without dropping untouched anchors", () => {
    const original: Point[] = [[0, 2], [10000, 3]];
    const stroke: Point[] = Array.from({ length: 500 }, (_, i) => [i + 100, 7]);
    const points = paintCurve(original, stroke);
    expect(points).toHaveLength(64);
    expect(points.slice(0, 2)).toEqual([original[0], stroke[0]]);
    expect(points.slice(-2)).toEqual([stroke[499], original[1]]);
    expect(points.every(([x], i) => !i || x > points[i - 1][0])).toBe(true);
    expect(paintCurve(points, [[50, 0]])).toBe(points);
    expect(paintCurve(points, [[100, -8]])[1]).toEqual([100, -8]);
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
