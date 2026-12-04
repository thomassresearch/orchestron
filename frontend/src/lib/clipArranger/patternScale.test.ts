import { expect, it } from "vitest";
import { defaultSequencerPads, defaultSequencerState } from "../../store/appStoreModel";
import { newStructurePattern } from "../../components/clipArranger/ContentEditor";
import { QUARTER_TICKS as Q, type ClipLane, type ClipArrangement } from "./model";
import { songPatternScale } from "./patternScale";

const dorian = { scaleRoot: "D", scaleType: "neutral", mode: "dorian" } as const;
const minor = { scaleRoot: "D", scaleType: "minor", mode: "aeolian" } as const;
const major = { scaleRoot: "C", scaleType: "major", mode: "ionian" } as const;
function lane(id: string, scale: ReturnType<typeof songPatternScale>): ClipLane {
  return {
    id, source: "sequencer", cycleTicks: null,
    definitions: [{ id: "p", name: "Pattern", revision: 0, kind: "pattern", source: "sequencer",
      payload: { ...defaultSequencerPads()[0], ...scale } }],
    clips: [{ id: "clip", name: "Clip", start: 0, length: 8 * Q, offset: 0, mode: "loop",
      children: [{ id: "use", definitionId: "p" }] }]
  };
}
const song = (...lanes: ClipLane[]): ClipArrangement => ({ version: 1, revision: 0, end: 8 * Q, lanes });

it("initializes a new pattern from the unique leading combination across melodic tracks", () => {
  const state = defaultSequencerState();
  const target = lane(state.tracks[0].id, minor);
  state.clipArrangement = song(target, lane("b", dorian), lane("c", major), lane("d", dorian));
  expect(newStructurePattern(target, state, "english").payload).toMatchObject({ ...dorian, lengthBeats: 4 });
});

it("counts nested patterns once and ignores unused definitions", () => {
  const a = lane("a", minor);
  a.definitions.push({ ...a.definitions[0], id: "unused" }, {
    id: "g", kind: "group", revision: 0, name: "Group",
    children: [{ id: "a", definitionId: "p" }, { id: "b", definitionId: "p" }]
  });
  a.clips[0].children = [{ id: "group", definitionId: "g" }];
  expect(songPatternScale(song(a))).toEqual(minor);
  expect(songPatternScale(song(a, lane("b", dorian)))).toEqual(major);
});

it("uses C major when no melodic patterns are placed", () => {
  const empty = lane("a", minor);
  empty.clips = [];
  expect(songPatternScale(song(empty))).toEqual(major);
  expect(songPatternScale(song())).toEqual(major);
});

function addPattern(track: ClipLane, scale: ReturnType<typeof songPatternScale>) {
  const id = "pattern-" + track.definitions.length;
  track.definitions.push({ ...lane(track.id, scale).definitions[0], id });
  track.clips[0].children.push({ id: "use-" + id, definitionId: id });
  track.clips[0].length = track.clips[0].children.length * 4 * Q;
}

it("gives a sequencer with many distinct patterns only one vote", () => {
  const busy = lane("busy", minor);
  addPattern(busy, minor);
  addPattern(busy, minor);
  const single = lane("single", dorian);
  expect(songPatternScale(song(busy, single))).toEqual(major);
  expect(songPatternScale(song(busy, single, lane("third", dorian)))).toEqual(dorian);
});

it("uses a mixed sequencer's leading combination and skips a tied sequencer", () => {
  const mixed = lane("mixed", minor);
  addPattern(mixed, dorian);
  expect(songPatternScale(song(mixed, lane("other", minor)))).toEqual(minor);
  addPattern(mixed, dorian);
  expect(songPatternScale(song(mixed))).toEqual(dorian);
  expect(songPatternScale(song(mixed, lane("other", minor)))).toEqual(major);
});
