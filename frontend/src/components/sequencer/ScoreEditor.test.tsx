// @vitest-environment jsdom
import { singerRepairFixture } from "../../../tests/singerRepairFixture";
import { maxDockHeight } from "./DockDivider";
import { emptyClipHistory, recordClipEdit, replayClipEdit } from "../../lib/clipArranger/history";
import type { ClipArrangement } from "../../lib/clipArranger/model";
import { previewLyrics, readiness } from "../../lib/singerLyrics";
import { badgeMime, useScratchpad } from "../../lib/keyboardScratchpad";
import { confirmDelete } from "../../lib/confirmDelete";
import { useState } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useScoreKeyboardPreview } from "../../hooks/useScoreKeyboardPreview";
import { PianoPreview } from "../../lib/pianoPreview";
import { ScoreEditor } from "./ScoreEditor";
import { ScoreSequencers } from "./ScoreSequencers";
import { ScoreTransportContext, type PreviewScoreNote } from "./ScoreTransportContext";
import { scoreCopy } from "./scoreCopy";
import { HelpDocumentationModal } from "../HelpDocumentationModal";
import { documentationUiCopy } from "../../lib/documentationUi";
import { ClipEditingContext } from "../clipArranger/context";
import { createPerformanceEditorStore, PerformanceEditorProvider } from "./PerformanceEditorState";
import { defaultScoreTrack } from "../../lib/scoreSequencer";
import { defaultSequencerState } from "../../store/appStoreModel";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage, HelpDocId, ScoreNoteState, ScorePadState, ScoreTrackState, SequencerTimingConfig } from "../../types";

