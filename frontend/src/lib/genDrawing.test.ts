import { expect, it } from "vitest";
import { breakpoints, curveSamples, fit, invalidPoints, replaceStroke, waveform, withPoints } from "./genDrawing";
import { defaultGenNodeConfig, getGenNodeConfig, setGenNodeConfig, buildGenNodePreview } from "./genNodeConfig";

const c = { ...defaultGenNodeConfig(), routineNumber: 7, displayName: "Attack", tableSize: 1024 };
it("round trips jumps and editor metadata without changing the table", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 512, y: 2 },
    { x: 512, y: -2 },
    { x: 1024, y: 0 }
  ];
  const saved = getGenNodeConfig(setGenNodeConfig({}, "node", withPoints(c, points)), "node");
  expect(breakpoints(saved)).toEqual(points);
  expect(saved.displayName).toBe("Attack");
  expect(buildGenNodePreview(saved).args).toEqual(["0", "512", "2", "0", "-2", "512", "0"]);
  expect(invalidPoints(8, points, 1024)).toBe(true);
});
it("keeps fractional spline boundaries until explicitly fitted", () => {
  const spline = withPoints({ ...c, routineNumber: 8 }, [
    { x: 0, y: 0 },
    { x: 2.25, y: 1 },
    { x: 10, y: 0 }
  ]);
  expect(spline.segments[1].length).toBe(7.75);
  expect(breakpoints(fit(spline))[1].x).toBeCloseTo(230.4);
  expect(waveform(spline).some((p) => p.y === 1)).toBe(true);
});
it("holds the last GEN17 value without adding an authored point", () => {
  const steps = [
    { x: 0, y: 1 },
    { x: 12, y: -3 }
  ];
  expect(curveSamples(steps, 17, 64, 20)).toEqual([steps[0], { x: 12, y: 1 }, steps[1], { x: 64, y: -3 }]);
  expect(invalidPoints(17, steps, 12)).toBe(true);
});
it("simplifies either stroke direction while preserving both outside sections", () => {
  const before = [
    { x: 0, y: 4 },
    { x: 20, y: 1 },
    { x: 40, y: 0 },
    { x: 90, y: 3 }
  ];
  const stroke = Array.from({ length: 51 }, (_, i) => ({ x: i + 20, y: i / 50 }));
  const expected = [before[0], stroke[0], stroke[50], before[3]];
  expect(replaceStroke(before, stroke, false, 0.01)).toEqual(expected);
  expect(replaceStroke(before, stroke.reverse(), false, 0.01)).toEqual(expected);
  const full = Array.from({ length: 256 }, (_, x) => ({ x: x * 10, y: 0 }));
  expect(replaceStroke(full, [{ x: 5, y: 1 }], false, 0.01)).toBeNull();
  expect(replaceStroke(full.slice(2), stroke, true, 0.001)?.length).toBeLessThanOrEqual(256);
});
it("bounds rendering independently of table size and declines raw expressions", () => {
  expect(waveform({ ...c, tableSize: 4194304, routineNumber: 10 }, 96)).toHaveLength(97);
  expect(waveform({ ...c, routineNumber: 19, gen19Partials: null, rawArgsText: "expr:1" })).toEqual([]);
  expect(
    waveform({ ...c, routineName: "padsynth", rawArgsText: "440, 10, 1, 1, 1, 1, 1, 0.5" }).length
  ).toBeGreaterThan(1);
  expect(waveform({ ...c, routineName: "padsynth", rawArgsText: "440, 10, 1, 1, 1, 1, expr:1" })).toEqual([]);
});
it("matches the Csound GEN20 Gaussian half-radius at sigma 0.5", () => {
  const points = waveform({ ...c, routineNumber: 20, gen20WindowType: 6, gen20Opt: 0.5 }, 16);
  expect(points[4].y).toBeCloseTo(1.5229979744717235e-8, 12);
});
