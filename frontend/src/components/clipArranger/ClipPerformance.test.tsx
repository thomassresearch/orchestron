import { saveArrangementEdits, arrangementHistoryStep } from "../../store/arrangementEdits";
import { workingArrangement } from "../../lib/clipArranger/editSession";
import { chooseStructureScope } from './scope.testHelpers';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { migrateClipArrangement } from "../../lib/clipArranger/migration";
import { ClipPerformance } from "./ClipPerformance";
import { openClipEditor } from "../../store/clipActions";
import { PerformanceAuditionContext } from "../sequencer/PerformanceAudition";
import { ClipTransport } from "./ClipTransport";
import { buildSequencerConfigSnapshot, parseSequencerConfigSnapshot } from "../../store/appStoreModel";
import { buildSequencerPlaybackRange } from "../../appOrchestration";
import { useStructureDraft } from "../../lib/clipArranger/structureStore";
import { QUARTER_TICKS, resolveContent } from "../../lib/clipArranger/model";
import { definitionAt } from "../../lib/clipArranger/operations";

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useStructureDraft.setState({draft:null});
  const s = structuredClone(useAppStore.getState().sequencer), track = s.tracks[0];
  track.padLoopEnabled = true;
  track.padLoopPattern = { groups: [{ id: "G", sequence: [{ type: "pad", padIndex: 0 }, { type: "pad", padIndex: 0 }] }], superGroups: [{ id: "S", sequence: [{ type: "group", groupId: "G" }] }], rootSequence: [{ type: "super", superGroupId: "S" }] };
  s.clipArrangement = migrateClipArrangement(s).model!;
  useAppStore.setState({ sequencer: s });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

