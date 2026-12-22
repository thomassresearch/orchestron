import { expect, it } from "vitest";
import layers from "../../../backend/tests/fixtures/singer/layers.json";
import {
  activeParts,
  pasteScoreNotes,
  readSinger,
  readVocals,
  retainLyrics,
  type SingerConfig,
  type EditRecord,
} from "./singer";
import { changeHarmony, regenerationDraft, saveGenerated, transferLine, type Span } from "./harmonyEdits";
import { activeMembers, requiresGuide, sizeChange, singerLayout } from "./singerChoir";
import { authoredFormatVersions } from "../store/authoredFormats";
import { defaultSequencerState } from "../store/appStoreModel";
import { defaultScoreTrack } from "./scoreSequencer";

function segments(record: EditRecord) {
  if (!("segments" in record)) throw Error("Expected timeline");
  return record.segments;
}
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
  const pieces = segments(next.vocals!.harmonyEdits!.edits[0]);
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
    segments(changeHarmony(pad, "lead", [spans[3]], { move: [5, 6] }).vocals!.harmonyEdits!.edits[0])[3]
      .start,
  ).toEqual([5, 6]);
});
it("protects both neighbours of a locked cut and rejects invalid gestures atomically", () => {
  for (const op of ["join", "whole", { delta: 1 }, { split: 2 }] as const)
    expect(() => changeHarmony(pad, "lead", spans, op)).toThrow("lockedPitch");
  expect(() => changeHarmony(pad, "lead", [spans[2]], { move: [3, 5] })).toThrow("lockedPitch");
  expect(() => changeHarmony(pad, "lead", [spans[0], spans[3]], { delta: 60 })).toThrow("pitchLimit");
  expect(() => changeHarmony(pad, "wrong", spans, "reset")).toThrow("wrongLineup");
  const reset = changeHarmony(pad, "lead", spans, "reset");
  expect(segments(reset.vocals!.harmonyEdits!.edits[0])).toEqual([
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
  expect(segments(pasted)[0].id).not.toBe("u1");
  expect(retainLyrics({ ...copy, notes }).vocals?.harmonyEdits).toEqual(layers);
  expect(retainLyrics({ ...copy, notes: [] }).vocals?.harmonyEdits).toBeUndefined();
  expect(() => readVocals({ ...pad.vocals, harmonyEdits: { ...layers, version: 3 } }, notes)).toThrow(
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

const member = "part-1-2";
const privateSpans = spans.map((s) => ({ ...s, memberId: member, manual: false, locked: false }));
it("keeps a singer override sparse, follows shared splits and rewrites its links on paste", () => {
  const own = changeHarmony(pad, "lead", [privateSpans[0]], { delta: 3 });
  const old = own.vocals!.harmonyEdits!;
  expect(old.version).toBe(2);
  expect(old.edits[2]).toMatchObject({
    target: { kind: "member", memberId: member },
    overrides: [{ segmentId: "u1", pitch: 67 }],
  });
  const split = changeHarmony(own, "lead", [spans[0]], { split: 3 });
  const edits = split.vocals!.harmonyEdits!.edits;
  expect(edits[2]).toMatchObject({
    overrides: segments(edits[0])
      .slice(0, 3)
      .map((s) => ({ segmentId: s.id, pitch: 67 })),
  });
  const paste = pasteScoreNotes(split, split, 80640, 161280).vocals!.harmonyEdits!.edits;
  expect(paste[5]).toMatchObject({
    overrides: segments(paste[3])
      .slice(0, 3)
      .map((s) => ({ segmentId: s.id, pitch: 67 })),
  });
  expect(segments(paste[3])[0].id).not.toBe("u1");
  expect(changeHarmony(own, "lead", [privateSpans[0]], "automatic").vocals!.harmonyEdits).toEqual(layers);
});

it("keeps private triplets independent, resets pitches separately, and validates inherited IDs", () => {
  const own = changeHarmony(pad, "lead", [privateSpans[1]], { delta: 4 });
  const split = changeHarmony(own, "lead", [privateSpans[1]], { split: 3 });
  const pieces = segments(split.vocals!.harmonyEdits!.edits[2]);
  expect(pieces.map((s) => s.start)).toEqual([
    [0, 1],
    [1, 4],
    [1, 3],
    [5, 12],
    [1, 2],
    [3, 4],
  ]);
  expect(pieces.map((s) => s.pitch)).toEqual([undefined, 69, 69, 69, undefined, undefined]);
  const shared = changeHarmony(split, "lead", [spans[0]], { delta: 1 });
  expect(segments(shared.vocals!.harmonyEdits!.edits[2])).toEqual(pieces);
  const reset = changeHarmony(split, "lead", [privateSpans[1]], "automatic");
  expect(segments(reset.vocals!.harmonyEdits!.edits[2])[1].pitch).toBeUndefined();
  expect(changeHarmony(reset, "lead", [privateSpans[1]], "reset").vocals!.harmonyEdits).toEqual(layers);
  const bad = structuredClone(own.vocals!);
  const edit = bad.harmonyEdits!.edits[2];
  if ("overrides" in edit) edit.overrides[0].segmentId = "missing";
  expect(() => readVocals(bad, notes)).toThrow("missing_harmony_segment");
});

it("protects a locked member from shared edits and permits explicit timing preservation", () => {
  const own = changeHarmony(pad, "lead", [privateSpans[3]], "lock");
  expect(() => changeHarmony(own, "lead", spans.slice(2), "join")).toThrow(
    expect.objectContaining({ locked: true, members: new Map([[member, new Set([69])]]) }),
  );
  expect(() => changeHarmony(own, "lead", spans.slice(2), "join", "first")).toThrow("lockedPitch");
  const merged = changeHarmony(own, "lead", spans.slice(2), "join", "preserve");
  expect(segments(merged.vocals!.harmonyEdits!.edits[0])).toHaveLength(3);
  const line = segments(merged.vocals!.harmonyEdits!.edits[2]);
  expect(line).toHaveLength(4);
  expect(line[3]).toMatchObject({ pitch: 69, locked: true });
  expect(() => changeHarmony(merged, "lead", privateSpans, "reset")).toThrow("lockedPitch");
});
it("retains a single inherited-onset member segment after removing subdivisions", () => {
  const one = changeHarmony(pad, "lead", [privateSpans[1]], "whole");
  expect(segments(one.vocals!.harmonyEdits!.edits[2])).toEqual([{ id: "u1", start: [0, 1] }]);
  const restored = changeHarmony(one, "lead", [privateSpans[0]], "follow");
  expect(restored.vocals!.harmonyEdits).toEqual(layers);
});
it("copies complete notes and promotes the chosen line without retargeting singers", () => {
  const solo = privateSpans.map((s, i) => ({ ...s, pitch: s.pitch + (i === 1 ? 3 : 0) }));
  const other = transferLine(pad, "lead", solo, ["part-1-0", "part-1-1"]);
  const edits = other.vocals!.harmonyEdits!.edits;
  expect(edits).toHaveLength(4);
  expect(segments(edits[2]).map((s) => s.pitch)).toEqual([64, 68, 67, 69]);
  expect(() => transferLine(other, "lead", solo, [undefined])).toThrow("lockedPitch");
  const unlocked = changeHarmony(other, "lead", [spans[1]], "unlock");
  const promoted = transferLine(unlocked, "lead", solo, [undefined]).vocals!.harmonyEdits!.edits;
  expect(segments(promoted[0]).map((s) => s.pitch)).toEqual([64, 68, 67, 69]);
  expect(promoted.slice(2)).toEqual(edits.slice(2));
});
it("keeps slot identity when changing priority and retains a covered guide dependency only for inheriting members", () => {
  const cfg = sizeChange(sizeChange(trio, 12, "lead"), 6, "lead");
  const upper = cfg.harmony!.parts[1];
  const ids = upper.memberIds!;
  upper.memberOrder = [ids[3], ids[2], ids[0], ids[1]];
  expect(activeMembers(upper, 2)).toEqual(ids.slice(2));
  expect(activeMembers(upper, 4)).toEqual(ids);
  const clear = changeHarmony(pad, "lead", [spans[0]], "automatic");
  const one = changeHarmony(clear, "lead", [privateSpans[0]], { delta: 1 });
  expect(requiresGuide(cfg, "lead", one.vocals, notes)).toBe(true);
  const both = changeHarmony(one, "lead", [{ ...privateSpans[0], memberId: ids[3] }], { delta: 2 });
  expect(requiresGuide(cfg, "lead", both.vocals, notes)).toBe(false);
  expect(requiresGuide(sizeChange(cfg, 12, "lead"), "lead", both.vocals, notes)).toBe(true);
});

it("changes only selected pitches and regenerates only automatic backing notes", () => {
  const base = changeHarmony(pad, "lead", [spans[2]], "automatic");
  const backing = spans.map((s, i) =>
    i === 2 ? { ...s, pitch: 63, soundingPitch: 65, manual: false } : s,
  );
  const edited = changeHarmony(base, "lead", [backing[3]], { delta: 4 }, undefined, backing);
  const saved = segments(edited.vocals!.harmonyEdits!.edits[0]);
  expect(saved[2]).toEqual({ id: "u3", start: [1, 2], generatedPitch: 63 });
  expect(saved[3].pitch).toBe(73);
  expect(saved[1].locked).toBe(true);
  const next = regenerationDraft(edited, "lead", backing);
  expect(segments(next.vocals!.harmonyEdits!.edits[0])[2]).toEqual({ id: "u3", start: [1, 2] });
  const regenerated = saveGenerated(next, "lead", [{ ...backing[2], pitch: 65 }]);
  const result = segments(regenerated.vocals!.harmonyEdits!.edits[0]);
  expect(result).toEqual([saved[0], saved[1], { ...saved[2], generatedPitch: 65 }, saved[3]]);
  expect(saved[2].generatedPitch).toBe(63);
});

it("persists unedited whole notes alongside local edits without converting them to manual overrides", () => {
  const notes = ["a", "b", "c"].map((id, i) => ({ ...pad.notes[0], id, startTicks: 80640 * i }));
  const source = { ...track.pads[0], notes };
  const line = notes.map(({ id }, i) => ({
    ...spans[0], noteId: id, segmentId: "whole", pitch: 64 + i, manual: false,
  }));
  const edited = changeHarmony(source, "lead", [line[0], line[2]], { delta: 2 }, undefined, line);
  const reopened = readVocals(edited.vocals, notes);
  const rows = reopened.vocals!.harmonyEdits!.edits;
  expect(rows.map((r) => segments(r)[0].pitch)).toEqual([66, undefined, 68]);
  expect(segments(rows[1])[0].generatedPitch).toBe(65);
  expect(requiresGuide(trio, "lead", reopened.vocals, notes)).toBe(true); // Part 3 still needs the reference.
  expect(requiresGuide(sizeChange(trio, 2, "lead"), "lead", reopened.vocals, notes)).toBe(false);
  const locked = changeHarmony(edited, "lead", [line[1]], "lock");
  expect(segments(locked.vocals!.harmonyEdits!.edits[1])[0]).toEqual({
    id: "whole", start: [0, 1], pitch: 65, locked: true,
  });
});
