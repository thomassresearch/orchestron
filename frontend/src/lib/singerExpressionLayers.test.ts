import { expect, it } from "vitest";
import data from "../../../backend/tests/fixtures/singer/expression.json";
import { defaultSequencerState } from "../store/appStoreModel";
import { authoredFormatVersions, checkAuthoredVersion } from "../store/authoredFormats";
import { defaultScoreTrack } from "./scoreSequencer";
import { pasteScoreNotes, readVocals, retainLyrics, type Vocals } from "./singer";
import { expressionSpans } from "./singerExpression";
import {
  expressionValue,
  partLayer,
  projectExpression,
  resetExpressionPart,
  writeExpressionPart,
} from "./singerExpressionLayers";

const notes = ["a", "b", "c", "d"].map((id, i) => ({
  id,
  startTicks: i * 100,
  durationTicks: 100,
  pitch: 60,
  velocity: 100,
}));
const vocals: Vocals = {
  version: 1,
  language: "en",
  words: [],
  expression: [
    {
      noteId: "a",
      pitchCents: [[0, 10]],
      tension: [
        [0, -1],
        [10000, 1],
      ],
      splines: ["tension"],
    },
  ],
  phraseExpression: [
    {
      noteIds: notes.map((n) => n.id),
      control: "dynamicsDb",
      points: [
        [0, -12],
        [10000, 0],
      ],
    },
  ],
};

it("inherits by control, suppresses one scope and restores the original without saving a projection", () => {
  const edited = writeExpressionPart(vocals, "lead", "alto", "tension", "a", undefined, { mode: "off" });
  const next = writeExpressionPart(edited, "lead", "alto", "vibrato", "a", undefined, {
    mode: "override",
    rateHz: 5,
    depthCents: 27,
    delay: 1400,
  });
  const view = projectExpression(next, partLayer(next, "alto"), notes, []);
  expect(view.expression![0].tension).toBeUndefined();
  expect(view.expression![0].pitchCents).toEqual([[0, 10]]);
  expect(expressionValue(view.expression![0], "vibrato")).toMatchObject({ mode: "override", depthCents: 27 });
  expect(next.expression).toEqual(vocals.expression);
  expect(writeExpressionPart(next, "lead", "alto", "vibrato", "a", undefined, undefined)).toEqual(edited);
  expect(resetExpressionPart(next, "alto")).toEqual(vocals);
});

it("keeps outer segments on the parent time axis and protects existing part ranges", () => {
  const view = projectExpression(vocals, undefined, notes, ["b", "c"]);
  const phrase = expressionSpans(notes, view, "dynamicsDb", [], 0.01).get("b")!;
  expect(phrase.noteIds).toEqual(["b", "c"]);
  const next = writeExpressionPart(vocals, "lead", "alto", "dynamicsDb", "b", phrase.noteIds, { mode: "off" });
  const resolved = projectExpression(next, partLayer(next, "alto"), notes, []);
  expect(resolved.phraseExpression?.find((p) => p.noteIds.includes("d"))?.points).toEqual(
    view.phraseExpression?.[2].points,
  );
  expect(expressionSpans(notes, resolved, "dynamicsDb", [], 0.01).get("b")!.row.dynamicsDb).toBeUndefined();
  expect(() => writeExpressionPart(next, "lead", "alto", "dynamicsDb", "a", ["a", "b"], { mode: "off" })).toThrow(
    "overlapping_expression",
  );
});

it("round trips the shared fixture, remaps paste and deletes orphan layers", () => {
  const track = defaultScoreTrack(1, defaultSequencerState().timing);
  const base = { ...track.pads[0], notes: [] };
  const pad = { ...base, notes, ...readVocals({ ...vocals, expressionOverrides: data }, notes) };
  expect(pad.vocals?.expressionOverrides).toEqual(data);
  const copied = pasteScoreNotes(base, pad, 0, 500);
  const entry = copied.vocals!.expressionOverrides!.layers[0];
  expect(entry.notes![0].noteId).toEqual(copied.notes[0].id);
  expect(entry.phrases![0].noteIds).toEqual([copied.notes[0].id]);
  expect(retainLyrics({ ...pad, notes: notes.slice(1) }).vocals?.expressionOverrides).toBeUndefined();
  expect(() => readVocals({ ...vocals, expressionOverrides: { ...data, version: 2 } }, notes)).toThrow();
  expect(() =>
    readVocals({ ...vocals, expressionOverrides: { ...data, layers: [data.layers[0], data.layers[0]] } }, notes),
  ).toThrow();
});

it("requires the expression format even when the only remaining edit is in redo", () => {
  const change = {
    kind: "replace" as const,
    path: ["lanes", 0, "definitions", 0, "payload", "vocals", "expressionOverrides"],
    after: data,
  };
  const sequencer = {
    ...defaultSequencerState(),
    clipHistory: { version: 2 as const, cursor: 0, basis: null, entries: [{ label: "Curve", changes: [change] }] },
  };
  expect(authoredFormatVersions(sequencer, [])).toEqual({ performance: 44, recovery: 26 });
  expect(() => checkAuthoredVersion("performance", 43, sequencer)).toThrow("version 44");
});