beforeEach(() => {
  vi.stubGlobal("PointerEvent", class extends MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(type: string, init: PointerEventInit) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
      this.pointerType = init.pointerType ?? "mouse";
    }
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  SVGElement.prototype.setPointerCapture = vi.fn();
  useAppStore.setState(useAppStore.getInitialState(), true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const note = (id = "root", pitch = 74): ScoreNoteState => ({ id, pitch, velocity: 90, startTicks: 5040, durationTicks: 20160 });
const editorStore = () => createPerformanceEditorStore();
function Harness({ track: initialTrack, initial = [], commit = vi.fn(), store = editorStore(), visible = true, length = 16, timing, previewNote,
  accepted = true, padIndex = 0, channel = 3, language = "english" }: {
  track?: ScoreTrackState; initial?: ScoreNoteState[]; commit?: (pad: ScorePadState) => void; store?: ReturnType<typeof editorStore>; visible?: boolean; length?: number;
  timing?: Partial<SequencerTimingConfig>; previewNote?: PreviewScoreNote; accepted?: boolean; padIndex?: number; channel?: number; language?: GuiLanguage;
}) {
  const [track] = useState(() => initialTrack ?? defaultScoreTrack(1, defaultSequencerState().timing));
  const [pad, setPad] = useState({ ...track.pads[0], lengthBeats: length, notes: initial });
  return <ScoreTransportContext.Provider value={previewNote ? { previewNote, play: vi.fn(), queue: vi.fn() } : null}>
    <PerformanceEditorProvider retainedStore={store}>{visible && <ScoreEditor track={{ ...track, midiChannel: channel, timing: { ...track.timing, ...timing } }} pad={pad} padIndex={padIndex} language={language} soundingPad={-1}
      onCommit={next => { commit(next); if (accepted) setPad(next); return accepted; }} />}</PerformanceEditorProvider>
  </ScoreTransportContext.Provider>;
}
const svg = () => screen.getByRole("application");
const rect = (id = "root", edge?: string) => document.querySelector(`rect[data-note="${id}"]${edge ? `[data-edge="${edge}"]` : ":not([data-edge])"}`)!;
const drag = (target: Element, x: number, y: number, endX: number, endY = y) => {
  fireEvent.pointerDown(target, { button: 0, clientX: x, clientY: y });
  fireEvent.pointerMove(svg(), { clientX: endX, clientY: endY });
  fireEvent.pointerUp(svg());
};
const pianoKey = (name = "D5") => screen.getByRole("button", { name });
const previewMock = () => vi.fn<PreviewScoreNote>((_note, ended) => vi.fn(ended));

it("auditions keys with pointer and Enter/Space without drawing, selecting or repeating notes", () => {
  const commit = vi.fn(), previewNote = previewMock(); render(<Harness commit={commit} previewNote={previewNote} initial={[note()]} />);
  fireEvent.pointerDown(pianoKey(), { button: 2 }); expect(previewNote).not.toHaveBeenCalled();
  fireEvent.pointerDown(pianoKey(), { button: 0, pointerId: 1 });
  expect(previewNote).toHaveBeenCalledWith(expect.objectContaining({ pitch: 74, midiChannel: 3 }), expect.any(Function));
  expect(pianoKey().getAttribute("aria-pressed")).toBe("true");
  fireEvent.pointerMove(svg(), { clientX: 200, clientY: 110 });
  fireEvent.pointerUp(pianoKey(), { pointerId: 1 });
  expect(previewNote.mock.results[0].value).toHaveBeenCalledOnce();
  expect(pianoKey().getAttribute("aria-pressed")).toBe("false");
  for (const key of ["Enter", " "]) {
    fireEvent.keyDown(pianoKey(), { key }); fireEvent.keyDown(pianoKey(), { key, repeat: true });
    fireEvent.keyUp(pianoKey(), { key });
  }
  expect(previewNote).toHaveBeenCalledTimes(3);
  fireEvent.keyDown(pianoKey(), { key: "a", ctrlKey: true });
  expect(rect().getAttribute("stroke")).toBe("#0f172a");
  expect(commit).not.toHaveBeenCalled();
});

it.each(["cancel", "lostCapture", "blur", "gridFocus", "windowBlur", "pad", "channel", "collapse", "unmount"])("releases keyboard notes on %s", reason => {
  const previewNote = previewMock(), view = render(<Harness previewNote={previewNote} />);
  fireEvent.pointerDown(pianoKey(), { button: 0, pointerId: 1 });
  if (reason === "cancel") fireEvent.pointerCancel(pianoKey(), { pointerId: 1 });
  else if (reason === "lostCapture") fireEvent.lostPointerCapture(pianoKey(), { pointerId: 1 });
  else if (reason === "blur") fireEvent.blur(pianoKey(), { relatedTarget: document.body });
  else if (reason === "gridFocus") fireEvent.blur(pianoKey(), { relatedTarget: svg() });
  else if (reason === "windowBlur") fireEvent.blur(window);
  else if (reason === "pad") view.rerender(<Harness previewNote={previewNote} padIndex={1} />);
  else if (reason === "channel") view.rerender(<Harness previewNote={previewNote} channel={4} />);
  else if (reason === "collapse") view.rerender(<Harness previewNote={previewNote} visible={false} />);
  else view.unmount();
  expect(previewNote.mock.results[0].value).toHaveBeenCalledOnce();
  view.unmount(); expect(previewNote.mock.results[0].value).toHaveBeenCalledOnce();
});

it("tracks independent pointer presses and does not release another held key on keyboard focus movement", () => {
  const previewNote = previewMock(); render(<Harness previewNote={previewNote} />);
  fireEvent.pointerDown(pianoKey(), { button: 0, pointerId: 1 });
  fireEvent.pointerDown(pianoKey("E5"), { button: 0, pointerId: 2 });
  expect(pianoKey().getAttribute("aria-pressed")).toBe("true");
  expect(pianoKey("E5").getAttribute("aria-pressed")).toBe("true");
  fireEvent.pointerUp(pianoKey(), { pointerId: 1 });
  expect(pianoKey().getAttribute("aria-pressed")).toBe("false");
  expect(pianoKey("E5").getAttribute("aria-pressed")).toBe("true");
  fireEvent.keyDown(pianoKey("E5"), { key: "Escape" });
  expect(pianoKey("E5").getAttribute("aria-pressed")).toBe("false");
});

it.each([4, 8] as const)("appends exact quarter notes in /%i with a triplet grid and no preview engine", meterDenominator => {
  const commit = vi.fn(); render(<Harness commit={commit} timing={{ meterDenominator, stepsPerBeat: 3 }} />);
  fireEvent.doubleClick(pianoKey()); fireEvent.doubleClick(pianoKey("E5"));
  expect(commit).toHaveBeenCalledTimes(2);
  const pad = commit.mock.calls[1][0] as ScorePadState;
  expect(pad.lengthBeats).toBe(16);
  expect(pad.notes).toEqual([
    expect.objectContaining({ pitch: 74, startTicks: 0, durationTicks: 20160, velocity: 100 }),
    expect.objectContaining({ pitch: 76, startTicks: 20160, durationTicks: 20160, velocity: 100 })
  ]);
  expect(new Set(pad.notes.map(n => n.id)).size).toBe(2);
  expect(rect(pad.notes[1].id).getAttribute("stroke")).toBe("#fff");
});

it("appends after the latest release in an unsorted polyphonic score without snapping", () => {
  const commit = vi.fn(), initial = [
    { ...note("last-start"), startTicks: 10000, durationTicks: 1000 },
    { ...note("long"), startTicks: 17, durationTicks: 25000 },
    { ...note("earlier"), startTicks: 0, durationTicks: 100 }
  ];
  render(<Harness initial={initial} commit={commit} />); fireEvent.doubleClick(pianoKey());
  expect(commit.mock.calls[0][0].notes).toEqual([...initial, expect.objectContaining({ startTicks: 25017, durationTicks: 20160 })]);
});

it("accepts an exact fit and refuses another insertion without changing selection", () => {
  const commit = vi.fn(); render(<Harness length={1} commit={commit} />);
  fireEvent.doubleClick(pianoKey());
  const id = commit.mock.calls[0][0].notes[0].id;
  fireEvent.doubleClick(pianoKey("E5"));
  expect(commit).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("alert").textContent).toBe(scoreCopy("english").appendOverflow);
  expect(rect(id).getAttribute("stroke")).toBe("#fff");
});

it.each(["english", "german", "french", "spanish"] as const)("counts hidden notes at the append boundary and explains overflow in %s", language => {
  const commit = vi.fn(); render(<Harness length={4} language={language} commit={commit} initial={[{ ...note(), startTicks: 20160 * 5 }]} />);
  fireEvent.doubleClick(pianoKey());
  expect(commit).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toBe(scoreCopy(language).appendOverflow);
});

it("retains selection when the store rejects an append", () => {
  const commit = vi.fn(); render(<Harness initial={[note()]} commit={commit} accepted={false} />);
  fireEvent.pointerDown(rect(), { button: 0, clientX: 100, clientY: 110 }); fireEvent.pointerUp(svg());
  fireEvent.doubleClick(pianoKey("E5"));
  expect(commit).toHaveBeenCalledOnce(); expect(rect().getAttribute("stroke")).toBe("#fff");
  expect(document.querySelectorAll("g[data-note]")).toHaveLength(1);
});

it("scrolls to the appended note while keeping the piano keys visible", () => {
  const commit = vi.fn(); render(<Harness initial={[{ ...note(), startTicks: 18 * 20160 }]} length={32} commit={commit} />);
  fireEvent.doubleClick(pianoKey());
  const id = commit.mock.calls[0][0].notes.at(-1).id;
  expect(svg().getAttribute("viewBox")?.startsWith("0 ")).toBe(false);
  expect(rect(id)).toBeTruthy(); expect(pianoKey()).toBeTruthy();
});

function ScoreGroup({ language = "english", clip = false }: { language?: GuiLanguage; clip?: boolean }) {
  const sequencer = useAppStore(s => s.sequencer), [collapsed, setCollapsed] = useState(false);
  const [help, setHelp] = useState<HelpDocId | null>(null);
  return <PerformanceEditorProvider><ClipEditingContext.Provider value={clip}>
    <ScoreSequencers sequencer={sequencer} language={language} collapsed={collapsed} onCollapse={setCollapsed} onHelpRequest={setHelp} />
    {help && <HelpDocumentationModal helpDocId={help} guiLanguage={language} onClose={() => setHelp(null)} />}
  </ClipEditingContext.Provider></PerformanceEditorProvider>;
}

function setupSinger() {
  const state = useAppStore.getState(), track = defaultScoreTrack(1, state.sequencer.timing);
  track.midiChannel = 3;
  const binding = { id: "lead", patchId: "voice", midiChannel: 3, level: 10, effectRoutes: [], effectSourceIds: [] };
  useAppStore.setState({
    sequencer: { ...state.sequencer, scoreTracks: [track] }, sequencerInstruments: [binding],
    patches: ["voice", "strings"].map(id => ({
      id, name: id, description: "", is_template: false, always_on: false, has_singer: id === "voice",
      instrument_type: "melody", audio_inlet_names: [], audio_outlet_names: [], schema_version: 1, updated_at: ""
    }))
  });
  return { track, binding };
}

function renderVocalScore(props: Parameters<typeof Harness>[0]) {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  const { track, binding } = setupSinger();
  render(<Harness {...props} track={track} />);
  return binding;
}

it("previews Singer locally and switches the same key back to instrument MIDI even with stored vocals", async () => {
  vi.stubEnv("VITE_SINGER_AUTHORING", "0");
  const { track, binding } = setupSinger();
  track.pads[0].vocals = { version: 1, language: "en", words: [] };
  const startSession = vi.fn(), prime = vi.fn().mockResolvedValue(undefined), sendManualMidi = vi.fn().mockResolvedValue(undefined);
  const piano = vi.spyOn(PianoPreview.prototype, "play").mockImplementation((_pitch, released) => released);
  useAppStore.setState({ startSession });
  const { result } = renderHook(() => useScoreKeyboardPreview({ current: { prime, sendManualMidi } }, vi.fn()));
  render(<ScoreTransportContext.Provider value={{ previewNote: result.current, play: vi.fn(), queue: vi.fn() }}>
    <ScoreGroup />
  </ScoreTransportContext.Provider>);
  const before = useAppStore.getState().sequencer;
  fireEvent.pointerDown(pianoKey(), { button: 0, pointerId: 1 });
  expect(pianoKey().getAttribute("aria-pressed")).toBe("true");
  expect(piano).toHaveBeenCalledWith(74, expect.any(Promise));
  expect(prime).not.toHaveBeenCalled();
  expect(startSession).not.toHaveBeenCalled();
  expect(sendManualMidi).not.toHaveBeenCalled();
  expect(useAppStore.getState().sequencer).toBe(before);

  const ended = vi.fn();
  void piano.mock.calls[0][1].then(ended);
  await act(async () => useAppStore.setState({
    sequencerInstruments: [{ ...binding, patchId: "strings" }], activeSessionId: "band", activeSessionState: "running"
  }));
  expect(ended).toHaveBeenCalledOnce();
  expect(pianoKey().getAttribute("aria-pressed")).toBe("false");
  await act(async () => { fireEvent.keyDown(pianoKey(), { key: "Enter" }); });
  await act(async () => { fireEvent.keyUp(pianoKey(), { key: "Enter" }); });
  expect(piano).toHaveBeenCalledOnce();
  expect(sendManualMidi.mock.calls.map(([session, message]) => [session, message])).toEqual([
    ["band", expect.objectContaining({ type: "note_on", channel: 3, note: 74, velocity: 100 })],
    ["band", expect.objectContaining({ type: "note_off", channel: 3, note: 74 })]
  ]);
});

it("appends to the editing pad and keeps insertions atomic through undo, redo and collapse", () => {
  const state = useAppStore.getState(), track = defaultScoreTrack(1, state.sequencer.timing);
  useAppStore.setState({ sequencer: { ...state.sequencer, scoreTracks: [track] }, sequencerEditingPads: { [track.id]: 2 } });
  render(<ScoreGroup />);
  fireEvent.doubleClick(pianoKey()); fireEvent.doubleClick(pianoKey("E5"));
  const current = () => useAppStore.getState().sequencer.scoreTracks[0];
  const notes = current().pads[2].notes;
  expect(current().pads[0].notes).toHaveLength(0); expect(notes).toHaveLength(2);
  expect(current().pads[2].lengthBeats).toBe(16);
  fireEvent.click(screen.getByRole("button", { name: "Score Sequencers" }));
  fireEvent.click(screen.getByRole("button", { name: "Score Sequencers" }));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(current().pads[2].notes).toEqual(notes.slice(0, 1));
  fireEvent.click(screen.getByRole("button", { name: "Redo" }));
  expect(current().pads[2].notes).toEqual(notes);
});

it.each(["pad", "performance"])("rejects appending beyond the %s note limit without changing history", limit => {
  const state = useAppStore.getState(), track = defaultScoreTrack(1, state.sequencer.timing);
  const notes = Array.from({ length: 10000 }, (_, i) => ({ id: String(i), pitch: 0, velocity: 100, startTicks: 0, durationTicks: 1 }));
  for (let i = 0; i < (limit === "pad" ? 1 : 5); i++) track.pads[i].notes = notes;
  const padIndex = limit === "pad" ? 0 : 5;
  useAppStore.setState({ sequencer: { ...state.sequencer, scoreTracks: [track] }, sequencerEditingPads: { [track.id]: padIndex } });
  render(<ScoreGroup />); fireEvent.doubleClick(pianoKey());
  expect(useAppStore.getState().sequencer.scoreTracks[0]).toBe(track);
  expect(screen.getByRole("alert").textContent).toContain(scoreCopy("english").error);
  expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(true);
});

it.each(["english", "german", "french", "spanish"] as const)("opens standard Score help in %s in regular and clip views, including collapsed panels", language => {
  const ui = documentationUiCopy(language), c = scoreCopy(language);
  for (const clip of [false, true]) {
    const view = render(<ScoreGroup language={language} clip={clip} />);
    expect(document.querySelector("details")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ui.showDocumentation }));
    const dialog = screen.getByRole("dialog", { name: ui.help });
    expect(within(dialog).getByRole("heading", { name: c.name })).toBeTruthy();
    expect(dialog.textContent).toContain("100");
    expect(dialog.textContent).not.toContain("undefined");
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: c.title }));
    fireEvent.click(screen.getByRole("button", { name: ui.showDocumentation }));
    expect(screen.getByRole("dialog", { name: ui.help })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: ui.close }));
    expect(screen.queryByRole("dialog")).toBeNull(); view.unmount();
  }
});

it("draws a snapped duration in one commit and discards cancelled previews", () => {
  const commit = vi.fn(); render(<Harness commit={commit} />);
  fireEvent.pointerDown(svg(), { button: 0, clientX: 80, clientY: 110 });
  fireEvent.pointerMove(svg(), { clientX: 128, clientY: 110 });
  expect(commit).not.toHaveBeenCalled();
  fireEvent.pointerUp(svg());
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit.mock.calls[0][0].notes[0]).toMatchObject({ pitch: 74, startTicks: 5040, durationTicks: 20160 });
  fireEvent.pointerDown(svg(), { button: 0, clientX: 200, clientY: 160 });
  fireEvent.keyDown(svg(), { key: "Escape" }); fireEvent.pointerUp(svg());
  fireEvent.pointerDown(svg(), { button: 0, clientX: 200, clientY: 160 });
  fireEvent.pointerCancel(svg()); fireEvent.pointerUp(svg());
  expect(commit).toHaveBeenCalledTimes(1);
});