it("renames a track from its pencil while keeping expansion on the title button", () => {
  const { container } = render(<ClipPerformance language="english" renderEditor={() => null} />);
  const header = within(container.querySelector<HTMLElement>("[data-clip-lane] > div")!);
  fireEvent.click(header.getByRole("button", { name: /^Rename track:/ }));
  const input = header.getByRole("textbox", { name: "Device name" });
  fireEvent.change(input, { target: { value: "Bassline" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(header.getByRole("button", { name: "Move to… · Bassline" })).toBeTruthy();
  const title = header.getByRole("button", { name: "▸ Bassline", expanded: false });
  expect(useAppStore.getState().sequencer.tracks[0].name).toBe("Bassline");
  fireEvent.click(title);
  expect(title.getAttribute("aria-expanded")).toBe("true");
});

it.each(["Enter", "blur"])("retains a Position draft across playback ticks and commits once on %s", action => {
  const seek = vi.fn();
  render(<ClipPerformance language="english" renderEditor={() => null} onSeek={seek} />);
  const input = screen.getByRole("spinbutton", { name: "Position" }) as HTMLInputElement;
  act(() => input.focus());
  fireEvent.change(input, { target: { value: "32" } });
  for (let beat = 1; beat <= 3; beat++) {
    act(() => useAppStore.setState(state => ({ sequencerRuntime: { ...state.sequencerRuntime,
      isPlaying: true, arrangerActive: true, arrangerTransportSubunit: beat * 20160 } })));
    expect(screen.getByRole("spinbutton", { name: "Position" })).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("32");
  }
  if (action === "Enter") fireEvent.keyDown(input, { key: "Enter" });
  else act(() => input.blur());
  expect(seek).toHaveBeenCalledExactlyOnceWith(32 * 8);
  fireEvent.blur(input);
  expect(seek).toHaveBeenCalledTimes(1);
});

it.each(["Escape", "", "-1"])("cancels invalid or dismissed Position edits (%s)", value => {
  const seek = vi.fn();
  render(<ClipPerformance language="english" renderEditor={() => null} onSeek={seek} />);
  const input = screen.getByRole("spinbutton", { name: "Position" }) as HTMLInputElement;
  act(() => input.focus());
  fireEvent.change(input, { target: { value: value === "Escape" ? "32" : value } });
  act(() => useAppStore.setState(state => ({ sequencerRuntime: { ...state.sequencerRuntime, arrangerTransportSubunit: 20160 } })));
  if (value === "Escape") fireEvent.keyDown(input, { key: "Escape" });
  else act(() => input.blur());
  expect(seek).not.toHaveBeenCalled();
  expect(input.value).toBe("1");
});

it("discards a Position draft when replacing the performance workspace", () => {
  const seek = vi.fn();
  render(<ClipPerformance language="english" renderEditor={() => null} onSeek={seek} />);
  const input = screen.getByRole("spinbutton", { name: "Position" }) as HTMLInputElement;
  act(() => input.focus());
  fireEvent.change(input, { target: { value: "32" } });
  act(() => useAppStore.setState(state => ({ performanceWorkspaceGeneration: state.performanceWorkspaceGeneration + 1 })));
  expect((screen.getByRole("spinbutton", { name: "Position" }) as HTMLInputElement).value).toBe("0");
  expect(seek).not.toHaveBeenCalled();
});

it("uses the looping song cursor instead of the advancing shared clock and toggles a visible clip loop", () => {
  const lane = useAppStore.getState().sequencer.clipArrangement!.lanes[0], clip = lane.clips[0];
  openClipEditor({ laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 }, "all");
  useAppStore.setState(s => ({ sequencerRuntime: { ...s.sequencerRuntime, arrangerTransportSubunit: 20160 } }));
  render(<ClipPerformance language="english" position={20160 * 80} renderEditor={() => null}
    onLoopChange={range => useAppStore.getState().setSequencerArrangerLoopSelection(range)} onSeek={() => {}} />);
  expect((screen.getByRole("spinbutton", { name: "Position" }) as HTMLInputElement).value).toBe("1");
  const loop = screen.getByRole("button", { name: "Loop" });
  expect((loop as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(loop);
  expect(loop.getAttribute("aria-pressed")).toBe("true");
  expect(loop.className).toContain("!bg-amber-300");
  expect(useAppStore.getState().sequencer.arrangerLoopSelection).toEqual({ startStep: clip.start / 2520, endStep: (clip.start + clip.length) / 2520 });
  fireEvent.click(loop);
  expect(loop.getAttribute("aria-pressed")).toBe("false");
  expect(loop.className).not.toContain("!bg-amber-300");
});

it("dispatches tape transport actions and shows song playback independently from audition", () => {
  const onPlay = vi.fn(), onPause = vi.fn(), onStop = vi.fn(), onRewind = vi.fn(), onForward = vi.fn();
  render(<ClipTransport language="english" copy={{ transportPlay: "Play", transportStop: "Stop", transportRewind: "Rewind", transportFastForward: "Forward" }}
    {...{ onPlay, onPause, onStop, onRewind, onForward }} />);
  for (const [name, action] of [["Play", onPlay], ["Pause", onPause], ["Stop", onStop], ["Rewind", onRewind], ["Forward", onForward]] as const) {
    fireEvent.click(screen.getByRole("button", { name })); expect(action).toHaveBeenCalledOnce();
  }
  act(() => useAppStore.setState(s => ({ sequencerRuntime: { ...s.sequencerRuntime, isPlaying: true, arrangerActive: false } })));
  expect(screen.getByRole("button", { name: "Play" }).getAttribute("aria-pressed")).toBe("false");
  act(() => useAppStore.setState(s => ({ sequencerRuntime: { ...s.sequencerRuntime, arrangerActive: true } })));
  expect(screen.getByRole("button", { name: "Play" }).getAttribute("aria-pressed")).toBe("true");
});

it("selects a loop target when loading with looping off, without expanding or editing", () => {
  render(<ClipPerformance language="english" renderEditor={() => null}
    onLoopChange={value => useAppStore.getState().setSequencerArrangerLoopSelection(value)} />);
  const loop = screen.getByRole("button", { name: "Loop" }) as HTMLButtonElement;
  expect(loop.disabled).toBe(false);
  expect(screen.queryByRole("region", { name: "Editing" })).toBeNull();
  expect(document.querySelector('[data-expanded="true"]')).toBeNull();
  fireEvent.click(loop);
  expect(loop.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(loop);
  expect(loop.getAttribute("aria-pressed")).toBe("false");
  expect(loop.disabled).toBe(false);
});

it("keeps empty-space deselection through transport changes and loops the whole song, including trailing silence", () => {
  const model = useAppStore.getState().sequencer.clipArrangement!;
  model.end += 20160 * 4;
  const lane = model.lanes[0], clip = lane.clips[0];
  clip.start = 20160;
  render(<ClipPerformance language="english" renderEditor={() => null} onSeek={() => {}}
    onLoopChange={value => useAppStore.getState().setSequencerArrangerLoopSelection(value)} />);
  const loop = screen.getByRole("button", { name: "Loop" });
  expect(loop.title).toBe("Loop selected clip");
  fireEvent.click(document.querySelector("[data-clip-timeline]")!);
  expect(screen.queryByRole("button", { name: "Remove clip" })).toBeNull();
  expect(loop.title).toBe("Loop whole song");
  for (const [playing, position] of [[true, 20160], [false, 20160], [false, 0]] as const) {
    act(() => useAppStore.setState(s => ({ sequencerRuntime: { ...s.sequencerRuntime,
      isPlaying: playing, arrangerActive: playing, arrangerTransportSubunit: position } })));
    expect(loop.title).toBe("Loop whole song");
  }
  fireEvent.click(loop);
  expect(useAppStore.getState().sequencer.arrangerLoopSelection).toEqual({ startStep: 0, endStep: model.end / 2520 });
  expect(loop.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(loop);
  expect(useAppStore.getState().sequencer.arrangerLoopSelection).toBeNull();
  // Clicking the clip body, not just its header, restores a clip loop target.
  fireEvent.click(document.querySelector(`[data-arranger-clip="${clip.id}"]`)!);
  expect(loop.title).toBe("Loop selected clip");
  fireEvent.click(loop);
  expect(useAppStore.getState().sequencer.arrangerLoopSelection).toEqual({
    startStep: clip.start / 2520, endStep: (clip.start + clip.length) / 2520
  });
});

it("loops the full header selection including gaps and the last part of a joined clip", () => {
  const model = useAppStore.getState().sequencer.clipArrangement!;
  const lane = model.lanes[0], original = lane.clips[0];
  lane.cycleTicks = null;
  lane.clips = [1, 4, 7, 8].map((beat, index) => ({
    ...original, id: `part-${index}`, start: beat * QUARTER_TICKS, length: QUARTER_TICKS,
    windowGroupId: index >= 2 ? "joined" : undefined
  }));
  model.end = 12 * QUARTER_TICKS;
  render(<ClipPerformance language="english" renderEditor={() => null}
    onLoopChange={value => useAppStore.getState().setSequencerArrangerLoopSelection(value)} />);
  const headers = document.querySelectorAll("[data-clip-header]");
  const loop = screen.getByRole("button", { name: "Loop" });
  for (const [anchor, tip] of [[0, 2], [2, 0]]) {
    fireEvent.click(headers[anchor]);
    fireEvent.click(headers[tip], { shiftKey: true });
    expect(loop.title).toBe("Loop selected clips");
    fireEvent.click(loop);
    expect(useAppStore.getState().sequencer.arrangerLoopSelection).toEqual({ startStep: 8, endStep: 72 });
    fireEvent.click(loop);
    expect(useAppStore.getState().sequencer.arrangerLoopSelection).toBeNull();
  }
});

it("loops only the visible part of nested pattern occurrences and their reverse Shift range", () => {
  const model = useAppStore.getState().sequencer.clipArrangement!, lane = model.lanes[0], clip = lane.clips[0];
  const q = QUARTER_TICKS;
  clip.start = q; clip.offset = q / 3; clip.length = 6 * q; model.end = clip.start + clip.length;
  lane.cycleTicks = null;
  render(<ClipPerformance language="english" renderEditor={() => null}
    onLoopChange={value => useAppStore.getState().setSequencerArrangerLoopSelection(value)} />);
  fireEvent.click(screen.getByRole("button", { expanded: false, name: /▸/ }));
  const patterns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-structure-key][title^="pattern:"]'));
  const loop = screen.getByRole("button", { name: "Loop" });
  fireEvent.click(patterns[1]);
  expect(loop.title).toBe("Loop selected patterns");
  fireEvent.click(loop);
  expect(useAppStore.getState().sequencer.arrangerLoopSelection).toEqual({ startStep: (5*q-clip.offset)/2520, endStep: 56 });
  fireEvent.click(loop);
  fireEvent.click(patterns[0], { shiftKey: true });
  fireEvent.click(loop);
  expect(useAppStore.getState().sequencer.arrangerLoopSelection).toEqual({ startStep: 8, endStep: 56 });
});

it("deselects nested content on ruler clicks without discarding its open editor", () => {
  const lane = useAppStore.getState().sequencer.clipArrangement!.lanes[0], clip = lane.clips[0];
  openClipEditor({ laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 }, "all");
  const seek = vi.fn();
  render(<ClipPerformance language="english" renderEditor={() => null} onSeek={seek}
    onLoopChange={value => useAppStore.getState().setSequencerArrangerLoopSelection(value)} />);
  fireEvent.click(screen.getAllByRole("button", { name: "▤ S" })[0]);
  fireEvent.click(document.querySelector("[data-arranger-ruler]")!);
  expect(seek).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "Remove clip" })).toBeNull();
  expect(screen.getByRole("region", { name: "Editing" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Loop" }).title).toBe("Loop whole song");
  expect(document.querySelector('[data-structure-node][style*="outline: 2px"]')).toBeNull();
});

it("exposes retained trailing silence and fits the finite song end explicitly with undo and reload", () => {
  useAppStore.setState(s => ({ sequencer: { ...s.sequencer,
    clipArrangement: { ...s.sequencer.clipArrangement!, end: 20160 * 19.25,
      lanes: s.sequencer.clipArrangement!.lanes.map(l => ({ ...l, cycleTicks: null,
        clips: l.clips.map(cl => ({ ...cl, start: 0, length: 20160 * 16 })) })) } } }));
  render(<ClipPerformance language="english" renderEditor={() => null} />);
  expect((screen.getByRole("spinbutton", { name: "Song end" }) as HTMLInputElement).value).toBe("19.25");
  fireEvent.click(screen.getByRole("button", { name: "Fit song to clips" }));
  act(() => saveArrangementEdits());
  const state = useAppStore.getState().sequencer;
  expect(state.clipArrangement!.end).toBe(20160 * 16);
  expect(buildSequencerPlaybackRange(state, "runtime", true).playback_end_step).toBe(128);
  const restored = parseSequencerConfigSnapshot(buildSequencerConfigSnapshot(state, []), [], null).sequencer;
  expect(restored.clipArrangement!.end).toBe(20160 * 16);
  act(() => arrangementHistoryStep(false));
  expect(useAppStore.getState().sequencer.clipArrangement!.end).toBe(20160 * 19.25);
  fireEvent.blur(screen.getByRole("spinbutton", { name: "Song end" }), { target: { value: "15" } });
  expect(useAppStore.getState().sequencer.clipArrangement!.end).toBe(20160 * 19.25);
  expect(screen.getByRole("alert").textContent).toContain("boundary");
});

// jsdom has no geometry. Combine the canvas offset during follow with the native scroll position.
function timelineLeft(viewport: HTMLElement) {
  const canvas = viewport.querySelector<HTMLElement>("[data-arranger-canvas]")!;
  return viewport.scrollLeft - parseFloat(canvas.style.marginLeft || "0");
}

it.each([320, 1000])("follows song playback between the center and the authored end at width %i", initialWidth => {
  let viewportWidth = initialWidth;
  let resize = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(measure: () => void) { resize = measure; }
    observe() {}
    disconnect() {}
  });
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => viewportWidth);
  const visible = () => viewportWidth - Math.min(192, Math.floor(viewportWidth * 0.45));
  const tick = (beat: number, arrangerActive = true) => act(() => useAppStore.setState(s => ({
    sequencerRuntime: { ...s.sequencerRuntime, isPlaying: true, arrangerActive, arrangerTransportSubunit: beat * QUARTER_TICKS }
  })));
  try {
    useAppStore.setState(s => ({ sequencer: { ...s.sequencer,
      clipArrangement: { ...s.sequencer.clipArrangement!, end: 80 * QUARTER_TICKS } } }));
    const { container } = render(<ClipPerformance language="english" renderEditor={() => null} />);
    const viewport = container.querySelector<HTMLElement>("[data-arranger-viewport]")!;
    const follow = screen.getByRole("checkbox", { name: "Follow playhead" }) as HTMLInputElement;
    const zoom = screen.getByRole("slider", { name: "Zoom" });
    viewport.scrollTop = 32;
    expect(follow.checked).toBe(false);
    tick(30);
    expect(timelineLeft(viewport)).toBe(0);
    fireEvent.click(follow);
    expect(timelineLeft(viewport)).toBe(30 * 40 - visible() / 2);
    tick(1);
    expect(timelineLeft(viewport)).toBe(0);
    tick(40);
    const center = 40 * 40 - visible() / 2;
    expect(timelineLeft(viewport)).toBe(center);
    fireEvent.scroll(viewport, { target: { scrollLeft: 90 } });
    tick(41);
    expect(timelineLeft(viewport)).toBe(center + 40);

    tick(79);
    const end = 80 * 40 + 1 - visible();
    expect(timelineLeft(viewport)).toBe(end);
    tick(80);
    expect(timelineLeft(viewport)).toBe(end);
    tick(40);
    expect(timelineLeft(viewport)).toBe(center);

    fireEvent.change(zoom, { target: { value: "100" } });
    expect(timelineLeft(viewport)).toBeCloseTo(40 * 100 - visible() / 2);
    viewportWidth += 100;
    act(() => resize());
    expect(timelineLeft(viewport)).toBeCloseTo(40 * 100 - visible() / 2);
    // Follow yields to the pointer throughout the gesture, then resumes on a playback tick.
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    try {
      const offset = visible() / 4;
      const beat = (timelineLeft(viewport) + offset) / 100;
      const ruler = container.querySelector<HTMLElement>("[data-arranger-ruler]")!;
      fireEvent.wheel(ruler, { deltaY: 20, clientX: viewportWidth - visible() + offset });
      const beatWidth = parseFloat(container.querySelector<HTMLElement>('[title="Song end"]')!.style.left) / 80;
      expect(beatWidth).toBeLessThan(100);
      tick(41);
      expect(timelineLeft(viewport)).toBeCloseTo(beat * beatWidth - offset);
      now.mockReturnValue(2000);
      tick(42);
      expect(timelineLeft(viewport)).toBeCloseTo(42 * beatWidth - visible() / 2);
    } finally {
      now.mockRestore();
    }
    const parked = timelineLeft(viewport);
    fireEvent.click(follow);
    expect(viewport.scrollLeft).toBeCloseTo(parked);
    tick(25);
    expect(timelineLeft(viewport)).toBe(parked);
    tick(25, false);
    fireEvent.click(follow);
    tick(2, false);
    expect(timelineLeft(viewport)).toBe(parked);
    tick(40);
    fireEvent.change(zoom, { target: { value: "0" } });
    tick(80);
    expect(timelineLeft(viewport)).toBe(0);
    expect(viewport.scrollTop).toBe(32);
  } finally {
    width.mockRestore();
  }
});

it.each(["MacIntel", "Win32", "Linux x86_64"])("leaves vertical and diagonal scrolling native while following on %s", platform => {
  const os = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  const tick = (beat: number, arrangerActive = true) => act(() => useAppStore.setState(s => ({
    sequencerRuntime: { ...s.sequencerRuntime, isPlaying: true, arrangerActive, arrangerTransportSubunit: beat * QUARTER_TICKS }
  })));
  try {
    useAppStore.setState(s => ({ sequencer: { ...s.sequencer,
      clipArrangement: { ...s.sequencer.clipArrangement!, end: 80 * QUARTER_TICKS } } }));
    const { container } = render(<ClipPerformance language="english" renderEditor={() => null} />);
    const viewport = container.querySelector<HTMLElement>("[data-arranger-viewport]")!;
    const header = viewport.querySelector<HTMLElement>("[data-clip-lane] > div")!;
    const timeline = viewport.querySelector<HTMLElement>("[data-clip-timeline]")!;
    const follow = screen.getByRole("checkbox", { name: "Follow playhead" });
    const zoom = screen.getByRole("slider", { name: "Zoom" }) as HTMLInputElement;
    const initialZoom = zoom.value;
    const writeLeft = vi.spyOn(viewport, "scrollLeft", "set");
    const writeTop = vi.spyOn(viewport, "scrollTop", "set");
    fireEvent.click(follow);
    tick(30);
    const left = timelineLeft(viewport);
    expect(viewport.style.overflowX).toBe("hidden");
    expect(fireEvent.wheel(header, { deltaY: 64 })).toBe(true);
    // jsdom has no native scrolling. Deliver the browser's scroll events between ticks.
    fireEvent.scroll(viewport, { target: { scrollTop: 64 } });
    tick(31);
    expect(viewport.scrollTop).toBe(64);
    expect(timelineLeft(viewport)).toBe(left + 40);
    expect(fireEvent.wheel(timeline, { deltaX: -7, deltaY: -32 })).toBe(true);
    fireEvent.scroll(viewport, { target: { scrollTop: 32 } });
    tick(32);
    expect(viewport.scrollTop).toBe(32);
    expect(timelineLeft(viewport)).toBe(left + 80);
    expect(zoom.value).toBe(initialZoom);
    expect(writeLeft).not.toHaveBeenCalled();
    expect(writeTop.mock.calls).toEqual([[64], [32]]);
    timeline.setPointerCapture = vi.fn();
    fireEvent.pointerDown(timeline, { button: 0 });
    expect(viewport.scrollLeft).toBeCloseTo(left + 80);
    fireEvent.pointerUp(timeline, { button: 0 });
    expect(fireEvent.wheel(timeline, { ctrlKey: true, deltaY: -20 })).toBe(false);
    expect(Number(zoom.value)).toBeGreaterThan(Number(initialZoom));

    tick(32, false);
    expect(viewport.style.overflowX).toBe("");
    expect(fireEvent.wheel(timeline, { deltaY: 20 })).toBe(true);
    tick(33);
    expect(viewport.style.overflowX).toBe("hidden");
    fireEvent.click(follow);
    expect(viewport.style.overflowX).toBe("");
    expect(fireEvent.wheel(header, { deltaY: 20 })).toBe(true);
  } finally {
    os.mockRestore();
    width.mockRestore();
  }
});

it.each([320, 1000])("zooms around the visible timeline center at a viewport width of %i", viewportWidth => {
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(viewportWidth);
  try {
    const songBeats = 16000;
    useAppStore.setState(state => ({ sequencer: { ...state.sequencer,
      clipArrangement: { ...state.sequencer.clipArrangement!, end: songBeats * QUARTER_TICKS } } }));
    const { container } = render(<ClipPerformance language="english" renderEditor={() => null} />);
    const viewport = container.querySelector<HTMLElement>("[data-arranger-viewport]")!;
    const laneHeader = container.querySelector<HTMLElement>("[data-clip-lane] > div")!;
    const songEnd = container.querySelector<HTMLElement>('[title="Song end"]')!;
    const slider = screen.getByRole("slider", { name: "Zoom" });
    const visibleHalf = (viewportWidth - parseFloat(laneHeader.style.width)) / 2;
    const scale = () => parseFloat(songEnd.style.left) / songBeats;
    const centerBeat = () => (viewport.scrollLeft + visibleHalf) / scale();
    // Match browsers that round assigned scroll offsets to whole CSS pixels.
    let scrollLeft = 0;
    Object.defineProperty(viewport, "scrollLeft", {
      get: () => scrollLeft, set: (left: number) => { scrollLeft = Math.round(left); }
    });

    for (const left of [0, 1460]) {
      viewport.scrollLeft = left;
      const beat = centerBeat();
      for (const value of ["100", "95"]) {
        fireEvent.change(slider, { target: { value } });
        expect(Math.abs(centerBeat() - beat) * scale()).toBeLessThanOrEqual(0.501);
      }
    }
    fireEvent.change(slider, { target: { value: "0" } });
    expect(viewport.scrollLeft).toBe(0);
    const overviewCenter = centerBeat();
    for (const value of ["1", "5", "30", "60", "100"]) {
      fireEvent.change(slider, { target: { value } });
      expect(Math.abs(centerBeat() - overviewCenter) * scale()).toBeLessThanOrEqual(0.501);
    }
  } finally {
    width.mockRestore();
  }
});

it.each(["MacIntel", "Win32", "Linux x86_64"])("anchors timeline input to the pointer on %s", platform => {
  const os = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  try {
    const songBeats = 256;
    useAppStore.setState(state => ({ sequencer: { ...state.sequencer,
      clipArrangement: { ...state.sequencer.clipArrangement!, end: songBeats * QUARTER_TICKS } } }));
    const { container } = render(<ClipPerformance language="english" renderEditor={() => null} />);
    const viewport = container.querySelector<HTMLElement>("[data-arranger-viewport]")!;
    const ruler = container.querySelector<HTMLElement>("[data-arranger-ruler]")!;
    const clip = container.querySelector<HTMLElement>("[data-arranger-clip]")!;
    const header = container.querySelector<HTMLElement>("[data-clip-lane] > div")!;
    const songEnd = container.querySelector<HTMLElement>('[title="Song end"]')!;
    const slider = screen.getByRole("slider", { name: "Zoom" }) as HTMLInputElement;
    const scale = () => parseFloat(songEnd.style.left) / songBeats;
    const beatAt = (offset: number) => (viewport.scrollLeft + offset) / scale();
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 80, width: 1000 }));
    const wheel = (target: HTMLElement, offset: number, init: WheelEventInit = {}) =>
      fireEvent.wheel(target, { clientX: 80 + parseFloat(header.style.width) + offset,
        ctrlKey: true, deltaY: -3, deltaMode: WheelEvent.DOM_DELTA_LINE, ...init });

    viewport.scrollLeft = 1200;
    const originalScale = scale(), originalSlider = slider.value;
    const leftBeat = beatAt(90);
    expect(wheel(clip, 90)).toBe(false);
    expect(scale()).toBeGreaterThan(originalScale);
    expect(Number(slider.value)).toBeGreaterThan(Number(originalSlider));
    expect(beatAt(90)).toBeCloseTo(leftBeat);
    const rightBeat = beatAt(620);
    expect(wheel(ruler, 620, { deltaY: 3 })).toBe(false);
    expect(scale()).toBeCloseTo(originalScale);
    expect(beatAt(620)).toBeCloseTo(rightBeat);

    const firstVisibleBeat = beatAt(0);
    expect(wheel(header, -90)).toBe(false);
    expect(scale()).toBeGreaterThan(originalScale);
    expect(beatAt(0)).toBeCloseTo(firstVisibleBeat);
    expect(wheel(viewport, -10, { deltaY: 3 })).toBe(false);
    expect(beatAt(0)).toBeCloseTo(firstVisibleBeat);
    expect(wheel(ruler, 90, { deltaX: 40, deltaY: 1, ctrlKey: false })).toBe(true);
    expect(wheel(ruler, 90, { shiftKey: true })).toBe(true);
    expect(wheel(clip, 90, { ctrlKey: false })).toBe(true);
    expect(wheel(header, -90, { ctrlKey: false })).toBe(true);
    const label = ruler.querySelector("span") ?? ruler;
    const beat = beatAt(320);
    expect(wheel(label, 320, { ctrlKey: false })).toBe(false);
    expect(scale()).toBeGreaterThan(originalScale);
    expect(beatAt(320)).toBeCloseTo(beat);
    expect(wheel(ruler, 320, { ctrlKey: false, deltaY: 3 })).toBe(false);
    expect(scale()).toBeCloseTo(originalScale);

    const center = (1000 - parseFloat(header.style.width)) / 2;
    const centerBeat = beatAt(center);
    fireEvent.change(slider, { target: { value: "100" } });
    expect(beatAt(center)).toBeCloseTo(centerBeat);
    expect(wheel(ruler, 620)).toBe(false);
    expect(scale()).toBe(100);
    wheel(ruler, 620, { deltaY: 10000 });
    expect(slider.value).toBe("0");
    expect(viewport.scrollLeft).toBe(0);
    const overviewBeat = beatAt(620);
    wheel(ruler, 620);
    expect(beatAt(620)).toBeCloseTo(overviewBeat);
  } finally {
    os.mockRestore();
    width.mockRestore();
  }
});

