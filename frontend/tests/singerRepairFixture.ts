import type { ScorePadState } from "../src/types";
import { retainLyrics } from "../src/lib/singer";

// The middle note was removed, the last one moved earlier and a new final note drawn.
export function singerRepairFixture(base: ScorePadState) {
  const note = (id: string, pitch: number, start: number, duration: number) => ({
    id, pitch, velocity: 100, startTicks: start * 20160, durationTicks: duration * 20160,
  });
  const prior: ScorePadState = {
    ...base, lengthBeats: 16,
    notes: [note("first", 68, 0, 4), note("deleted", 70, 4, 4), note("middle", 67, 8, 8)],
    vocals: {
      version: 1, language: "en", takeRevision: 3,
      expression: [{ noteId: "middle", dynamicsDb: [[0, -3], [10000, 0]] }],
      words: [
        { id: "one", text: "Sunday", syllables: [
          { id: "sun", text: "Sun", noteIds: ["first"] },
          { id: "day", text: "day", noteIds: ["first"], startPosition: 3708 },
        ] },
        { id: "two", text: "afternoon", breakBefore: true, syllables: [
          { id: "aft", text: "aft", noteIds: ["deleted"] },
          { id: "ern", text: "ern", noteIds: ["deleted"], startPosition: 7667 },
          { id: "oon", text: "oon", noteIds: ["middle"] },
        ] },
      ],
    },
  };
  const current = retainLyrics({ ...prior, notes: [
    note("first", 56, 0, 4), note("middle", 58, 4, 8), note("final", 56, 12, 4),
  ] });
  return { prior, current };
}