it("moves notes and resizes either edge without changing other voices", () => {
  const commit = vi.fn(); render(<Harness initial={[note(), note("other", 72)]} commit={commit} />);
  drag(rect(), 100, 110, 116, 86);
  expect(commit.mock.calls[commit.mock.calls.length - 1][0].notes).toEqual([{ ...note(), pitch: 75, startTicks: 10080 }, note("other", 72)]);
  drag(rect("root", "end"), 158, 86, 190);
  expect(commit.mock.calls[commit.mock.calls.length - 1][0].notes[0].durationTicks).toBe(30240);
  drag(rect("root", "start"), 97, 86, 113);
  expect(commit.mock.calls[commit.mock.calls.length - 1][0].notes[0]).toMatchObject({ startTicks: 15120, durationTicks: 25200 });
});

it.each([
  { edge: "end", from: 94, to: 86, startTicks: 5040 },
  { edge: "start", from: 82, to: 90, startTicks: 7560 },
])("shortens a sixteenth from the $edge to a thirty-second without moving the other edge", ({ edge, from, to, startTicks }) => {
  const commit = vi.fn();
  render(<Harness initial={[{ ...note(), durationTicks: 5040 }]} commit={commit} />);
  drag(rect("root", edge), from, 110, to);
  expect(commit).toHaveBeenCalledOnce();
  expect(commit.mock.lastCall![0].notes).toEqual([{ ...note(), startTicks, durationTicks: 2520 }]);
  drag(rect("root", edge), to, 110, to + (to - from) * 2);
  expect(commit.mock.lastCall![0].notes).toEqual([{ ...note(), startTicks, durationTicks: 2520 }]);
});

it("keeps triplet stops and reaches a thirty-second in eighth-note meter", () => {
  const commit = vi.fn();
  render(<Harness timing={{ meterDenominator: 8, stepsPerBeat: 3 }}
    initial={[{ ...note(), startTicks: 0, durationTicks: 10080 }]} commit={commit} />);
  drag(rect("root", "end"), 126, 110, 83);
  expect(commit.mock.lastCall![0].notes[0].durationTicks).toBe(3360);
  drag(rect("root", "end"), 83, 110, 78);
  expect(commit.mock.lastCall![0].notes[0].durationTicks).toBe(2520);
});

it("groups chords by scale, inherits note properties and avoids duplicates", () => {
  const commit = vi.fn(); render(<Harness initial={[note()]} commit={commit} />);
  fireEvent.contextMenu(rect());
  expect(document.querySelector('optgroup[label="In scale"]')).not.toBeNull();
  expect(document.querySelector('optgroup[label="Out of scale"]')).not.toBeNull();
  const select = screen.getByRole("combobox", { name: "Add chord" }) as HTMLSelectElement;
  const choice = select.querySelector("optgroup option") as HTMLOptionElement;
  fireEvent.change(select, { target: { value: choice.value } });
  const notes = commit.mock.calls[commit.mock.calls.length - 1][0].notes;
  expect(notes.length).toBeGreaterThan(1);
  expect(notes.every((n: ScoreNoteState) => n.startTicks === 5040 && n.durationTicks === 20160 && n.velocity === 90)).toBe(true);
  expect(new Set(notes.map((n: ScoreNoteState) => n.id)).size).toBe(notes.length);
  fireEvent.change(select, { target: { value: choice.value } });
  expect(commit.mock.calls[commit.mock.calls.length - 1][0].notes).toHaveLength(notes.length);
  fireEvent.change(screen.getByRole("spinbutton", { name: "Velocity" }), { target: { value: "33" } });
  expect(commit.mock.calls[commit.mock.calls.length - 1][0].notes.find((n: ScoreNoteState) => n.id === "root").velocity).toBe(33);
});

it("zooms only Score time at the pointer and leaves ordinary wheel scrolling native", () => {
  const commit = vi.fn();
  render(<Harness commit={commit} length={64} />);
  const grid = document.querySelector<HTMLElement>(".ws-score-grid")!;
  vi.spyOn(grid, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 80, width: 900 }));
  fireEvent.scroll(grid, { target: { scrollLeft: 320, scrollTop: 720 } });
  const scale = () => (Number(svg().querySelector("[data-pattern-end]")!.getAttribute("x1")) - 64) / 64;
  const pointer = { clientX: 80 + 64 + 128, deltaY: -10 };
  expect(fireEvent.wheel(svg(), pointer)).toBe(true);
  expect(scale()).toBe(64);
  expect(fireEvent.wheel(svg(), { ...pointer, ctrlKey: true })).toBe(false);
  expect(scale()).toBeGreaterThan(64);
  expect((grid.scrollLeft + 128) / scale()).toBeCloseTo(7);
  expect(grid.scrollTop).toBe(720);
  expect((screen.getByRole("slider", { name: "Pitch zoom" }) as HTMLInputElement).value).toBe("24");
  expect(fireEvent.wheel(svg(), { ...pointer, deltaY: 10, ctrlKey: true })).toBe(false);
  expect(grid.scrollLeft).toBeCloseTo(320);
  expect(scale()).toBeCloseTo(64);
  const gesture = (type: string, scale: number) =>
    fireEvent(svg(), Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: pointer.clientX }));
  expect(gesture("gesturestart", 1)).toBe(false);
  expect(gesture("gesturechange", 1.25)).toBe(false);
  expect(gesture("gesturechange", 1.5)).toBe(false);
  expect(gesture("gestureend", 1.5)).toBe(false);
  expect(scale()).toBeCloseTo(96);
  expect(grid.scrollLeft).toBeCloseTo(544);
  for (let i = 0; i < 2; i++) expect(fireEvent.wheel(svg(), { ctrlKey: true, deltaY: -10000 })).toBe(false);
  expect(scale()).toBe(256);
  expect(fireEvent.wheel(screen.getByText("Fit score"), { ctrlKey: true, deltaY: 30 })).toBe(true);
  expect(commit).not.toHaveBeenCalled();
});

it("keeps pinch and the slider in range after fitting a short score", () => {
  render(<Harness length={2} />);
  fireEvent.click(screen.getByRole("button", { name: "Fit score" }));
  const end = () => Number(svg().querySelector("[data-pattern-end]")!.getAttribute("x1"));
  const fit = end();
  expect(fit).toBe(900);
  fireEvent.wheel(svg(), { ctrlKey: true, deltaY: -10, clientX: 250 });
  expect(end()).toBeGreaterThan(fit);
  expect(Number((screen.getByRole("slider", { name: "Time zoom" }) as HTMLInputElement).value)).toBeGreaterThan(8);
  fireEvent.wheel(svg(), { ctrlKey: true, deltaY: 10, clientX: 250 });
  expect(end()).toBeCloseTo(fit);
});

it("takes over a touch drawing gesture on the second finger without committing a note", () => {
  const commit = vi.fn();
  render(<Harness commit={commit} length={64} />);
  const grid = document.querySelector<HTMLElement>(".ws-score-grid")!;
  grid.setPointerCapture = vi.fn();
  const touch = (pointerId: number, clientX: number) => ({ pointerId, pointerType: "touch", clientX, clientY: 100 });
  fireEvent.pointerDown(svg(), touch(1, 150));
  fireEvent.pointerDown(svg(), touch(2, 250));
  expect(grid.setPointerCapture).toHaveBeenCalledTimes(2);
  fireEvent.pointerMove(grid, touch(2, 350));
  fireEvent.pointerUp(grid, touch(1, 150));
  fireEvent.pointerUp(grid, touch(2, 350));
  expect(grid.scrollLeft).toBe(136);
  expect(svg().querySelector("[data-note]")).toBeNull();
  expect((screen.getByRole("slider", { name: "Time zoom" }) as HTMLInputElement).value).toBe("7");
  expect(commit).not.toHaveBeenCalled();
});

it("retains selection, clipboard and zoom across collapse, and scopes keyboard commands", () => {
  const commit = vi.fn(), store = editorStore();
  const props = { initial: [note()], commit, store };
  const view = render(<Harness {...props} />);
  fireEvent.pointerDown(rect(), { button: 0, clientX: 100, clientY: 110 }); fireEvent.pointerUp(svg());
  fireEvent.keyDown(svg(), { key: "c", ctrlKey: true });
  fireEvent.change(screen.getByRole("slider", { name: "Time zoom" }), { target: { value: "5" } });
  view.rerender(<Harness {...props} visible={false} />); view.rerender(<Harness {...props} />);
  expect((screen.getByRole("slider", { name: "Time zoom" }) as HTMLInputElement).value).toBe("5");
  fireEvent.keyDown(document.body, { key: "Delete" }); expect(commit).not.toHaveBeenCalled();
  fireEvent.keyDown(svg(), { key: "F10", shiftKey: true }); expect(screen.getByRole("group", { name: "Note properties" })).toBeTruthy();
  fireEvent.keyDown(svg(), { key: "v", ctrlKey: true }); expect(commit.mock.calls[commit.mock.calls.length - 1][0].notes).toHaveLength(2);
  const prompt = vi.mocked(confirmDelete).mockClear().mockImplementationOnce(() => {});
  const beforeDelete = commit.mock.calls.length;
  fireEvent.keyDown(svg(), { key: "Delete" });
  expect(commit).toHaveBeenCalledTimes(beforeDelete);
  fireEvent.keyDown(svg(), { key: "Delete" });
  expect(prompt).toHaveBeenCalledTimes(2);
  expect(commit.mock.calls[commit.mock.calls.length - 1][0].notes).toHaveLength(1);
});

