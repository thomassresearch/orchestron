import { describe, expect, it } from "vitest";
import { pasteScoreNotes, readVocals, retainLyrics, type Vocals } from "./singer";
import { moveAttack } from "./singerTiming";
import {
  assignLyrics,
  demoLyrics,
  demoNotes,
  links,
  lyricLine,
  previewLyrics,
  readiness,
  singOnly,
} from "./singerLyrics";
import { defaultScoreTrack } from "./scoreSequencer";
import { defaultSequencerState } from "../store/appStoreModel";
import fixture from "../../../backend/tests/fixtures/singer/phrases.json";

const notes = Array.from({ length: 4 }, (_, i) => ({
  id: String(i),
  startTicks: i * 100,
  durationTicks: 100,
  pitch: 60,
  velocity: 100,
}));
const blank: Vocals = { version: 1, language: "en", words: [] };
const parse = (line: string) => previewLyrics(line, notes, "arpabet-1").words!;

describe("Singer text assignment", () => {
  it.each(["en", "de"] as const)("maps the entire %s reference melody", (lang) => {
    const pad = defaultScoreTrack(1, defaultSequencerState().timing).pads[0];
    const { notes } = demoNotes(pad, lang, 20160, 4);
    const proposal = previewLyrics(demoLyrics[lang], notes, "test");
    expect(proposal.offset).toBe(notes.length);
    expect(notes.map((n) => n.pitch)).toEqual(fixture[lang].notes.map((n) => n[0]));
    expect(proposal.words!.map((w) => w.text).join(" ")).toBe(
      fixture[lang].text.replace(",", "").replace(" +", ""),
    );
    expect(readiness(notes, { ...blank, words: proposal.words! })).toBeUndefined();
  });
  it("rejects ambiguous holds and preserves unrelated words, phones, surplus text and selection", () => {
    expect(previewLyrics("+ la", notes, "a").problem).toBe("attack");
    expect(previewLyrics("la +", [notes[0], notes[2]], "a").at).toBe(3);
    const source = { ...blank, words: parse("/w eh n/ the sun +") };
    expect(source.words[0].syllables[0].overrides![0].phones).toEqual(["w", "eh", "n"]);
    expect(assignLyrics(source, notes, [notes[2]], parse("la"), 1)).toBeUndefined();
    const target = [notes[1]],
      changes = previewLyrics("a b", target, "a");
    const updated = assignLyrics(source, notes, target, changes.words!, changes.offset!)!;
    expect(updated.words[0]).toEqual(source.words[0]);
    expect(updated.words[2]).toEqual(source.words[2]);
    expect(updated.words[3].syllables[0].noteIds).toEqual([]);
    expect(readiness(notes, updated)).toBeUndefined();
    expect(source.words[1].text).toBe("the");
  });
  it("requires explicit exclusions for chords and never selects a top voice", () => {
    const chord = [notes[0], { ...notes[1], startTicks: 0 }];
    const v = { ...blank, words: parse("la la") };
    expect(readiness(chord, v)?.problem).toBe("overlap");
    const solo = singOnly(v, chord, ["0"]);
    expect(solo.silentNoteIds).toEqual(["1"]);
    expect(readiness(chord, solo)).toBeUndefined();
    expect(solo.words[1].syllables[0].noteIds).toEqual([]);
  });
});