it("keeps the whole song in view at minimum zoom as the timeline or song length changes", () => {
  let viewportWidth = 1000;
  let resize = () => {};
  vi.stubGlobal("ResizeObserver", class {
    constructor(measure: () => void) { resize = measure; }
    observe() {}
    disconnect() {}
  });
  const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => viewportWidth);
  try {
    useAppStore.setState(state => ({ sequencer: { ...state.sequencer,
      clipArrangement: { ...state.sequencer.clipArrangement!, end: 256 * QUARTER_TICKS } } }));
    const { container } = render(<ClipPerformance language="english" renderEditor={() => null} />);
    const canvas = container.querySelector<HTMLElement>("[data-arranger-canvas]")!;
    const songEnd = container.querySelector<HTMLElement>('[title="Song end"]')!;
    const timelineWidth = () => viewportWidth - Math.min(192, Math.floor(viewportWidth * .45));
    expect(parseFloat(songEnd.style.left)).toBeGreaterThan(timelineWidth());

    fireEvent.change(screen.getByRole("slider", { name: "Zoom" }), { target: { value: "0" } });
    expect(parseFloat(canvas.style.width)).toBe(viewportWidth);
    expect(parseFloat(songEnd.style.left)).toBeLessThan(timelineWidth());

    viewportWidth = 320;
    act(() => resize());
    fireEvent.blur(screen.getByRole("spinbutton", { name: "Song end" }), { target: { value: "16000" } });
    expect(parseFloat(canvas.style.width)).toBe(viewportWidth);
    expect(parseFloat(songEnd.style.left)).toBeCloseTo(timelineWidth() - 2, 1);
    expect(workingArrangement(useAppStore.getState().sequencer)!.end).toBe(16000 * QUARTER_TICKS);
  } finally {
    width.mockRestore();
  }
});