it("bounds SVG grid and note work for a 10000-note, 8192-beat score", () => {
  const notes = Array.from({ length: 10000 }, (_, i) => ({ ...note(String(i)), startTicks: (1000 + i / 2) * 20160 }));
  render(<Harness initial={notes} length={8192} />);
  expect(document.querySelectorAll("[data-note]")).toHaveLength(0);
  expect(svg().querySelectorAll("line").length).toBeLessThan(150);
  fireEvent.click(screen.getByRole("button", { name: "Fit score" }));
  expect(svg().querySelectorAll("line").length).toBeLessThan(150);
}, 30_000);

it("preserves hidden material, makes Trim undoable, and keeps history through collapse", () => {
  const state = useAppStore.getState(), track = defaultScoreTrack(1, state.sequencer.timing);
  track.pads[0].notes = [{ ...note(), durationTicks: 40320 }, { ...note("late"), startTicks: 20160 * 20 }];
  useAppStore.setState({ sequencer: { ...state.sequencer, scoreTracks: [track] } });
  function Group() {
    const sequencer = useAppStore(s => s.sequencer), [collapsed, setCollapsed] = useState(false);
    return <PerformanceEditorProvider><ScoreSequencers sequencer={sequencer} language="english" collapsed={collapsed} onCollapse={setCollapsed} /></PerformanceEditorProvider>;
  }
  render(<Group />);
  const payload = new Map<string, string>();
  const dataTransfer = { setData: (type: string, value: string) => payload.set(type, value), getData: (type: string) => payload.get(type) ?? "" };
  fireEvent.dragStart(screen.getByRole("button", { name: "#1" }), { dataTransfer });
  fireEvent.drop(screen.getByRole("list", { name: "Free workspace" }), { dataTransfer });
  expect(within(screen.getByRole("list", { name: "Free workspace" })).getByRole("button", { name: "#1" })).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox", { name: "Scale" }), { target: { value: "C:major" } });
  expect(useAppStore.getState().sequencer.scoreTracks[0].pads[0]).toMatchObject({ mode: "ionian", notes: track.pads[0].notes });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Pattern length" }), { target: { value: "1" } });
  expect(useAppStore.getState().sequencer.scoreTracks[0].pads[0].notes).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Trim hidden notes" }));
  expect(useAppStore.getState().sequencer.scoreTracks[0].pads[0].notes).toEqual([{ ...note(), durationTicks: 15120 }]);
  fireEvent.click(screen.getByRole("button", { name: "Score Sequencers" }));
  fireEvent.click(screen.getByRole("button", { name: "Score Sequencers" }));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(useAppStore.getState().sequencer.scoreTracks[0].pads[0].notes).toEqual(track.pads[0].notes);
});


it.each([{ meterDenominator: 4, stepsPerBeat: 4 }, { meterDenominator: 8, stepsPerBeat: 3 }] as const)("reaches the exact pattern boundary by resizing, moving and drawing in $meterDenominator/$stepsPerBeat", timing => {
  const beat = 20160 * 4 / timing.meterDenominator, end = 8 * beat, commit = vi.fn();
  const view = render(<Harness length={8} timing={timing} commit={commit} initial={[{ ...note(), startTicks: beat, durationTicks: beat }]} />);
  drag(rect("root", "end"), 190, 110, 576);
  expect(commit.mock.lastCall![0].notes[0]).toMatchObject({ startTicks: beat, durationTicks: 7 * beat });
  drag(rect("root", "end"), 574, 110, 650);
  expect(commit.mock.lastCall![0].notes[0].startTicks + commit.mock.lastCall![0].notes[0].durationTicks).toBe(end);
  drag(rect("root", "start"), 129, 110, 193);
  expect(commit.mock.lastCall![0].notes[0]).toMatchObject({ startTicks: 2 * beat, durationTicks: 6 * beat });
  view.unmount();
  const moved = render(<Harness length={8} timing={timing} commit={commit} initial={[{ ...note(), startTicks: beat, durationTicks: beat }]} />);
  drag(rect(), 160, 110, 544);
  expect(commit.mock.lastCall![0].notes[0]).toMatchObject({ startTicks: 7 * beat, durationTicks: beat });
  moved.unmount();
  render(<Harness length={8} timing={timing} commit={commit} />);
  drag(svg(), 128, 110, 650);
  const drawn = commit.mock.lastCall![0].notes[0];
  expect(drawn.startTicks).toBe(beat);
  expect(drawn.startTicks + drawn.durationTicks).toBe(end);
});

it("ends the grid at the configured length and ignores drawing in the space beyond it", () => {
  const commit = vi.fn(); render(<Harness length={8} commit={commit} />);
  const boundary = svg().querySelector("[data-pattern-end]")!;
  expect(boundary.getAttribute("x1")).toBe("576");
  for (const line of svg().querySelectorAll("line")) {
    expect(Number(line.getAttribute("x1"))).toBeLessThanOrEqual(576);
    expect(Number(line.getAttribute("x2"))).toBeLessThanOrEqual(576);
  }
  drag(svg(), 600, 110, 650);
  expect(commit).not.toHaveBeenCalled();
  drag(svg(), 570, 110, 650);
  expect(commit.mock.lastCall![0].notes[0]).toMatchObject({ startTicks: 156240, durationTicks: 5040 });
});

it("drops a complete voicing at one snapped time, preserving velocity and skipping duplicates", () => {
  const commit = vi.fn();
  const badge = { id: "chord", notes: [60, 64, 69], rootLabel: "C4", velocity: 93 };
  useScratchpad.setState({ dragging: badge });
  vi.stubGlobal("DragEvent", class extends MouseEvent {
    dataTransfer: DataTransfer | null;
    constructor(type: string, init: DragEventInit) { super(type, init); this.dataTransfer = init.dataTransfer ?? null; }
  });
  render(<Harness commit={commit} timing={{ stepsPerBeat: 4 }} />);
  const dataTransfer = { types: [badgeMime], getData: () => badge.id };
  const event = { dataTransfer, clientX: 81, clientY: 75 };
  fireEvent.drop(svg(), { ...event, clientX: 40 });
  fireEvent.dragOver(svg(), event);
  expect(commit).not.toHaveBeenCalled();
  fireEvent.drop(svg(), event);
  fireEvent.drop(svg(), event);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit.mock.calls[0][0].notes).toEqual(badge.notes.map(pitch =>
    expect.objectContaining({ pitch, velocity: 93, startTicks: 5040, durationTicks: 5040 })));
  useScratchpad.setState({ dragging: null });
});

it("hides vocal controls without a direct Singer and restores stored lyrics when it returns", () => {
  const commit = vi.fn();
  const binding = renderVocalScore({ initial: [note()], commit });
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  fireEvent.click(button("Add lyrics"));
  fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), { target: { value: "go" } });
  fireEvent.click(button("Apply lyrics"));
  fireEvent.click(button("Pitch (ct)"));
  const route = (patchId?: string) => act(() => useAppStore.setState({
    sequencerInstruments: patchId ? [{ ...binding, patchId }] : [],
  }));
  for (const patchId of ["strings", undefined]) {
    route(patchId);
    expect(screen.queryByRole("button", { name: /Show vocal editor|Vocals|Lyrics/ })).toBeNull();
    expect(screen.getByText("Vocal data stored")).toBeTruthy();
    expect(button("Draw").getAttribute("aria-pressed")).toBe("true");
  }
  route("voice");
  expect(button("go")).toBeTruthy();
  expect(commit).toHaveBeenCalledOnce();
});

it("omits the vocal editor for ordinary and unassigned Scores", () => {
  const { track, binding } = setupSinger();
  useAppStore.setState({ sequencerInstruments: [{ ...binding, patchId: "strings" }] });
  render(<Harness track={track} />);
  expect(screen.queryByRole("button", { name: /Show vocal editor/ })).toBeNull();
  act(() => useAppStore.setState({ sequencerInstruments: [] }));
  expect(screen.queryByRole("button", { name: /Show vocal editor/ })).toBeNull();
});

