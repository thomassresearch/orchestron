import { describe, expect, it } from "vitest";
import type { Vocals } from "./singer";
import { assignLyrics, demoLyrics, demoNotes, previewLyrics, readiness, singOnly } from "./singerLyrics";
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
    expect(proposal.words!.map((w) => w.text).join(" ")).toBe(fixture[lang].text.replace(",", "").replace(" +", ""));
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