it("can re-enable a loaded clip loop after off, play, stop and rewind without opening an editor", () => {
  const lane = useAppStore.getState().sequencer.clipArrangement!.lanes[0], clip = lane.clips[0];
  const range = { startStep: clip.start / 2520, endStep: (clip.start + clip.length) / 2520 };
  useAppStore.getState().setSequencerArrangerLoopSelection(range);
  render(<ClipPerformance language="english" renderEditor={() => null}
    onLoopChange={value => useAppStore.getState().setSequencerArrangerLoopSelection(value)} />);
  const loop = screen.getByRole("button", { name: "Loop" }) as HTMLButtonElement;
  expect(loop.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(loop);
  expect(loop.disabled).toBe(false);
  expect(loop.getAttribute("aria-pressed")).toBe("false");
  for (const [playing, position] of [[true, 20160], [false, 20160], [false, 0]] as const) {
    act(() => useAppStore.setState(s => ({ sequencerRuntime: { ...s.sequencerRuntime,
      isPlaying: playing, arrangerActive: playing, arrangerTransportSubunit: position } })));
  }
  fireEvent.click(loop);
  expect(useAppStore.getState().sequencer.arrangerLoopSelection).toEqual(range);
  fireEvent.click(loop);
  fireEvent.click(loop);
  expect(loop.getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("region", { name: "Editing" })).toBeNull();
});

it("does not restart an audition on transport ticks and coalesces musical draft changes", async () => {
  vi.useFakeTimers();
  try {
    const lane = useAppStore.getState().sequencer.clipArrangement!.lanes[0], clip = lane.clips[0];
    const supergroup = lane.definitions.find(d => d.kind === "supergroup")!;
    const group = lane.definitions.find(d => d.kind === "group")!;
    if (supergroup.kind === "pattern" || group.kind === "pattern") throw Error("Expected containers");
    openClipEditor({ laneId: lane.id, clipId: clip.id, path: [clip.children[0].id, supergroup.children[0].id, group.children[0].id], pass: 0 }, "all");
    const audition = vi.fn().mockResolvedValue(undefined);
    render(<PerformanceAuditionContext.Provider value={audition}><ClipPerformance language="english" renderEditor={() => null} /></PerformanceAuditionContext.Provider>);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Play edit" })));
    for (let tick = 0; tick < 12; tick++) {
      act(() => useAppStore.setState(s => ({ sequencerRuntime: { ...s.sequencerRuntime, playhead: tick }, performanceAuditions: {} })));
      await act(() => vi.advanceTimersByTimeAsync(100));
    }
    expect(audition).toHaveBeenCalledTimes(1);
    act(() => {
      useAppStore.getState().setSequencerTrackStepNote(lane.id, 0, 65);
      useAppStore.getState().setSequencerTrackStepNote(lane.id, 0, 72);
    });
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(audition).toHaveBeenCalledTimes(2);
    expect(audition.mock.calls[1][1].gestureId).toBe(audition.mock.calls[0][1].gestureId);
    expect(audition.mock.calls[1][1].clipDraft.definition.payload.steps[0].note).toBe(72);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Stop edit" })));
    expect(audition.mock.calls[2][1].action).toBe("workspace_end");
  } finally { vi.useRealTimers(); }
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("expands the nested boxes, opens a container, establishes local scope upfront and saves without a scope dialog", async () => {
  const model=useAppStore.getState().sequencer.clipArrangement!,lane=model.lanes[0];lane.cycleTicks=null;
  lane.clips.push({...structuredClone(lane.clips[0]),id:'linked-container',start:lane.clips[0].length*2});model.end=lane.clips[0].length*3;
  const track = useAppStore.getState().sequencer.tracks[0];
  render(<ClipPerformance language="english" renderEditor={() => null} />);
  const toggle = screen.getByRole("button", { name: `▸ ${track.name}` });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  fireEvent.keyDown(screen.getAllByRole("button", { name: "▤ S" })[0], { key: "Enter" });
  expect(screen.getByRole("region", { name: "Editing" })).toBeTruthy();
  chooseStructureScope('local');
  fireEvent.click(within(screen.getByRole("region", { name: "Editing" })).getByRole("button", { name: "Rest +1" }));
  expect(within(screen.getByRole("region", {name:"Editing"})).getByText("Unapplied edits")).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
  expect(screen.queryByRole('dialog',{name:'Save changes'})).toBeNull();
  expect(useAppStore.getState().clipEditingKey).toBeTruthy();
  expect(useAppStore.getState().sequencer.clipHistory?.cursor).toBe(1);
});

it('adds a four-beat clip, adopts a linked pattern, opens its editor and saves after a snapshot refresh',()=>{
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 const old=useAppStore.getState().sequencer.clipArrangement!.lanes[0];
 fireEvent.click(screen.getAllByRole('button',{name:/Add clip:/})[0]);
 const lane=workingArrangement(useAppStore.getState().sequencer)!.lanes[0],clip=lane.clips[lane.clips.length-1];
 expect(clip).toMatchObject({start:Math.max(...old.clips.map(c=>c.start+c.length)),length:4*20160,mode:'once'});
 expect(clip.children[0]).toMatchObject({restTicks:4*20160});
 expect(screen.queryByRole('dialog',{name:'Add clip'})).toBeNull();
 const box=document.querySelector(`[data-arranger-clip="${clip.id}"]`)!;
 fireEvent.click(within(box as HTMLElement).getByRole('button',{name:'Add content'}));
 const picker = within(screen.getByRole('dialog',{name:'Add content'}));
 fireEvent.click(picker.getAllByRole('button',{name:'Adopt linked'})[0]);
 // An equivalent replacement of the authored snapshot must retain the unsaved clip.
 act(() => useAppStore.setState(state => ({
   sequencer: {...state.sequencer, clipArrangement: structuredClone(state.sequencer.clipArrangement)}
 })));
 const pattern = lane.definitions[0];
 const save = screen.getByRole('button', {name:'Apply'}) as HTMLButtonElement;
 expect(save.disabled).toBe(false);
 const item = within(box as HTMLElement).getByText(pattern.name);
 fireEvent.doubleClick(item);
 expect(useAppStore.getState().clipEditingKey).toBeTruthy();
 expect(screen.queryAllByRole('alert')).toHaveLength(0);
 fireEvent.click(save);
 const committed = useAppStore.getState().sequencer.clipArrangement!.lanes[0];
 expect(committed.clips.find(c => c.id === clip.id)?.children).toEqual([{id:expect.any(String), definitionId:pattern.id}]);
 expect(committed.definitions).toEqual(old.definitions);
 expect(useAppStore.getState().sequencer.clipHistory?.entries).toHaveLength(1);
});

it("creates a transposed group variation inside a supergroup variation in a new end clip", () => {
  const initial = useAppStore.getState().sequencer.clipArrangement!;
  const source = initial.lanes[0];
  source.cycleTicks = null;
  initial.version = 6;
  source.transposeProfiles = [{ id: "group-pitch", revision: 0,
    plan: { base: { diatonicSteps: 0, chromaticSemitones: 2 }, repetitions: [] } }];
  source.definitions.find(definition => definition.kind === "group")!.transposeProfileId = "group-pitch";
  const before = structuredClone(initial);
  render(<ClipPerformance language="english" renderEditor={() => null} />);
  fireEvent.click(screen.getByRole("button", { expanded: false, name: /▸/ }));
  fireEvent.click(screen.getAllByRole("button", { name: /Add clip:/ })[0]);
  const clips = workingArrangement(useAppStore.getState().sequencer)!.lanes[0].clips;
  const added = clips[clips.length - 1];
  expect(added.start).toBe(before.end);
  const clip = within(document.querySelector<HTMLElement>(`[data-arranger-clip="${added.id}"]`)!);
  fireEvent.click(clip.getByRole("button", { name: "Add content" }));
  const picker = within(screen.getByRole("dialog", { name: "Add content" }));
  fireEvent.change(picker.getByRole("textbox"), { target: { value: "S" } });
  fireEvent.click(picker.getByRole("button", { name: "Create variation" }));
  const group = clip.getByTitle("group: G");
  fireEvent.click(group);
  fireEvent.contextMenu(group);
  const variation = screen.getByRole<HTMLButtonElement>("menuitem", { name: "Create variation here" });
  expect(variation.disabled).toBe(false);
  fireEvent.click(variation);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(clip.getByRole("button", { name: /Transpose: G variation 1 .*\+2 Semitones/ })).toBeTruthy();
  expect(useAppStore.getState().sequencer.clipArrangement).toEqual(before);
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  const snapshot = useAppStore.getState().buildSequencerConfigSnapshot();
  act(() => useAppStore.getState().applySequencerConfigSnapshot(JSON.parse(JSON.stringify(snapshot))));
  const saved = useAppStore.getState().sequencer.clipArrangement!.lanes[0];
  expect(saved.definitions).toEqual(expect.arrayContaining(before.lanes[0].definitions));
  expect(saved.clips.slice(0, -1)).toEqual(before.lanes[0].clips);
  const savedClip = saved.clips.find(c => c.id === added.id)!;
  const leaves = resolveContent(saved, savedClip.children);
  const originalLeaves = resolveContent(source, source.clips[0].children);
  expect(leaves).toMatchObject(originalLeaves.map(({ definition, start, length }) => ({ definition, start, length })));
  const fork = definitionAt(saved, { laneId: saved.id, clipId: added.id, pass: 0, path: leaves[0].path.slice(0, -1) });
  expect(fork).toMatchObject({ kind: "group", name: "G variation 1" });
  expect(fork.transposeProfileId).not.toBe("group-pitch");
  expect(saved.transposeProfiles?.find(p => p.id === fork.transposeProfileId)?.plan).toEqual(source.transposeProfiles[0].plan);
  act(() => arrangementHistoryStep(false));
  expect(useAppStore.getState().sequencer.clipArrangement!.lanes).toEqual(before.lanes);
});

it("keeps Stop edit available to retry the same audition after a rejected stop", async () => {
  const lane = useAppStore.getState().sequencer.clipArrangement!.lanes[0], clip = lane.clips[0];
  const supergroup = lane.definitions.find(d => d.kind === "supergroup")!;
  const group = lane.definitions.find(d => d.kind === "group")!;
  if (supergroup.kind === "pattern" || group.kind === "pattern") throw Error("Expected containers");
  openClipEditor({ laneId: lane.id, clipId: clip.id, pass: 0,
    path: [clip.children[0].id, supergroup.children[0].id, group.children[0].id] }, "all");
  const audition = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Release failed")).mockResolvedValue(undefined);
  render(<PerformanceAuditionContext.Provider value={audition}><ClipPerformance language="english" renderEditor={() => null} /></PerformanceAuditionContext.Provider>);
  const click = async (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })));
  await click("Play edit");
  const draft = useAppStore.getState().clipAuditionDraft;
  expect(draft).toBeTruthy();
  await click("Stop edit");
  expect(screen.getByRole("alert").textContent).toContain("Release failed");
  expect(useAppStore.getState().clipAuditionDraft).toBe(draft);
  await click("Stop edit");
  const gestureId = audition.mock.calls[0][1].gestureId;
  expect(audition.mock.calls.slice(1)).toEqual(Array(2).fill([lane.id, { action: "workspace_end", gestureId }]));
  expect(useAppStore.getState().clipAuditionDraft).toBeNull();
  expect(screen.getByRole("button", { name: "Play edit" })).toBeTruthy();
});