describe("Lyrics within notes", () => {
  const melody = notes.slice(0, 2);
  const shared = () => ({ ...blank, words: previewLyrics("goes down", [notes[0]], "a", { fit: true }).words! });

  it("uses dictionary counts for plain text and prioritizes explicit divisions and manual phones", () => {
    const counts = new Map([
      ["hello", 2],
      ["sky", 2],
    ]);
    const preview = previewLyrics("hello s-ky /s k ay/", notes, "a", { counts });
    expect(preview.words!.map((w) => w.syllables.map((s) => s.text))).toEqual([
      ["hel", "lo"],
      ["s", "ky"],
      ["s k ay"],
    ]);
    expect(lyricLine(preview.words!)).toBe("hel-lo s-ky /s k ay/");
  });
  it("partitions one note, then preserves its timing, expression, and untouched corrections while editing the line", () => {
    const v: Vocals = shared();
    const [first, second] = v.words.map((w) => w.syllables[0]);
    expect(second.startPosition).toBe(5000);
    first.overrides = [{ alphabet: "a", phones: ["g", "ow", "z"], weights: [1, 2, 1] }];
    v.expression = [
      {
        noteId: "0",
        dynamicsDb: [
          [0, -6],
          [10000, 0],
        ],
      },
    ];
    const moved = moveAttack(v, notes, second.id, { note: notes[0], position: 6250 })!;
    const preview = previewLyrics(lyricLine(moved.words).replace("down", "up"), [notes[0]], "a", {
      existing: moved.words,
    });
    const updated = assignLyrics(moved, notes, [notes[0]], preview.words!, preview.offset!)!;
    expect(
      links(updated)
        .get("0")!
        .map((l) => [l.word.text, l.position]),
    ).toEqual([
      ["goes", 0],
      ["up", 6250],
    ]);
    expect(updated.words[0]).toEqual(v.words[0]);
    expect(updated.expression).toEqual(v.expression);
    expect(readiness([notes[0]], updated)).toBeUndefined();
    expect(second.startPosition).toBe(5000);
    expect(readVocals(updated, notes).vocals).toEqual(updated);
  });
  it("moves across pitches and back by transferring only touching holds", () => {
    const v = { ...blank, words: parse("when the sun +") };
    const id = v.words[1].syllables[0].id;
    const early = moveAttack(v, notes, id, { note: notes[0], position: 4000 })!;
    expect(early.words[1].syllables[0].noteIds).toEqual(["0", "1"]);
    expect(readiness(notes, early)).toBeUndefined();
    const later = moveAttack(early, notes, id, { note: notes[1], position: 2500 })!;
    expect(later.words[0].syllables[0].noteIds).toEqual(["0", "1"]);
    expect(later.words[1].syllables[0].noteIds).toEqual(["1"]);
    expect(readiness(notes, later)).toBeUndefined();
    expect(moveAttack(later, notes, id, { note: notes[1], position: 0 })).toEqual(v);
    expect(moveAttack(v, notes, id, { note: notes[0], position: 0 })).toBeUndefined();
    expect(moveAttack(v, notes, id, { note: notes[2], position: 100 })).toBeUndefined();
  });
  it("allows an explicit hold and an attack on the same note", () => {
    const line = previewLyrics("sky + high", melody, "a", { fit: true });
    expect(line.words![0].syllables[0].noteIds).toEqual(["0", "1"]);
    expect(line.words![1].syllables[0]).toMatchObject({ noteIds: ["1"], startPosition: 5000 });
    const v = { ...blank, words: line.words! };
    expect(readiness(melody, v)).toBeUndefined();
    expect(readVocals(v, melody).vocals).toEqual(v);
    expect(previewLyrics("sky +", [melody[0]], "a", { fit: true }).problem).toBe("attack");
  });
  it("keeps independent shared attacks on paste, and removes their positions with their note", () => {
    const pad = defaultScoreTrack(1, defaultSequencerState().timing).pads[0];
    const source = { ...pad, vocals: shared(), notes: [notes[0]] };
    const pasted = pasteScoreNotes(source, source, 100, 500);
    expect(pasted.vocals!.words[3].syllables[0]).toMatchObject({
      noteIds: [pasted.notes[1].id],
      startPosition: 5000,
    });
    expect(readiness(pasted.notes, pasted.vocals!)).toBeUndefined();
    const removed = retainLyrics({ ...pasted, notes: [notes[0]] });
    expect(removed.vocals!.words[3].syllables[0]).not.toHaveProperty("startPosition");
    expect(readVocals(removed.vocals, removed.notes).vocals).toEqual(removed.vocals);
    expect(readVocals(singOnly(shared(), melody, ["1"]), melody).vocals!.silentNoteIds).toEqual(["0"]);
  });
  it("rejects unordered, duplicate, out-of-range, dangling and silent shared attacks", () => {
    const v = shared();
    const [first, second] = v.words.map((w) => w.syllables[0]);
    for (const position of [0, -1, 1.5, 10000, NaN]) {
      second.startPosition = position;
      expect(() => readVocals(v, notes)).toThrow();
    }
    first.startPosition = 6000;
    second.startPosition = 4000;
    expect(() => readVocals(v, notes)).toThrow();
    second.startPosition = 7000;
    expect(() => readVocals({ ...v, silentNoteIds: ["0"] }, notes)).toThrow();
    second.noteIds = [];
    expect(() => readVocals(v, notes)).toThrow();
  });
});