it("keeps a collapsed vocal text draft and applies German syllables from the keyboard without MIDI", () => {
  const commit=vi.fn(), previewNote=previewMock();
  renderVocalScore({ commit, previewNote });
  const open=()=>fireEvent.click(screen.getByRole("button",{name:/Show vocal editor/}));
  expect(commit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("combobox",{name:"Lyric language"}),{target:{value:"de"}});
  fireEvent.click(screen.getByText("Insert demo notes"));
  const input=()=>screen.getByRole("textbox",{name:"Lyrics"}) as HTMLTextAreaElement;
  const original=input().value;
  expect(original).toContain("Ü-ber den Dä-chern");
  fireEvent.change(input(),{target:{value:"+"}});
  expect((screen.getByText("Apply lyrics") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(input(),{target:{value:original}});
  fireEvent.click(screen.getByRole("button",{name:/▾ Vocals/}));open();
  expect(input().value).toBe(original);
  fireEvent.keyDown(input(),{key:"Enter",ctrlKey:true});
  const last=commit.mock.calls[1][0] as ScorePadState;
  expect(last.vocals?.language).toBe("de");
  expect(last.vocals?.words[0].syllables.map(s=>s.text)).toEqual(["Ü","ber"]);
  expect(last.vocals?.words.slice(-1)[0].syllables[0].noteIds).toHaveLength(2);
  expect(previewNote).not.toHaveBeenCalled();
});

it("keeps a 10000-note lyric strip bounded to the visible beats", () => {
  const initial=Array.from({length:10000},(_,i)=>({...note(String(i)),startTicks:i*5040,durationTicks:5040}));
  renderVocalScore({ initial, length: 8192 });
  const labels=document.querySelectorAll(".singer-strip button");
  expect(labels.length).toBeGreaterThan(5);
  expect(labels.length).toBeLessThan(100);
});

it("previews a whole word, commits once, and resizes only the chosen edge", () => {
  const commit = vi.fn(), initial = [note()];
  renderVocalScore({ initial, commit });
  fireEvent.click(screen.getByRole("button", { name: "Add lyrics" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), { target: { value: "go on with it" } });
  fireEvent.click(screen.getByText("Apply lyrics"));
  const word = screen.getByRole("button", { name: "on" });
  word.setPointerCapture = vi.fn();
  const positions = () => (commit.mock.lastCall![0] as ScorePadState).vocals!.words.map(w => w.syllables[0].startPosition ?? 0);
  const begin = (target: Element) => {
    fireEvent.pointerDown(target, { button: 0, clientX: 100 });
    fireEvent.pointerMove(word, { clientX: 96 });
  };
  const end = () => fireEvent.pointerUp(word, { button: 0, clientX: 96 });
  begin(word);
  expect(document.querySelector(".singer-word-preview")?.textContent).toBe("on");
  fireEvent.keyDown(word, { key: "Escape" });
  end();
  expect(document.querySelector(".singer-word-preview")).toBeNull();
  expect(commit).toHaveBeenCalledTimes(1);
  begin(word);
  end();
  expect(commit).toHaveBeenCalledTimes(2);
  expect(positions()).toEqual([0, 1875, 4375, 7500]);
  begin(word.querySelector("[data-edge=right]")!);
  end();
  expect(positions()).toEqual([0, 1875, 3750, 7500]);
  begin(word.querySelector("[data-edge=left]")!);
  end();
  expect(positions()).toEqual([0, 1250, 3750, 7500]);
});

it.each([[1, 1], [1, 3], [4, 8]])("shows progress for %i singer(s) across %i parts and stops polling on cancel", async (count, total) => {
  const sequencer = defaultSequencerState();
  const track = defaultScoreTrack(1, sequencer.timing);
  const notes = [note()];
  const words = previewLyrics("go", notes, "arpabet-1").words!;
  const pad: ScorePadState = { ...track.pads[0], notes, vocals: { version: 1, language: "en", words } };
  useAppStore.setState({
    sequencer: { ...sequencer, scoreTracks: [track] },
    sequencerInstruments: [{ id: "lead", patchId: "voice", midiChannel: track.midiChannel, level: 10,
      effectRoutes: [], effectSourceIds: [], singer: { version: 1, voices: [], count } }],
    patches: [{ id: "voice", name: "Voice", description: "", is_template: false, always_on: false, has_singer: true,
      instrument_type: "melody", audio_inlet_names: [], audio_outlet_names: [], schema_version: 1, updated_at: "" }],
  });
  let token = "";
  let signal: AbortSignal | undefined;
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/prepare")) {
      token = JSON.parse(String(init.body)).progress_token;
      signal = init.signal!;
      return new Promise<Response>(() => {});
    }
    if (url.includes("/progress/")) return Response.json({ completed: total - 1, total });
    return Response.json({ voices: [] });
  });
  vi.stubGlobal("fetch", fetch);
  vi.useFakeTimers();
  try {
    render(<PerformanceEditorProvider><ScoreEditor track={track} padIndex={0} pad={pad} soundingPad={-1}
      language="english" onCommit={vi.fn()} /></PerformanceEditorProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Prepare vocals" }));
    const bar = screen.getByRole("progressbar", { name: "Rendering vocals" }) as HTMLProgressElement;
    expect(bar.hasAttribute("value")).toBe(false);
    expect(token).toMatch(/^[a-f0-9]{32}$/);
    await act(() => vi.advanceTimersByTimeAsync(650));
    expect(fetch).toHaveBeenCalledWith("/api/singer/progress/" + token, { signal });
    expect(screen.getByText(`${total - 1} / ${total}`)).toBeTruthy();
    expect(bar.max).toBe(total);
    expect(bar.value).toBe(total - 1);
    expect(bar.hasAttribute("value")).toBe(total > 1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole("progressbar")).toBeNull();
    const calls = fetch.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(fetch).toHaveBeenCalledTimes(calls);
  } finally {
    vi.useRealTimers();
  }
});

it("places two words on one note, cancels and commits a drag, then edits the right word from its menu", async () => {
  const commit = vi.fn(), initial = [note()];
  renderVocalScore({ initial, commit });
  expect(screen.queryByRole("textbox", { name: "Lyrics" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add lyrics" }));
  const input = screen.getByRole("textbox",{name:"Lyrics"});
  fireEvent.change(input, {target:{value:"goes down"}});
  fireEvent.click(screen.getByText("Apply lyrics"));
  const down = screen.getByRole("button",{name:"down"});
  down.setPointerCapture = vi.fn();
  const begin = () => {
    fireEvent.pointerDown(down,{button:0,clientX:100});
    fireEvent.pointerMove(down,{clientX:108});
  };
  begin();
  fireEvent.pointerCancel(down);
  expect(commit).toHaveBeenCalledTimes(1);
  begin();
  fireEvent.pointerUp(down,{button:0,clientX:108});
  expect(commit).toHaveBeenCalledTimes(2);
  const last = () => commit.mock.calls[commit.mock.calls.length - 1][0] as ScorePadState;
  expect(last().notes).toEqual(initial);
  expect(last().vocals!.words[1].syllables[0].startPosition).toBe(6250);
  fireEvent.keyDown(down,{key:"ArrowLeft"});
  expect(last().vocals!.words[1].syllables[0].startPosition).toBe(5750);
  const percent = screen.getByRole("spinbutton",{name:"Start within note (%)"});
  fireEvent.change(percent,{target:{value:"40"}});
  fireEvent.blur(percent);
  expect(last().vocals!.words[1].syllables[0].startPosition).toBe(4000);
  fireEvent.contextMenu(down);
  fireEvent.click(screen.getByRole("menuitem",{name:/Pronunciation/}));
  const spelling = await screen.findByRole("textbox",{name:"Spelling"});
  expect((spelling as HTMLInputElement).value).toBe("down");
  fireEvent.change(screen.getByRole("textbox",{name:"Phones"}),{target:{value:"d aw n"}});
  fireEvent.click(screen.getByText("Apply · Phones"));
  expect(last().vocals!.words[1].syllables[0].overrides![0].phones).toEqual(["d","aw","n"]);
  expect(last().vocals!.words[0].syllables[0].overrides).toBeUndefined();
  fireEvent.click(screen.getByRole("button", { name: "Edit full line" }));
  const inline = screen.getByRole("textbox", { name: "Lyrics" }) as HTMLTextAreaElement;
  expect(inline.value).toBe("goes down");
  fireEvent.change(inline, { target: { value: "come down" } });
  fireEvent.click(screen.getByText("Apply lyrics"));
  expect(screen.getByText("come down")).toBeTruthy();
  expect(last().vocals!.words[1].syllables[0]).toMatchObject({startPosition:4000,overrides:[{phones:["d","aw","n"]}]});
});

it("snaps only an unrenderably short hold when editing the syllable percentage", () => {
  const commit = vi.fn();
  const initial = [note(), { ...note("second"), startTicks: 25200 }];
  renderVocalScore({ initial, commit });
  fireEvent.click(screen.getByRole("button", { name: "Add lyrics" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), { target: { value: "Car-ol" } });
  fireEvent.click(screen.getByText("Apply lyrics"));
  fireEvent.click(screen.getByRole("button", { name: /·ol/ }));
  const percent = () => screen.getByRole("spinbutton", { name: "Start within note (%)" }) as HTMLInputElement;
  const move = (value: string) => {
    fireEvent.change(percent(), { target: { value } });
    fireEvent.blur(percent());
  };
  move("0.38");
  expect(percent().value).toBe("0");
  move("10");
  expect(percent().value).toBe("10");
  move("0.38");
  expect(percent().value).toBe("0");
  const last = commit.mock.calls[commit.mock.calls.length - 1][0] as ScorePadState;
  expect(last.notes).toEqual(initial);
  expect(last.vocals!.words[0].syllables.map(s => s.noteIds)).toEqual([["root"], ["second"]]);
});

it("edits lyrics in place beside the pencil and restores the saved line on Escape", () => {
  const commit = vi.fn();
  renderVocalScore({ commit });
  fireEvent.click(screen.getByText("Insert demo notes"));
  const lyrics = () => screen.getByRole("textbox", { name: "Lyrics" }) as HTMLTextAreaElement;
  const original = lyrics().value;
  fireEvent.click(screen.getByText("Apply lyrics"));
  const saved = "When the sun goes down we can sail across the sky";
  const pencil = within(screen.getByText(saved).parentElement!).getByRole("button", { name: "Edit full line" });
  expect(pencil.textContent).toBe("");
  expect(screen.queryByRole("textbox", { name: "Lyrics" })).toBeNull();
  expect(screen.queryByText("Apply lyrics")).toBeNull();
  fireEvent.click(pencil);
  const inline = lyrics();
  expect(inline.previousElementSibling?.classList.contains("singer-strip")).toBe(true);
  expect(document.activeElement).toBe(inline);
  expect(inline.value).toBe(original);
  fireEvent.change(inline, { target: { value: "" } });
  fireEvent.keyDown(inline, { key: "Escape" });
  expect(screen.getByText(saved)).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Lyrics" })).toBeNull();
  expect(commit).toHaveBeenCalledTimes(2);
});

it("uses the same pencil field for a whole line, the selection and the cursor", () => {
  const commit = vi.fn();
  renderVocalScore({ initial: [note(), { ...note("next"), startTicks: 25200 }], commit });
  const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  const input = () => screen.getByRole("textbox", { name: "Lyrics" }) as HTMLTextAreaElement;
  click("Add lyrics");
  expect(document.activeElement).toBe(input());
  fireEvent.change(input(), { target: { value: "one two" } });
  click("Apply lyrics");
  expect(screen.queryByRole("textbox", { name: "Lyrics" })).toBeNull();
  click("Edit full line");
  const field = input();
  expect(field.value).toBe("one two");
  click("From cursor");
  expect(input()).toBe(field);
  expect(field.value).toBe("");
  click("Cancel");
  click("two");
  click("Edit full line");
  click("Selected notes");
  fireEvent.change(input(), { target: { value: "three" } });
  click("Whole line");
  expect(input().value).toBe("one two");
  click("Selected notes");
  expect(input().value).toBe("three");
  fireEvent.keyDown(input(), { key: "Enter", metaKey: true });
  expect(screen.getByText("one three")).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Lyrics" })).toBeNull();
  expect(commit).toHaveBeenCalledTimes(2);
});

it("repairs the existing Score in one draft edit, recovering manual timing without reverting the note edit", () => {
  const sequencer = defaultSequencerState();
  const track = defaultScoreTrack(1, sequencer.timing);
  const { prior, current } = singerRepairFixture(track.pads[0]);
  const model = (payload: ScorePadState, revision: number): ClipArrangement => ({
    version: 13, revision, end: 16 * 20160, lanes: [{
      id: track.id, source: "score", cycleTicks: null, clips: [], instrumentId: "lead",
      definitions: [{ kind: "pattern", id: "verse", name: "Verse", revision, source: "score", payload }],
    }],
  });
  const before = model(prior, 1), after = model(current, 2);
  const history = JSON.parse(JSON.stringify(recordClipEdit(emptyClipHistory(), before, after, "Edit notes")));
  const initial = structuredClone(history);
  const commit = vi.fn();
  const binding = { id: "lead", patchId: "voice", midiChannel: track.midiChannel, level: 10, effectRoutes: [], effectSourceIds: [] };
  useAppStore.setState({
    sequencer: { ...sequencer, scoreTracks: [track], clipArrangement: after, clipHistory: history },
    sequencerInstruments: [binding],
    patches: [{ id: "voice", name: "Voice", description: "", is_template: false, always_on: false, has_singer: true,
      instrument_type: "melody", audio_inlet_names: [], audio_outlet_names: [], schema_version: 1, updated_at: "" }],
    clipEditingKey: "edit",
    clipDrafts: { edit: { target: { laneId: track.id, clipId: "clip", pass: 0, path: ["verse"] },
      definition: after.lanes[0].definitions[0], baseRevision: 2 } },
  });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  function Editor() {
    const [pad, update] = useState(current);
    return <ScoreEditor track={track} padIndex={0} pad={pad} soundingPad={-1} language="english"
      onCommit={next => { commit(next); update(next); return true; }} />;
  }
  render(<PerformanceEditorProvider><Editor /></PerformanceEditorProvider>);
  const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
  expect(button("Prepare vocals").disabled).toBe(true);
  expect(document.querySelector(".singer-strip [data-missing=true]")?.textContent).toBe("!");
  fireEvent.click(button(/G♯3 · Bar 4, beat 1 · Assign a syllable or silence/));
  fireEvent.scroll(document.querySelector(".ws-score-grid")!);
  expect(document.querySelector("[data-missing-lyric]")?.getAttribute("data-note")).toBe("final");
  fireEvent.click(button("Edit full line"));
  expect(button("Apply lyrics").disabled).toBe(false);
  expect(document.querySelector("[data-missing-lyric]")).toBeNull();
  expect(screen.getByText(/ern 76.67%/)).toBeTruthy();
  fireEvent.click(button("Cancel"));
  expect(document.querySelector("[data-missing-lyric]")?.getAttribute("data-note")).toBe("final");
  expect(commit).not.toHaveBeenCalled();
  fireEvent.click(button("Repair line"));
  expect((screen.getByRole("textbox", { name: "Lyrics" }) as HTMLTextAreaElement).value).toBe("Sun-day aft-ern-oon");
  expect(document.querySelectorAll(".singer-strip [data-missing=true]")).toHaveLength(0);
  fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), { target: { value: "Sun-day Aft-ern-oon" } });
  fireEvent.click(button("Apply lyrics"));
  expect(commit).toHaveBeenCalledTimes(1);
  const saved: ScorePadState = commit.mock.calls[0][0];
  expect(saved.notes).toEqual(current.notes);
  expect(saved.vocals?.expression).toEqual(current.vocals?.expression);
  expect(saved.vocals?.takeRevision).toBe(3);
  expect(saved.vocals?.words.flatMap(w => w.syllables.map(s => [s.noteIds, s.startPosition ?? 0]))).toEqual([
    [["first"], 0], [["first"], 3708], [["middle"], 0], [["middle"], 7667], [["final"], 0],
  ]);
  expect(readiness(saved.notes, saved.vocals!)).toBeUndefined();
  expect(button("Prepare vocals").disabled).toBe(false);
  expect(document.querySelector("[data-missing-lyric]")).toBeNull();
  expect(history).toEqual(initial);
  const next = model(saved, 3);
  const undo = replayClipEdit(recordClipEdit(history, after, next, "Repair"), next, false);
  expect(undo.model).toEqual(after);
  expect(replayClipEdit(undo.history, undo.model, true).model).toEqual(next);
});

it("allows more than 60% while reserving the overview, divider and minimum height", () => {
  expect(maxDockHeight(1000, 245, 12)).toBe(743);
  expect(maxDockHeight(1000, 312, 24)).toBe(664);
  expect(maxDockHeight(390, 245, 12)).toBe(180);
});

it("resizes the independent vocal pane without losing the lyric draft or editing the Score", () => {
  const commit = vi.fn();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
  renderVocalScore({ initial: [note()], commit });
  const open = () => fireEvent.click(screen.getByRole("button", { name: /Show vocal editor/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add lyrics" }));
  const input = () => screen.getByRole("textbox", { name: "Lyrics" }) as HTMLTextAreaElement;
  fireEvent.change(input(), { target: { value: "one two" } });
  const split = () => screen.getByRole("separator", { name: "Resize piano roll and vocals" });
  const press = (key: string) => fireEvent.keyDown(split(), { key });
  press("End");
  expect(split().getAttribute("aria-valuenow")).toBe("592");
  press("Home");
  press("ArrowUp");
  expect(split().getAttribute("aria-valuenow")).toBe("106");
  fireEvent.click(screen.getByRole("button", { name: /▾ Vocals/ }));
  expect(screen.queryByRole("separator")).toBeNull();
  open();
  expect(split().getAttribute("aria-valuenow")).toBe("106");
  expect(input().value).toBe("one two");
  expect(commit).not.toHaveBeenCalled();
});

it("edits a single sparse phrase across multiple notes, preserving accents on reset", () => {
  const commit = vi.fn();
  const initial = ["a", "b", "c", "d"].map((id, i) => ({ ...note(id, 73 + i), startTicks: i * 20160 }));
  renderVocalScore({ initial, commit });
  const latest = () => (commit.mock.calls[commit.mock.calls.length - 1][0] as ScorePadState).vocals!;
  const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
  click("Add lyrics");
  fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), { target: { value: "one two three four" } });
  click("Apply lyrics");
  click("Dynamics (dB)");
  const field = (name: string) => screen.getByRole("spinbutton", { name }) as HTMLInputElement;
  fireEvent.change(field("Dynamics (dB)"), { target: { value: "2" } });
  click("Add point");
  const accents = latest().expression;
  click(/Phrase · 4/);
  const chart = () => document.querySelector(".ws-score-grid svg.singer-curve")!;
  const phrase = () => chart().querySelector("[data-vocal-phrase] rect")!;
  expect(phrase().getAttribute("width")).toBe("256");
  const move = (target: Element, start: number, end: number, y: number) => {
    fireEvent.pointerDown(target, { button: 0, clientX: start, clientY: y });
    for (let x = start; x <= end; x++) fireEvent.pointerMove(chart(), { clientX: x, clientY: y });
    fireEvent.pointerUp(chart(), { clientX: end, clientY: y });
  };
  const grid = document.querySelector(".ws-score-grid")!;
  // Centre the phrase (halfway between MIDI 73 and 76) at y=167.
  fireEvent.scroll(grid, { target: { scrollTop: 1107 } });
  move(phrase(), 0, 0, 218);
  move(phrase(), 48, 128, 150);
  move(phrase(), 256, 256, 218);
  expect(commit).toHaveBeenCalledTimes(5);
  expect(latest().phraseExpression).toEqual([{
    noteIds: ["a", "b", "c", "d"], control: "dynamicsDb", points: [[0, -12], [5000, 4], [10000, -12]],
  }]);
  expect(chart().querySelectorAll(".singer-combined")).toHaveLength(1);
  expect(chart().querySelectorAll("[data-reference-phrase]")).toHaveLength(0);
  expect(chart().querySelectorAll('[data-reference-note="dynamicsDb"]')).toHaveLength(1);
  expect(chart().querySelectorAll("[data-point]")).toHaveLength(3);
  const handle = () => chart().querySelector('[data-point="1"]')!;
  expect(handle().getAttribute("cy")).toBe("150");
  fireEvent.scroll(grid, { target: { scrollTop: 1138 } });
  expect(handle().getAttribute("cy")).toBe("119");
  expect(commit).toHaveBeenCalledTimes(5);
  move(handle(), 128, 224, 119);
  expect(latest().phraseExpression![0].points[1]).toEqual([8750, 4]);
  move(handle(), 224, 224, 119);
  expect(field("Position (%)").value).toBe("87.5");
  fireEvent.change(field("Position (%)"), { target: { value: "32" } });
  click("Update point");
  expect(latest().phraseExpression![0].points[1]).toEqual([3200, 4]);
  click("Note");
  expect(chart().querySelectorAll("[data-point]")).toHaveLength(1);
  expect(chart().querySelectorAll(".singer-combined")).toHaveLength(4);
  click(/Phrase · 4/);
  click("Vibrato");
  expect(phrase()).toBeNull();
  const reference = chart().querySelector('[data-reference-phrase="dynamicsDb"]')!;
  expect(reference.parentElement?.getAttribute("pointer-events")).toBe("none");
  expect(reference.getAttribute("points")?.split(" ").length).toBeGreaterThan(3);
  expect(chart().querySelectorAll("[data-point]")).toHaveLength(0);
  expect(chart().querySelectorAll('[data-reference-note="dynamicsDb"]')).toHaveLength(1);
  click("Dynamics (dB)");
  fireEvent.contextMenu(handle());
  expect(latest().phraseExpression![0].points).toHaveLength(2);
  click("Reset phrase");
  expect(latest().phraseExpression).toBeUndefined();
  expect(latest().expression).toEqual(accents);
  expect(commit.mock.calls[commit.mock.calls.length - 1][0].notes).toEqual(initial);
});

it("edits sparse expression in the piano roll across shared syllables and commits once without changing their timing", () => {
  const commit = vi.fn();
  const initial = [note(), { ...note("last", 76), startTicks: 25200 }];
  renderVocalScore({ initial, commit });
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  fireEvent.click(button("Add lyrics"));
  fireEvent.change(screen.getByRole("textbox", { name: "Lyrics" }), { target: { value: "la-di da" } });
  expect((button("Expression") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button("Apply lyrics"));
  const latest = () => commit.mock.calls[commit.mock.calls.length - 1][0] as ScorePadState;
  const words = structuredClone(latest().vocals!.words);
  expect(words[0].syllables[1].startPosition).toBe(5000);
  const chart = () => document.querySelector(".ws-score-grid svg.singer-curve")!;
  const area = (id: string) => document.querySelector(`[data-vocal-note="${id}"] rect`)!;
  fireEvent.click(button("Pitch (ct)"));
  expect(area("root").getAttribute("x")).toBe("16");
  expect(area("last").getAttribute("x")).toBe("80");
  expect(chart().getAttribute("height")).toBe("334");
  const begin = () => {
    fireEvent.pointerDown(area("root"), { button: 0, clientX: 32, clientY: 110 });
    for (let x = 33; x <= 63; x++) fireEvent.pointerMove(chart(), { clientX: x, clientY: 86 });
  };
  begin();
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.pointerUp(chart(), { clientX: 64, clientY: 62 });
  begin();
  fireEvent.pointerCancel(chart());
  begin();
  expect(commit).toHaveBeenCalledTimes(1);
  fireEvent.pointerUp(chart(), { clientX: 64, clientY: 62 });
  expect(commit).toHaveBeenCalledTimes(2);
  expect(latest().vocals?.expression).toEqual([{ noteId: "root", pitchCents: [[7500, 100]] }]);
  const place = (x: number, y: number) => {
    fireEvent.pointerDown(area("root"), { button: 0, clientX: x, clientY: y });
    fireEvent.pointerUp(chart(), { clientX: x, clientY: y });
  };
  place(32, 110);
  place(48, 86);
  expect(latest().vocals?.expression).toEqual([{ noteId: "root", splines: ["pitchCents"],
    pitchCents: [[2500, -100], [5000, 0], [7500, 100]] }]);
  const point = () => chart().querySelector('[data-point="1"]')!;
  fireEvent.pointerDown(point(), { button: 0, clientX: 48, clientY: 86 });
  fireEvent.pointerUp(chart(), { clientX: 56, clientY: 74 });
  expect(latest().vocals?.expression?.[0].pitchCents?.[1]).toEqual([6250, 50]);
  fireEvent.contextMenu(point());
  expect(latest().vocals?.expression?.[0].pitchCents).toEqual([[2500, -100], [7500, 100]]);
  fireEvent.click(button("Vibrato"));
  const grid = document.querySelector(".ws-score-grid")!;
  fireEvent.scroll(grid, { target: { scrollTop: 1071 } });
  fireEvent.pointerDown(area("last"), { button: 0, clientX: 96, clientY: 14 });
  fireEvent.pointerUp(chart(), { clientX: 96, clientY: 14 });
  expect(latest().vocals?.expression?.[1]).toEqual({ noteId: "last", vibrato: { delay: 2500, rateHz: 5, depthCents: 100 } });
  const last = (selector: string) => chart().querySelector(`[data-vocal-note="last"] ${selector}`)!;
  const waveStart = () => last("polyline").getAttribute("points")!.split(" ")[0];
  expect(waveStart()).toBe("80,167");
  expect(last("circle").getAttribute("cy")).toBe("14");
  fireEvent.scroll(grid, { target: { scrollTop: 1047 } });
  expect(waveStart()).toBe("80,191");
  expect(last("circle").getAttribute("cy")).toBe("38");
  fireEvent.change(screen.getByRole("spinbutton", { name: "Rate (Hz)" }), { target: { value: "6.5" } });
  fireEvent.click(button("Apply vibrato"));
  expect(latest().vocals?.expression?.[1].vibrato?.rateHz).toBe(6.5);
  fireEvent.click(button("Dynamics (dB)"));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Dynamics (dB)" }), { target: { value: "-7" } });
  fireEvent.click(button("Add point"));
  expect(latest().vocals?.expression?.[1].dynamicsDb).toEqual([[5000, -7]]);
  expect(last("circle").getAttribute("cy")).toBe("220.75");
  const background = (key: string) => chart().querySelector(`[data-reference-note="${key}"]`)!;
  expect(chart().querySelectorAll("[data-reference-note]")).toHaveLength(2);
  expect(background("vibrato").getAttribute("stroke")).toBe("#fbbf24");
  expect(background("pitchCents").getAttribute("stroke")).toBe("#5eead4");
  expect(background("pitchCents").getAttribute("points")).toContain("16,263");
  expect(chart().querySelectorAll("[data-point]")).toHaveLength(1);
  const scaleY = () => Number(last(".singer-scale").getAttribute("y"));
  const beforeScroll = scaleY();
  fireEvent.scroll(grid, { target: { scrollTop: 1095 } });
  expect(last("circle").getAttribute("cy")).toBe("172.75");
  expect(last(".singer-hit").getAttribute("y")).toBe("87");
  expect(scaleY()).toBe(beforeScroll - 48);
  expect(background("pitchCents").getAttribute("points")).toContain("16,215");
  expect(background("vibrato").getAttribute("points")?.split(" ")[0]).toBe("80,143");
  fireEvent.pointerDown(area("last"), { button: 0, clientX: 85, clientY: 105 });
  for (let x = 86; x < 96; x++) fireEvent.pointerMove(chart(), { clientX: x, clientY: x + 20 });
  fireEvent.pointerUp(chart(), { clientX: 96, clientY: 194 });
  expect(latest().vocals?.expression?.[1].dynamicsDb).toEqual([[2500, -12], [5000, -7]]);
  const oldCount = commit.mock.calls.length;
  fireEvent.pointerDown(point(), { button: 0, clientX: 112, clientY: 173 });
  fireEvent.pointerUp(chart(), { clientX: 113, clientY: 174 });
  expect(commit.mock.calls).toHaveLength(oldCount);
  const field = screen.getByRole("spinbutton", { name: "Dynamics (dB)" }) as HTMLInputElement;
  expect(field.value).toBe("-7");
  fireEvent.change(field, { target: { value: "-5.5" } });
  fireEvent.click(button("Update point"));
  expect(latest().vocals?.expression?.[1].dynamicsDb).toEqual([[2500, -12], [5000, -5.5]]);
  fireEvent.click(within(screen.getByRole("region", { name: "Expression" })).getByRole("button", { name: "Reset to automatic" }));
  expect(latest().vocals?.expression?.[1]).toEqual({ noteId: "last", vibrato: { delay: 2500, rateHz: 6.5, depthCents: 100 } });
  expect(latest().notes).toEqual(initial);
  expect(latest().vocals?.words).toEqual(words);
  fireEvent.click(button("Expression"));
  expect(chart()).toBeNull();
  fireEvent.click(button("Expression"));
  expect(button("Dynamics (dB)").getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(button("Draw"));
  expect(chart()).toBeNull();
  drag(svg(), 200, 86, 240);
  expect(latest().notes).toHaveLength(3);
});

function harmonyTrack() {
  vi.stubEnv("VITE_SINGER_AUTHORING","1");
  const state=useAppStore.getState(),track=defaultScoreTrack(1,state.sequencer.timing);
  track.midiChannel=3;
  const voice={bankId:"Test",version:"1",digest:"a".repeat(64),adapterRevision:"v1"};
  useAppStore.setState({
    sequencer:{...state.sequencer,scoreTracks:[track]},
    sequencerInstruments:[{id:"lead",patchId:"voice",midiChannel:3,level:10,effectRoutes:[],effectSourceIds:[],
      singer:{version:1,count:2,voices:[voice],harmony:{version:1,method:"diatonic",parts:[{interval:0,levelDb:0},{interval:2,levelDb:-3}]}}}],
    patches:[{id:"voice",name:"Singer",description:"",is_template:false,always_on:false,has_singer:true,
      instrument_type:"melody",audio_inlet_names:[],audio_outlet_names:[],schema_version:1,updated_at:""}]
  });
  return track;
}

it("starts the piano chord inside the click and keeps its subdivisions across transport updates", async () => {
  const track = harmonyTrack();
  const previewNote = previewMock();
  const span = {noteId:"root", phrase:0, start:[0,1], segmentId:"whole", manual:false, locked:false, warnings:[]};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (!url.endsWith("/harmony/preview")) return new Response('{"voices":[]}');
    return new Response(JSON.stringify({
      revision: JSON.parse(String(init.body)).revision, provisional:false,
      parts: ["part-0","part-1"].map(partId => ({partId, members:[partId+"-0"], banks:["Test"]})),
      spans: [
        {...span, partId:"part-0", pitch:74},
        {...span, partId:"part-1", pitch:76, segmentId:"a", end:[1,2]},
        {...span, partId:"part-1", pitch:77, segmentId:"b", start:[1,2]},
      ],
    }));
  }));
  const pad = {...track.pads[0], notes:[note()]};
  const editor = () => <ScoreTransportContext.Provider value={{previewNote, play:vi.fn(), queue:vi.fn()}}>
    <PerformanceEditorProvider><ScoreEditor track={track} padIndex={0} language="english" soundingPad={-1}
      pad={pad} onCommit={() => true}/></PerformanceEditorProvider>
  </ScoreTransportContext.Provider>;
  const view = render(editor());
  const button = (name:string) => screen.getByRole("button", {name});
  fireEvent.click(button("Harmony"));
  await screen.findByRole("button", {name:/Part 2 · E5/});
  const pitches = () => previewNote.mock.calls.map(([n]) => "trackId" in n && n.piano && n.pitch);
  vi.useFakeTimers();
  try {
    fireEvent.click(button("Piano · phrase"));
    expect(pitches()).toEqual([74,76]);
    view.rerender(editor());
    expect(previewNote.mock.results[0].value).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(30000 / useAppStore.getState().sequencer.timing.tempoBPM + 1));
    expect(pitches()).toEqual([74,76,77]);
    fireEvent.click(button("Stop piano"));
    for (const result of previewNote.mock.results) expect(result.value).toHaveBeenCalledOnce();
    fireEvent.click(button("Mute piano part Melody"));
    fireEvent.click(button("Piano · phrase"));
    fireEvent.click(button("Stop piano"));
    act(() => vi.advanceTimersByTime(2000));
    expect(pitches()).toEqual([74,76,77,76]);
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a generated line out of melody selection and commits a single independent split",async()=>{
  const track=harmonyTrack();
  const release=vi.fn(),previewNote=vi.fn(()=>release),commit=vi.fn();
  const response=(revision:number,pitch:number)=>new Response(JSON.stringify({revision,provisional:false,
    parts:[{partId:"part-0",banks:["Test"]},{partId:"part-1",banks:["Test"]}],
    spans:[{noteId:"root",partId:"part-1",pitch,segmentId:"whole",start:[0,1],manual:false,locked:false,phrase:0,warnings:[]}]}));
  let late:((r:Response)=>void)|undefined;
  let signal:AbortSignal|undefined;
  vi.stubGlobal("fetch",vi.fn(async (url:string,init:RequestInit)=>{
    if(!url.endsWith("/harmony/preview"))return new Response('{"voices":[]}');
    const {revision}=JSON.parse(String(init.body));
    if(revision===1){
      signal=init.signal!;
      return new Promise<Response>(resolve=>{late=resolve});
    }
    return response(revision,76);
  }));
  function SingerScore(){
    const [pad,setPad]=useState({...track.pads[0],notes:[note()]});
    return <ScoreTransportContext.Provider value={{previewNote,play:vi.fn(),queue:vi.fn()}}>
      <ScoreEditor track={track} padIndex={0} language="english" soundingPad={-1} pad={pad}
        onCommit={next=>{commit(next);setPad(next);return true}}/>
    </ScoreTransportContext.Provider>
  }
  render(<PerformanceEditorProvider><SingerScore/></PerformanceEditorProvider>);
  fireEvent.click(screen.getByRole("button",{name:"Harmony"}));
  await act(()=>new Promise<void>(r=>setTimeout(r,190)));
  fireEvent.click(screen.getByRole("button",{name:"Regenerate"}));
  const upper=await screen.findByRole("button",{name:/Part 2 · E5/});
  expect(signal?.aborted).toBe(true);
  await act(async()=>{late?.(response(1,75))});
  expect(upper.isConnected).toBe(true);
  expect(commit).not.toHaveBeenCalled();
  fireEvent.pointerDown(upper,{button:0,pointerId:1,clientX:99,clientY:59});
  fireEvent.pointerUp(upper,{pointerId:1});
  expect(previewNote).toHaveBeenCalledWith(expect.objectContaining({piano:true,pitch:76}),expect.any(Function));
  fireEvent.keyDown(upper,{key:"Delete"});
  expect(commit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Split 3"}));
  expect(commit).toHaveBeenCalledTimes(1);
  const edited=commit.mock.calls[0][0] as ScorePadState;
  expect(edited.notes).toEqual([note()]);
  const record=edited.vocals?.harmonyEdits?.edits[0];
  expect(record && "segments" in record && record.segments.map(s=>s.start)).toEqual([[0,1],[1,3],[2,3]]);
  // Begin again with the inherited preview. A locked or edited shared pitch must
  // never be addressed by the individual action.
  fireEvent.click(screen.getByRole("button",{name:"Individual singers Part 2"}));
  fireEvent.click(screen.getByRole("button",{name:"Part 2 · Singer 1"}));
  const member=await screen.findByRole("button",{name:/Part 2 · Singer 1 · E5/});
  fireEvent.pointerDown(member,{button:0,pointerId:2});
  fireEvent.pointerUp(member,{pointerId:2});
  fireEvent.keyDown(member,{key:"ArrowUp"});
  const individual=commit.mock.calls[1][0] as ScorePadState;
  expect(individual.vocals?.harmonyEdits).toMatchObject({version:2,edits:[record,{
    target:{kind:"member",partId:"part-1",memberId:"part-1-0"},noteId:"root",overrides:[{segmentId:"whole",pitch:77}]
  }]});
  expect(release).toHaveBeenCalled();
});

it("keeps the third pitch until Regenerate succeeds and retains the corrected fourth pitch", async () => {
  const track = harmonyTrack();
  const commit = vi.fn();
  let fail = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (!url.endsWith("/harmony/preview")) return new Response('{"voices":[]}');
    const {revision, track: source} = JSON.parse(String(init.body));
    const segments = source.pads[0].vocals.harmonyEdits.edits[0].segments;
    if (fail) return new Response('{"detail":"missing_reference"}', {status: 422});
    return new Response(JSON.stringify({
      revision, provisional: false,
      parts: [{partId:"part-0",banks:["Test"]},{partId:"part-1",banks:["Test"]}],
      spans: segments.map((s: {id:string; start:number[]; pitch?:number; generatedPitch?:number}, i:number) => ({
        noteId:"root", partId:"part-1", segmentId:s.id, start:s.start, end:segments[i+1]?.start ?? [1,1],
        pitch:s.pitch ?? s.generatedPitch ?? (segments[3].pitch === 73 ? 75 : 77),
        manual:s.pitch !== undefined, locked:false, phrase:0, warnings:[],
      })),
    }));
  }));
  function SingerScore() {
    const [pad, setPad] = useState<ScorePadState>({
      ...track.pads[0], notes:[note()],
      vocals:{version:1, language:"en", words:[], harmonyEdits:{version:1, lineupId:"lead", edits:[{
        noteId:"root",target:{kind:"part",partId:"part-1"},segments:[
          {id:"a",start:[0,1],pitch:77},{id:"b",start:[1,4],pitch:75},
          {id:"c",start:[1,2]},{id:"d",start:[3,4],pitch:73},
        ],
      }]}},
    });
    return <ScoreEditor track={track} padIndex={0} language="english" soundingPad={-1} pad={pad}
      onCommit={next=>{commit(next);setPad(next);return true}}/>;
  }
  render(<PerformanceEditorProvider><SingerScore/></PerformanceEditorProvider>);
  const button = (name:string) => screen.getByRole("button", {name});
  fireEvent.click(button("Harmony"));
  const last = await screen.findByRole("button",{name:"Part 2 · C♯5 · Edited"});
  fireEvent.pointerDown(last,{button:0,pointerId:1});
  fireEvent.pointerUp(last,{pointerId:1});
  const midi = screen.getByRole("spinbutton",{name:"MIDI"});
  fireEvent.change(midi,{target:{value:"77"}});
  fireEvent.blur(midi);
  await screen.findByRole("button",{name:"Part 2 · D♯5 · Automatic"});
  expect(commit).toHaveBeenCalledTimes(1);
  fail = true;
  await act(async () => fireEvent.click(button("Regenerate")));
  expect(commit).toHaveBeenCalledTimes(1);
  fail = false;
  fireEvent.click(button("Regenerate"));
  await screen.findByRole("button",{name:"Part 2 · F5 · Automatic"});
  expect(commit).toHaveBeenCalledTimes(2);
  expect(commit.mock.calls[1][0].vocals.harmonyEdits.edits[0].segments).toEqual([
    {id:"a",start:[0,1],pitch:77},{id:"b",start:[1,4],pitch:75},
    {id:"c",start:[1,2],generatedPitch:77},{id:"d",start:[3,4],pitch:77},
  ]);
});
