import { singerRepairFixture } from "../../tests/singerRepairFixture";
import { describe, expect, it } from "vitest";
import { pasteScoreNotes, readVocals, retainLyrics, type Vocals } from "./singer";
import { applyWordMove, lyricSpans, moveAttack, moveWord } from "./singerTiming";
import {
  assignLyrics,
  demoLyrics,
  demoNotes,
  links,
  lyricLine,
  previewLyrics,
  readiness,
  recoverStarts,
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
  it("consumes the old hold once when reopening a line whose word now has two syllables", () => {
    const existing = parse("Going + on +");
    existing[0].breakBefore = true;
    existing[0].syllables[0].startPosition = 1750;
    const line = lyricLine(existing);
    const preview = previewLyrics(line, notes, "a", { existing, counts: new Map([["Going", 2]]), fit: true });
    expect(preview.offset).toBe(4);
    const updated = assignLyrics({ ...blank, words: existing }, notes, notes, preview.words!, 4, true)!;
    expect(updated.words[0]).toMatchObject({ breakBefore: true, syllables: [
      { text: "Go", noteIds: ["0"], startPosition: 1750 }, { text: "ing", noteIds: ["1"] },
    ] });
    expect(updated.words[1]).toEqual(existing[1]);
    expect(lyricLine(existing)).toBe("Going + on +");
    expect(lyricLine(updated.words)).toBe("Go-ing on +");
    expect(readiness(notes, updated)).toBeUndefined();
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

describe("Moving whole words", () => {
  function shift(v: Vocals, index: number, delta: number, melody = notes) {
    const result = moveWord(v.words[index], lyricSpans(melody, links(v)), delta, 0.005);
    if (!result) return v;
    const updated = applyWordMove(v, result.changes);
    expect(readVocals(updated, melody).vocals).toEqual(updated);
    expect(readiness(melody, updated)).toBeUndefined();
    return updated;
  }
  const positions = (v: Vocals) => v.words.flatMap(w => w.syllables.map(s => s.startPosition ?? 0));
  const oneNote = notes.slice(0, 1);
  const shared = () => ({ ...blank, words: previewLyrics("go on with it", oneNote, "a", { fit: true }).words! });

  it("trades time between neighbours, fixes the outside ends and never crosses another word", () => {
    const v = shared();
    expect(positions(shift(v, 1, -10, oneNote))).toEqual([0, 1500, 4000, 7500]);
    expect(positions(shift(v, 1, 10, oneNote))).toEqual([0, 3500, 6000, 7500]);
    expect(positions(shift(v, 0, 10, oneNote))).toEqual([0, 3500, 5000, 7500]);
    expect(positions(shift(v, 3, -10, oneNote))).toEqual([0, 2500, 5000, 6500]);
    const limited = positions(shift(v, 1, 500, oneNote));
    expect(limited[2]).toBeLessThan(7500);
    expect(limited[2] - limited[1]).toBe(2500);
    expect(positions(v)).toEqual([0, 2500, 5000, 7500]);
  });

  it("keeps all syllables together across pitches and preserves the rest of the performance", () => {
    const v: Vocals = { ...blank, words: parse("sing a-long now"), expression: [{ noteId: "1", pitchCents: [[0, 20], [10000, 0]] }] };
    v.words[1].syllables[0].overrides = [{ alphabet: "a", phones: ["ah"] }];
    const early = shift(v, 1, -20);
    expect(positions(early)).toEqual([0, 8000, 8000, 8000]);
    expect(early.words.flatMap(w => w.syllables.map(s => s.noteIds))).toEqual([["0"], ["0","1"], ["1","2"], ["2","3"]]);
    expect(shift(early, 1, 20)).toEqual(v);
    expect(shift(v, 1, 1)).toBe(v);
    const held = { ...blank, words: parse("a long + day") };
    expect(shift(held, 1, 25).words.map(w => w.syllables[0].noteIds)).toEqual([["0","1"], ["1","2","3"], ["3"]]);
  });

  it("respects phrase breaks, rests, and isolated words", () => {
    const v = shared();
    v.words[2].breakBefore = true;
    expect(positions(shift(v, 1, 10, oneNote))).toEqual([0, 3500, 5000, 7500]);
    expect(positions(shift(v, 2, 10, oneNote))).toEqual([0, 2500, 5000, 8500]);
    v.words[3].breakBefore = true;
    expect(shift(v, 2, 10, oneNote)).toBe(v);
    const gap = notes.map((n, i) => ({ ...n, startTicks: n.startTicks + (i < 2 ? 0 : 10) }));
    const line = { ...blank, words: parse("sing on stay here") };
    expect(positions(shift(line, 1, 10, gap))).toEqual([0, 1000, 0, 0]);
    expect(positions(shift(line, 2, 10, gap))).toEqual([0, 0, 0, 1000]);
  });

  it("moves in musical time across unequal note lengths without taking over silent pitches", () => {
    const melody = [
      { ...notes[0], durationTicks: 50 },
      { ...notes[1], startTicks: 50, durationTicks: 150 },
      notes[2],
    ];
    const silent = { ...notes[3], startTicks: 0, durationTicks: 300, pitch: 48 };
    const v = { ...blank, words: previewLyrics("hold me close", melody, "a").words!, silentNoteIds: [silent.id] };
    const moved = shift(v, 1, 15, [silent, ...melody]);
    expect(positions(moved)).toEqual([0, 1000, 1500]);
    expect(moved.silentNoteIds).toEqual([silent.id]);
    expect(moved.words.map(w => w.syllables[0].noteIds)).toEqual([["0", "1"], ["1", "2"], ["2"]]);
  });

  it("drops a hold when a second syllable rounds to the note start after snapping the whole word", () => {
    const melody = [notes[0], { ...notes[1], durationTicks: 25 },
      { ...notes[2], startTicks: 125 }, { ...notes[3], startTicks: 225 }];
    const words = parse("hold me-lo now");
    const [hold, me, lo] = words.flatMap(w => w.syllables);
    hold.noteIds.push("1");
    me.startPosition = 4003;
    me.noteIds.push("2");
    lo.startPosition = 1001;
    // Snapping "me" to tick 100 puts "lo" at 125.0025, stored as 0% of note 2.
    const moved = shift({ ...blank, words }, 1, -9, melody);
    expect(moved.words[1].syllables.map(s => [s.noteIds, s.startPosition])).toEqual([
      [["1"], undefined], [["2"], undefined],
    ]);
  });
});

describe("Repairing a broken lyric line", () => {
  const base = defaultScoreTrack(1, defaultSequencerState().timing).pads[0];
  it("repairs only the full line, keeps surviving starts without history and protects hidden links", () => {
    const { current } = singerRepairFixture(base);
    const { notes } = current;
    const v = current.vocals!;
    const saved = structuredClone(current);
    const p = previewLyrics("Sun-day Aft-ern-oon", notes, "arpabet-1", { existing: v.words, fit: true });
    expect(assignLyrics(v, notes, notes, p.words!, 3)).toBeUndefined();
    const result = assignLyrics(v, notes, notes, p.words!, 3, true)!;
    expect(result.words[0]).toEqual(v.words[0]);
    expect(result.words[1]).toMatchObject({ id: "two", text: "Afternoon", breakBefore: true });
    expect(result.words[1].syllables[1].startPosition).toBe(5000);
    expect(readiness(notes, result)).toBeUndefined();
    expect(current).toEqual(saved);
    v.words[1].syllables[0].noteIds = ["hidden"];
    expect(assignLyrics(v, notes, notes, p.words!, 3, true)).toBeUndefined();
    v.words[1].syllables[0].noteIds = [];
    v.words[1].syllables[2].noteIds.push("hidden");
    expect(assignLyrics(v, notes, notes, p.words!, 3, true)).toBeUndefined();
  });

  it("preserves unused words, silent notes, corrections and shared boundaries when durations change", () => {
    const { prior, current } = singerRepairFixture(base);
    const v = current.vocals!;
    const targets = current.notes.map((n, i) => ({ ...n, startTicks: [0, 100, 200][i], durationTicks: i === 2 ? 1500 : 100 }));
    const unused = { id: "later", text: "hi", syllables: [{ id: "hi", text: "hi", noteIds: [] }] };
    const correction = [{ alphabet: "arpabet-1", phones: ["uw", "n"] }];
    v.words[1].syllables[2].overrides = correction;
    const existing = v.words.slice();
    v.words.push(unused);
    v.silentNoteIds = ["other"];
    const recovered = recoverStarts(existing, [prior.vocals!]);
    const p = previewLyrics("Sun-day aft-ern-oon", targets, "arpabet-1", { existing, recovered, fit: true });
    const all = [...targets, { ...notes[0], id: "other" }];
    const result = assignLyrics(v, all, targets, p.words!, 3, true)!;
    expect(result.words[2]).toEqual(unused);
    expect(result.words[1].syllables[2].overrides).toEqual(correction);
    expect(result.silentNoteIds).toEqual(["other"]);
    expect(result.words.flatMap(w => w.syllables.slice(1, 2).map(s => [s.noteIds[0], s.startPosition])))
      .toEqual([["first", 3708], ["middle", 7667]]);
    expect(readVocals(result, all).vocals).toEqual(result);
    expect(readiness(all, result)).toBeUndefined();
  });

  it("detects a partial word even when every audible note has a label or an explicit silence", () => {
    const { current } = singerRepairFixture(base);
    const v = current.vocals!;
    expect(readiness(current.notes, v)).toMatchObject({ problem: "missing", note: { id: "final" } });
    v.silentNoteIds = ["final"];
    expect(readiness(current.notes, v)).toMatchObject({ problem: "incomplete", word: { text: "afternoon" } });
  });

  it("uses the latest matching identity and never resurrects a deliberately reset start", () => {
    const { prior, current } = singerRepairFixture(base);
    const other = structuredClone(prior.vocals!);
    other.words[1].id = "unrelated";
    other.words[1].syllables[1].startPosition = 7000;
    expect(recoverStarts(current.vocals!.words, [other, prior.vocals!]).get("ern")).toBe(7667);
    other.words[1].id = "two";
    delete other.words[1].syllables[1].startPosition;
    expect(recoverStarts(current.vocals!.words, [other, prior.vocals!]).get("ern")).toBe(0);
  });

  it("recovers the timed start of a syllable whose only surviving link is a hold", () => {
    const prior = { ...blank, words: parse("sky +") };
    prior.words[0].syllables[0].startPosition = 2450;
    const remaining = [notes[1]];
    const v = retainLyrics({ ...base, notes: remaining, vocals: prior }).vocals!;
    expect(readiness(remaining, v)?.problem).toBe("attack");
    const recovered = recoverStarts(v.words, [v, prior]);
    const p = previewLyrics(lyricLine(v.words), remaining, "a", { existing: v.words, recovered, fit: true });
    const result = assignLyrics(v, remaining, remaining, p.words!, 1, true)!;
    expect(result.words[0].syllables[0]).toMatchObject({ noteIds: ["1"], startPosition: 2450 });
    expect(readiness(remaining, result)).toBeUndefined();
  });

  it("repairs crossings after notes change order and keeps starts off detached surplus text", () => {
    const target = notes.slice(0, 2);
    const swapped = previewLyrics("sun-day", [...target].reverse(), "a").words!;
    const refit = previewLyrics("sun-day", target, "a", { existing: swapped });
    expect(refit.words![0].syllables.map(s => s.noteIds)).toEqual([["0"], ["1"]]);
    const { prior, current } = singerRepairFixture(base);
    const existing = current.vocals!.words;
    const recovered = recoverStarts(existing, [prior.vocals!]);
    const p = previewLyrics(lyricLine(existing), current.notes, "a", { existing, recovered, fit: false });
    expect(p.words![1].syllables[1].noteIds).toEqual([]);
    expect(p.words![1].syllables[1]).not.toHaveProperty("startPosition");
    expect(readVocals({ ...blank, words: p.words! }, current.notes).vocals?.words).toEqual(p.words);
  });
});
