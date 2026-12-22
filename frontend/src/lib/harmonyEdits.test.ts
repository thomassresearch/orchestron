import { expect, it } from "vitest";
import layers from "../../../backend/tests/fixtures/singer/layers.json";
import {
  activeParts,
  pasteScoreNotes,
  readSinger,
  readVocals,
  retainLyrics,
  type SingerConfig,
} from "./singer";
import { changeHarmony, type Span } from "./harmonyEdits";
import { requiresGuide, sizeChange, singerLayout } from "./singerChoir";
import { authoredFormatVersions } from "../store/authoredFormats";
import { defaultSequencerState } from "../store/appStoreModel";
import { defaultScoreTrack } from "./scoreSequencer";

const state = defaultSequencerState();
const track = defaultScoreTrack(1, state.timing);
const notes = [{ id: "a", pitch: 60, startTicks: 0, durationTicks: 80640, velocity: 100 }];
const pad = {
  ...track.pads[0],
  notes,
  ...readVocals({ version: 1, language: "en", words: [], harmonyEdits: layers }, notes),
};
const spans: Span[] = layers.edits[0].segments.map((s) => ({
  noteId: "a",
  partId: "part-1",
  segmentId: s.id,
  pitch: s.pitch,
  start: [s.start[0], s.start[1]],
  locked: !!s.locked,
  manual: true,
  phrase: 0,
  warnings: [],
}));
const voice = (c: string) => ({ bankId: c, digest: c.repeat(64), version: "1", adapterRevision: "1" });
const trio: SingerConfig = {
  version: 1,
  mode: "independent",
  count: 3,
  voices: [voice("a"), voice("b")],
  harmony: {
    version: 1,
    method: "diatonic",
    parts: [
      { interval: 0, levelDb: 0, voiceDigest: voice("b").digest },
      { interval: 2, levelDb: -3 },
      { interval: -2, levelDb: -3 },
    ],
    reference: { kind: "score", padIndex: 0, trackId: "guide", interpretation: "bass" },
  },
};

it("keeps exact nested thirds, manual inheritance and stable left identity", () => {
  const next = changeHarmony(pad, "lead", [spans[2]], { split: 3 });
  const pieces = next.vocals!.harmonyEdits!.edits[0].segments;
  expect(pieces.map((s) => s.start)).toEqual([
    [0, 1],
    [1, 4],
    [1, 2],
    [7, 12],
    [2, 3],
    [3, 4],
  ]);
  expect(pieces.slice(2, 5).map((s) => s.pitch)).toEqual([67, 67, 67]);
  expect(pieces[2].id).toBe("u3");
  expect(next.notes).toBe(pad.notes);
  expect(next.vocals?.harmonyEdits?.edits[1]).toEqual(layers.edits[1]);
  expect(
    changeHarmony(pad, "lead", [spans[3]], { move: [5, 6] }).vocals?.harmonyEdits?.edits[0].segments[3].start,
  ).toEqual([5, 6]);
});
it("protects both neighbours of a locked cut and rejects invalid gestures atomically", () => {
  for (const op of ["join", "whole", { delta: 1 }, { split: 2 }] as const)
    expect(() => changeHarmony(pad, "lead", spans, op)).toThrow("lockedPitch");
  expect(() => changeHarmony(pad, "lead", [spans[2]], { move: [3, 5] })).toThrow("lockedPitch");
  expect(() => changeHarmony(pad, "lead", [spans[0], spans[3]], { delta: 60 })).toThrow("pitchLimit");
  expect(() => changeHarmony(pad, "wrong", spans, "reset")).toThrow("wrongLineup");
  const reset = changeHarmony(pad, "lead", spans, "reset");
  expect(reset.vocals!.harmonyEdits!.edits[0].segments).toEqual([
    { id: "u1", start: [0, 1] },
    layers.edits[0].segments[1],
    { id: "u3", start: [1, 2] },
  ]);
  expect(pad.vocals?.harmonyEdits).toEqual(layers);
});
it("remaps pasted note and subdivision identities and keeps edits through hiding", () => {
  const copy = pasteScoreNotes(pad, pad, 80640, 161280);
  const pasted = copy.vocals!.harmonyEdits!.edits[2];
  expect(pasted.noteId).toBe(copy.notes[1].id);
  expect(pasted.segments[0].id).not.toBe("u1");
  expect(retainLyrics({ ...copy, notes }).vocals?.harmonyEdits).toEqual(layers);
  expect(retainLyrics({ ...copy, notes: [] }).vocals?.harmonyEdits).toBeUndefined();
  expect(() => readVocals({ ...pad.vocals, harmonyEdits: { ...layers, version: 2 } }, notes)).toThrow(
    "unsupported_singer_version",
  );
});
it("preserves mode, pinned melody, priority and high-water roster after save and reload", () => {
  const twelve = sizeChange(trio, 12, "lead");
  let cfg = sizeChange(twelve, 2, "lead");
  cfg.harmony!.activationOrder = ["part-0", "part-2", "part-1"];
  const members = cfg.harmony!.parts.map((p) => p.memberIds);
  expect(members.map((ids) => ids!.length)).toEqual([4, 4, 4]);
  expect(activeParts(cfg.harmony!, 2).map((p) => p.partId)).toEqual(["part-0", "part-2"]);
  cfg = sizeChange(cfg, 1, "lead");
  expect(singerLayout(cfg).active).toEqual([voice("b")]);
  expect(requiresGuide(cfg, "lead", undefined, notes)).toBe(false);
  cfg = sizeChange(readSinger(JSON.parse(JSON.stringify(cfg))).singer!, 12, "lead");
  expect(cfg.mode).toBe("independent");
  expect(cfg.harmony!.parts.map((p) => p.memberIds)).toEqual(members);
  expect(requiresGuide(cfg, "lead", pad.vocals, notes)).toBe(false);
  expect(requiresGuide(cfg, "lead", undefined, notes)).toBe(true);
  expect(authoredFormatVersions(state, [{ singer: cfg }])).toEqual({ performance: 42, recovery: 24 });
  expect(authoredFormatVersions(state, [], undefined, [{ path: ["vocals", "harmonyEdits"] }])).toEqual({
    performance: 42,
    recovery: 24,
  });
});
