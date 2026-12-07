// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { badgeLabel, stepChord, useScratchpad } from "./keyboardScratchpad";
import { SEQUENCER_CHORD_OPTIONS } from "./sequencer";

const idea = { notes: [60], velocity: 87, rootLabel: "C4" };
afterEach(() => {
  useScratchpad.setState(useScratchpad.getInitialState(), true);
  localStorage.clear();
  vi.restoreAllMocks();
});

it("matches the exact pitches of every melodic chord, including chromatic chords", () => {
  expect(stepChord(idea, "D", "dorian")).toBe("none");
  for (const chord of SEQUENCER_CHORD_OPTIONS) {
    const captured = { ...idea, notes: chord.intervals.map(n => 60 + n) };
    expect(stepChord(captured, "D", "dorian")).toBe(chord.value);
    expect(badgeLabel(captured)).toBe("C(4) " + chord.label);
  }
});
it("retains mixed-scale voicings and ninths for Score", () => {
  const mixed = { ...idea, notes: [60, 64, 69] };
  const ninth = { ...idea, notes: [60, 64, 67, 71, 74] };
  expect(badgeLabel(mixed)).toBe("C4 · E4 · A4");
  expect(badgeLabel(ninth)).toBe("C(4) maj9");
  for (const b of [mixed, ninth]) expect(stepChord(b, "C", "ionian")).toBeNull();
});
it("persists duplicate ideas independently and restores their reordered sequence", async () => {
  const { memorize, move } = useScratchpad.getState();
  memorize(idea); memorize(idea);
  const [first, second] = useScratchpad.getState().entries;
  expect(first.id).not.toBe(second.id);
  move(second.id, 0);
  vi.resetModules();
  const restored = await import("./keyboardScratchpad");
  expect(restored.useScratchpad.getState().entries).toEqual([second, first]);
});
it("retains captured notes for the session when storage fails", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
  useScratchpad.getState().memorize(idea);
  expect(useScratchpad.getState()).toMatchObject({ open: true, unsaved: true, entries: [idea] });
});
