import { expect, it } from "vitest";
import { adjust, capture, durationIdentity, effective, readBanks, recall } from "./markovPresets";
import { generateMarkov, initialChain } from "./markov";
import { useAppStore } from "../store/useAppStore";
import { buildPersistedAppStateSnapshot } from "../store/appStoreModel";
import { buildPerformanceExportPayload, parsePerformanceExportPayload } from "./bundleImportExport";

it("reserves inactive mass across edits, including multiple disabled targets", () => {
  const off = new Set([1, 3]);
  const row = [30, 30, 30, 10];
  expect(effective(row, off)).toEqual([50, 0, 50, 0]);
  const next = adjust(row, off, 0, 75);
  expect(next).toEqual([45, 30, 15, 10]);
  expect(effective(next, new Set([3]))[0]).toBe(50);
  expect(effective(next, new Set())).toEqual([45, 30, 15, 10]);
  expect(adjust([0, 100, 0], new Set([1]), 2, 40)).toEqual([0, 100, 0]);
});

it("matches identities on both axes including Start and compares musical time exactly", () => {
  const data = capture(
    "Verse",
    ["60", "62"],
    ["62"],
    [
      [80, 20],
      [25, 75],
      [30, 70],
    ],
  );
  const rows = recall(data, ["62", "60"])!;
  expect(rows).toEqual([
    [75, 25],
    [20, 80],
    [70, 30],
  ]);
  rows[0][0] = 0;
  expect(data.rows[1][1]).toBe(75);
  expect(recall(data, ["72", "74"])).toBeNull();
  expect(durationIdentity(1, 1, 4, 4)).toBe(durationIdentity(2520, 5040, 2, 4));
  expect(durationIdentity(1, 1, 4, 4)).not.toBe(durationIdentity(1, 1, 4, 8));
});

it("excludes switched-off pitches and durations at Start and later onsets", () => {
  const recipe = {
    pitch: initialChain(3, "pitch"),
    rhythm: initialChain(2, "rhythm"),
    pitchLength: 8,
    rhythmLength: 8,
    seed: 14,
    pitchActivity: [0, 100, 0],
    rhythmActivity: [0, 100],
  };
  const events = generateMarkov(8, [1, 2], recipe);
  expect(events.map((e) => [e.state, e.length])).toEqual(Array(4).fill([1, 2]));
});

it("round trips through native and recovery snapshots, clears on legacy load and omits both CSD modes", () => {
  const slot = capture("Verse", ["60", "62"], ["62"], initialChain(2, "pitch"));
  const banks = { melody: [slot, ...Array(9).fill(null)], duration: Array(10).fill(null) };
  const original = useAppStore.getState();
  try {
    useAppStore.setState({ markovPresets: banks });
    const state = useAppStore.getState();
    const snapshot = state.buildSequencerConfigSnapshot();
    expect(buildPersistedAppStateSnapshot(state).markovPresets).toEqual(banks);
    const params = { snapshot, selectedPatches: [], performanceName: "Verse", performanceDescription: "" };
    const native = parsePerformanceExportPayload(
      JSON.parse(JSON.stringify(buildPerformanceExportPayload(params).payload)),
    )!;
    expect(
      buildPerformanceExportPayload({ ...params, purpose: "csd" }).payload.performance.config,
    ).not.toHaveProperty("markovPresets");
    state.applySequencerConfigSnapshot({ ...snapshot, markovPresets: undefined });
    expect(useAppStore.getState().markovPresets).toBeUndefined();
    state.applySequencerConfigSnapshot(native.performance.config);
    expect(useAppStore.getState().markovPresets).toEqual(banks);
    expect(() => readBanks({ ...banks, melody: [slot] })).toThrow();
  } finally {
    useAppStore.setState(original, true);
  }
});

it("attenuates the incoming column directly and redistributes without opening zero edges", () => {
  const base = [30, 40, 30, 0],
    off = new Set<number>();
  for (const activity of [100, 75, 50, 25, 0]) {
    const levels = [100, activity, 100, 100];
    expect(effective(base, activity ? off : new Set([1]), levels)).toEqual([
      50 - activity * 0.2,
      activity * 0.4,
      50 - activity * 0.2,
      0,
    ]);
  }
  expect(effective([90, 10], off, [50, 100])).toEqual([45, 55]);
  expect(effective([90, 10], off, [50, 50])).toEqual([50, 50]);
  const levels = [100, 50, 100, 100];
  const edited = adjust(base, off, 1, 35, levels);
  expect(effective(edited, off, levels)[1]).toBeCloseTo(35);
  expect(edited[1]).toBeCloseTo(70);
  expect(edited[3]).toBe(0);
  expect(base).toEqual([30, 40, 30, 0]);
});

it("caps every reachable destination and flags insufficient Start capacity", () => {
  const row = effective([20, 30, 50, 0], new Set(), [30, 20, 40, 100]);
  expect(row).toEqual([30, 20, 40, 0]);
  const recipe = {
    pitchLength: 4,
    rhythmLength: 4,
    seed: 7,
    pitch: initialChain(2, "pitch"),
    rhythm: [
      [50, 50],
      [50, 50],
      [100, 0],
    ],
    rhythmActivity: [50, 100],
  };
  expect(() => generateMarkov(4, [1, 2], recipe)).toThrow("activity:rhythm:2");
});

it("accepts legacy slots and validates remembered levels", () => {
  const slot = capture("Verse", ["60", "62"], ["62"], initialChain(2, "pitch"), [75, 45.5]);
  const banks = { melody: [slot, ...Array(9).fill(null)], duration: Array(10).fill(null) };
  expect(readBanks(banks)?.melody[0]?.activity).toEqual([75, 45.5]);
  slot.activity = [0, 45];
  expect(() => readBanks(banks)).toThrow();
  delete slot.activity;
  expect(readBanks(banks)?.melody[0]?.activity).toBeUndefined();
});

it("fades continuously to zero while another destination is dimmed", () => {
  const row = [30, 40, 30];
  const almost = effective(row, new Set(), [50, 0.001, 100]);
  const muted = effective(row, new Set([1]), [50, 0, 100]);
  expect(muted[1]).toBe(0);
  expect(muted[0]).toBeCloseTo(almost[0], 2);
  expect(muted[2]).toBeCloseTo(almost[2], 2);
});
