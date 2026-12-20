// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { audioTemplate } from "../../lib/audioTemplates";
import { migrateClipArrangement } from "../../lib/clipArranger/migration";
import { toPatchListItem } from "../../lib/patchCatalog";
import { defaultScoreTrack, SCORE_TICKS_PER_QUARTER as Q } from "../../lib/scoreSequencer";
import { useAppStore } from "../../store/useAppStore";
import { ClipPerformance } from "./ClipPerformance";
import { PatternLyrics } from "./PatternLyrics";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAppStore.setState(useAppStore.getInitialState(), true);
});

function vocalTrack() {
  const track = defaultScoreTrack(1, {
    ...useAppStore.getState().sequencer.timing, meterDenominator: 8, beatRateNumerator: 2
  });
  track.padLoopEnabled = true;
  track.padLoopRepeat = false;
  track.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  const pad = track.pads[0];
  pad.lengthBeats = 8;
  pad.notes = [0, 1, 2, 3, 4, 5].map(i => ({
    id: String(i), startTicks: i * Q, durationTicks: Q, velocity: 100, pitch: 60,
  }));
  pad.vocals = { version: 1, language: "en", words: [
    { id: "going", text: "Going", syllables: [
      { id: "go", text: "Go", noteIds: ["0"] }, { id: "ing", text: "ing", noteIds: ["1"] },
    ] },
    { id: "on", text: "on", syllables: [{ id: "s2", text: "on", noteIds: ["2"] }] },
    { id: "a", text: "a", syllables: [{ id: "s3", text: "a", noteIds: ["2"], startPosition: 6250 }] },
    { id: "walk", text: "walk", syllables: [{ id: "s4", text: "walk", noteIds: ["3", "4"] }] },
    { id: "lost", text: "lost", syllables: [{ id: "s5", text: "lost", noteIds: [], needsAttack: true }] },
    { id: "hidden", text: "hidden", syllables: [{ id: "s6", text: "hidden", noteIds: ["5"] }] },
  ] };
  return track;
}

it("positions whole words at their first attacks, including starts within a note, across zoom and trims", () => {
  const pad = vocalTrack().pads[0];
  const preview = (width: number, start = 0, end = width) =>
    <PatternLyrics pad={pad} duration={4 * Q} width={width} start={start} end={end} />;
  const { rerender } = render(preview(400));
  const labels = () => screen.getAllByTitle(/.+/).map(el => [el.title, el.style.left]);
  expect(labels()).toEqual([["Going", "0px"], ["on", "200px"], ["a", "262.5px"], ["walk", "300px"]]);
  rerender(preview(800, 300, 630));
  expect(labels()).toEqual([["on", "400px"], ["a", "525px"], ["walk", "600px"]]);
  rerender(preview(40));
  expect(screen.getByTitle("Going on")).toBeTruthy();
  expect(screen.getAllByText("...")).toHaveLength(2);
  rerender(preview(800));
  expect(screen.getByText("Going")).toBeTruthy();
  expect(screen.queryByText("...")).toBeNull();
});

it("follows Singer routing in compact and expanded occurrences with local meter and speed", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const sequencer = structuredClone(useAppStore.getState().sequencer);
  sequencer.tracks = [];
  sequencer.scoreTracks = [vocalTrack()];
  sequencer.clipArrangement = migrateClipArrangement(sequencer).model!;
  const lane = sequencer.clipArrangement.lanes[0];
  lane.instrumentId = "lead";
  const clip = lane.clips[0];
  clip.children.push({ ...clip.children[0], id: "repeat" });
  clip.length *= 2;
  sequencer.clipArrangement.end = clip.length;
  const patch = { ...toPatchListItem(audioTemplate("empty")), id: "voice", has_singer: true, is_template: false, always_on: false };
  useAppStore.setState({ sequencer, patches: [patch], sequencerInstruments: [
    { id: "lead", patchId: patch.id, midiChannel: 1, level: 1, effectRoutes: [], effectSourceIds: [] },
  ] });
  render(<ClipPerformance language="english" renderEditor={() => null} />);
  expect(screen.getAllByTitle("Going")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: /▸ Score/ }));
  expect(screen.getAllByTitle("Going")).toHaveLength(2);
  // 8 eighth notes at double speed span two master quarters at 40 pixels each.
  expect(screen.getAllByTitle(/^on\b/)[0].style.left).toBe("40px");
  act(() => useAppStore.setState({ patches: [{ ...patch, has_singer: false }] }));
  expect(screen.queryByTitle("Going")).toBeNull();
  expect(screen.getAllByRole("img", { name: "#1" })).toHaveLength(2);
});
