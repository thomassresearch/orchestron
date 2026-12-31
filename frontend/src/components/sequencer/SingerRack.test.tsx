// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { useSingerWait } from "../../lib/singerWait";
import { SingerRack, SingerWait } from "./SingerRack";
import { PerformanceEditorProvider } from "./PerformanceEditorState";
import WorkspaceShell from "./WorkspaceShell";
import { neuralPasses, sizeChange } from "../../lib/singerChoir";
import type { SequencerInstrumentBinding } from "../../types";

const pins = ["a", "b"].map((c) => ({ bankId: c, version: "1", digest: c.repeat(64), adapterRevision: "test" }));
const initial = useAppStore.getState();
afterEach(() => {
  cleanup();
  useSingerWait.setState({ current: undefined });
  useAppStore.setState(initial, true);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("shows Singer settings only in the Arrange panel opened from Instrument controls", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const voices = [{ ...pins[0], languages: { en: "test" } }];
  const fetch = vi.fn(async () => new Response(JSON.stringify({ voices })));
  vi.stubGlobal("fetch", fetch);
  useAppStore.setState({
    patches: [{
      id: "p", name: "Solo Singer", has_singer: true, description: "", is_template: false, always_on: false,
      instrument_type: "melody", audio_inlet_names: [], audio_outlet_names: [], schema_version: 1, updated_at: "",
    }],
    sequencerInstruments: [{ id: "v", patchId: "p", midiChannel: 1, level: 10, effectSourceIds: [], effectRoutes: [] }],
  });
  render(
    <PerformanceEditorProvider>
      <WorkspaceShell view="arrange" language="english" navigate={vi.fn()} onSeek={vi.fn()} onTempo={vi.fn()}
        name="" midi="" session="" error={null} project={null} save={null} engine={null} transport={null} keyboard={null}>
        Timeline
      </WorkspaceShell>
    </PerformanceEditorProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Compact rack" }));
  fireEvent.click(screen.getByRole("button", { name: /Solo Singer/ }));
  const count = { name: "Number of singers" };
  expect(screen.queryByRole("slider", count)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Instrument controls" }));
  const panel = within(screen.getByRole("region", { name: "Instrument controls" }));
  expect(screen.getByRole("slider", count)).toBe(panel.getByRole("slider", count));
  await panel.findByRole("option", { name: "a 1 · EN" });
  fireEvent.click(panel.getByRole("button", { name: /Close|Back to overview/ }));
  expect(screen.queryByRole("slider", count)).toBeNull();
});

it("commits a section size once on release and pins the ordered roster", async () => {
  const binding = {
    id: "v",
    patchId: "p",
    midiChannel: 1,
    singer: { version: 1, voices: pins.slice(0, 1) },
  } as SequencerInstrumentBinding;
  useAppStore.setState({ sequencerInstruments: [binding] });
  const fetch = vi.fn(
    async () => new Response(JSON.stringify({ voices: pins.map((p) => ({ ...p, languages: { en: "test" } })) })),
  );
  vi.stubGlobal("fetch", fetch);
  function Rack() {
    const item = useAppStore((s) => s.sequencerInstruments[0]);
    return <SingerRack binding={item} running={false} language="english" />;
  }
  render(<Rack />);
  const current = () => useAppStore.getState().sequencerInstruments[0].singer!;
  const slider = screen.getByRole("slider", { name: "Number of singers" });
  fireEvent.change(slider, { target: { value: "32" } });
  expect(current().count).toBeUndefined();
  fireEvent.change(slider, { target: { value: "8" } });
  expect(current().count).toBeUndefined();
  fireEvent.pointerUp(slider);
  expect(current()).toMatchObject({ count: 8, mode: "hybrid" });
  expect(neuralPasses(current())).toBe(4);
  fireEvent.click(await screen.findByText(/Add voice/));
  expect(current().voices).toEqual(pins);
  fireEvent.change(screen.getByRole("combobox", { name: "Choir mode" }), { target: { value: "doubled" } });
  expect(neuralPasses(current())).toBe(2);
  fireEvent.click(screen.getByLabelText("Move earlier"));
  expect(current().voices[0]).toEqual(pins[1]);
  expect(neuralPasses(sizeChange(current(), 1))).toBe(1);
  fireEvent.change(screen.getByRole("combobox", { name: "Choir mode" }), { target: { value: "independent" } });
  expect(neuralPasses(current())).toBe(8);
  fireEvent.click(screen.getByText(/Reshuffle/));
  expect(current().seed).toBe(1);
  fireEvent.click(screen.getByText("Singer priority"));
  fireEvent.click(screen.getAllByRole("button",{name:"Keep first"})[3]);
  expect(current().harmony?.parts[0].memberOrder?.[0]).toBe("part-0-3");
  expect(current().harmony?.parts[0].memberIds?.[0]).toBe("part-0-0");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps a reader build offline and preserves the original roster", () => {
  vi.stubEnv("VITE_SINGER_AUTHORING", "0");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const binding = {
    id: "v",
    patchId: "p",
    midiChannel: 1,
    singer: { version: 1, voices: pins, count: 8 },
  } as SequencerInstrumentBinding;
  render(<SingerRack binding={binding} running={false} language="english" />);
  expect(screen.getByText(/Singer playback only/)).toBeTruthy();
  expect(screen.queryByRole("slider")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(binding.singer?.voices).toEqual(pins);
});

it("shows a localized playback progress bar only for the active session", () => {
  const job = { session: "active", request: Symbol(), done: 0, total: 0 };
  useAppStore.setState({ activeSessionId: "other" });
  useSingerWait.setState({ current: job });
  const { rerender } = render(<SingerWait language="english" />);
  expect(screen.queryByRole("progressbar")).toBeNull();

  act(() => useAppStore.setState({ activeSessionId: "active" }));
  const bar = screen.getByRole("progressbar", { name: "Rendering vocals" }) as HTMLProgressElement;
  expect(bar.hasAttribute("value")).toBe(false);
  expect(screen.getByRole("status").textContent).toContain("Playback will start");
  act(() => useSingerWait.setState({ current: { ...job, done: 3, total: 8 } }));
  expect(bar.value).toBe(3);
  expect(bar.max).toBe(8);
  expect(screen.getByText("3 / 8")).toBeTruthy();
  rerender(<SingerWait language="german" />);
  expect(screen.getByRole("progressbar", { name: "Gesang wird gerendert" })).toBe(bar);
  act(() => useSingerWait.setState({ current: undefined }));
  expect(screen.queryByRole("status")).toBeNull();
});

it("raises the minimum atomically and keeps assignments through reordering and deliberate removal", async () => {
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(JSON.stringify({ voices: pins.map((p) => ({ ...p, languages: { en: "test" } })) })),
  );
  useAppStore.setState({
    sequencerInstruments: [
      {
        id: "v",
        patchId: "p",
        midiChannel: 1,
        singer: { version: 1, voices: pins },
      } as SequencerInstrumentBinding,
    ],
  });
  function Rack() {
    const binding = useAppStore((s) => s.sequencerInstruments[0]);
    return <SingerRack binding={binding} running={false} language="english" />;
  }
  render(<Rack />);
  const current = () => useAppStore.getState().sequencerInstruments[0].singer!;
  const select = (control: HTMLElement, value: string) => fireEvent.change(control, { target: { value } });
  await screen.findAllByRole("option", { name: "a 1 · EN" });
  select(screen.getByRole("combobox", { name: "Harmony" }), "threePart");
  expect(current()).toMatchObject({ count: 3, mode: "hybrid" });
  const upper = within(screen.getByRole("group", { name: "Part 2" }));
  select(upper.getByRole("combobox", { name: "Voice" }), pins[1].digest);
  select(upper.getByRole("combobox", { name: "Interval" }), "3");
  expect(current().harmony?.parts[1]).toMatchObject({ voiceDigest: pins[1].digest, interval: 3 });
  fireEvent.click(screen.getByLabelText("Move earlier"));
  expect(current().harmony?.parts[1].voiceDigest).toBe(pins[1].digest);
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", confirm);
  fireEvent.click(screen.getAllByLabelText("Remove voice")[0]);
  expect(current().voices).toHaveLength(2);
  fireEvent.click(screen.getAllByLabelText("Remove voice")[0]);
  expect(current().harmony?.parts[1].voiceDigest).toBeUndefined();
  select(screen.getByRole("combobox", { name: "Scale" }), "custom");
  select(screen.getByRole("combobox", { name: "Root" }), "D");
  select(screen.getByRole("combobox", { name: "Scale mode" }), "dorian");
  expect(current().harmony?.scale).toEqual({ root: "D", mode: "dorian" });
  const level = upper.getByRole("slider", { name: "Level" });
  fireEvent.change(level, { target: { value: "-7.5" } });
  expect(current().harmony?.parts[1].levelDb).toBe(-3);
  fireEvent.pointerUp(level);
  expect(current().harmony?.parts[1].levelDb).toBe(-7.5);
  fireEvent.click(screen.getByText(/Add harmony part/));
  expect(current().count).toBe(4);
  select(screen.getByRole("combobox", { name: "Harmony" }), "unison");
  expect(current().harmony?.enabledPartIds).toEqual(["part-0"]);
  expect(current().harmony?.parts).toHaveLength(4);
});

it("retains a missing reference, reconnects on restoration and accepts a deliberate replacement", async () => {
  const { defaultScoreTrack } = await import("../../lib/scoreSequencer");
  const { guidePayload } = await import("../../lib/singerReference");
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ voices: [] })));
  const base = initial.sequencer;
  const source = { ...defaultScoreTrack(3, base.timing), name: "Bass" };
  source.pads[1].notes = [{ id: "note", pitch: 48, startTicks: 0, durationTicks: 20160, velocity: 100 }];
  const binding = {
    id: "v",
    patchId: "p",
    midiChannel: 1,
    singer: { version: 1, voices: pins },
  } as SequencerInstrumentBinding;
  useAppStore.setState({ sequencerInstruments: [binding], sequencer: { ...base, scoreTracks: [source] } });
  function Rack() {
    const item = useAppStore((s) => s.sequencerInstruments[0]);
    return <SingerRack binding={item} running={false} language="english" />;
  }
  render(<Rack />);
  const select = (name: string, value: string) =>
    fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });
  const current = () => useAppStore.getState().sequencerInstruments[0].singer!.harmony!;
  const update = (tracks: typeof base.scoreTracks) =>
    act(() => useAppStore.setState({ sequencer: { ...base, scoreTracks: tracks } }));
  select("Harmony", "thirdUp");
  select("Reference track", "score:" + source.id);
  expect(current().reference?.padIndex).toBe(1);
  expect(screen.getByRole("option", { name: "#1 · No playable notes" })).toBeTruthy();
  select("Reference pattern", "pad:0");
  expect(screen.getByRole("alert").textContent).toMatch(/Add a playable note/);
  select("Reference pattern", "pad:1");
  select("Voice leading", "smooth");
  select("Harmony", "triad");
  const expected = { trackId: source.id, kind: "score", padIndex: 1, interpretation: "bass" };
  expect(current()).toMatchObject({ voiceLeading: "smooth", reference: expected });
  const payload = () => guidePayload(useAppStore.getState().sequencer, [binding], "v", current().reference!);
  expect(payload()?.reference_score?.pads[0].notes[0].pitch).toBe(48);
  const edited = structuredClone(source);
  edited.pads[1].notes[0].pitch = 52;
  update([{ ...edited, name: "Renamed" }]);
  expect(payload()?.reference_score?.pads[0].notes[0].pitch).toBe(52);
  update([{ ...edited, id: "other" }]);
  expect(payload()).toBeNull();
  expect(screen.getByRole("alert").textContent).toMatch(/Reference missing/);
  expect(current().reference).toEqual(expected);
  update([source]);
  expect(screen.queryByRole("alert")).toBeNull();
  update([]);
  select("Reference track", "");
  expect(current().reference).toBeUndefined();
  expect(current().voiceLeading).toBe("smooth");
});

it("skips silent Score definitions on track selection and keeps the chosen pattern when cleared", async () => {
  const { defaultScoreTrack } = await import("../../lib/scoreSequencer");
  const { ReferenceControls } = await import("./SingerReference");
  const { vocalCopy } = await import("./vocalCopy");
  const base = initial.sequencer;
  const source = defaultScoreTrack(2, base.timing);
  const note = { id: "a", pitch: 43, startTicks: 60480, durationTicks: 5040, velocity: 80 };
  const pattern = (id: string, notes: typeof note[]) => ({
    kind: "pattern" as const, source: "score" as const, name: id, id, revision: 1,
    payload: { ...source.pads[0], lengthBeats: 4, notes },
  });
  const silent = [pattern("#1", []), pattern("Muted note", [{ ...note, velocity: 0 }]),
    pattern("Too late", [{ ...note, startTicks: 80640 }])];
  const changeNotes = (notes: typeof note[]) => act(() => {
    useAppStore.setState({ sequencer: { ...base, scoreTracks: [source], clipArrangement: {
      version: 13, revision: 1, end: 80640, lanes: [{
        id: source.id, source: "score", cycleTicks: null, clips: [],
        definitions: [...silent, pattern("Sparse", notes), pattern("Other", [note])],
      }],
    } } });
  });
  changeNotes([note]);
  const commit = vi.fn();
  const h = { version: 1 as const, method: "diatonic" as const, parts: [{ interval: 0, levelDb: 0 }, { interval: 2, levelDb: -3 }] };
  const props = { owner: "v", copy: vocalCopy("english"), commit };
  const { rerender } = render(<ReferenceControls {...props} h={h} />);
  fireEvent.change(screen.getByRole("combobox", { name: "Reference track" }), { target: { value: "score:" + source.id } });
  const next = commit.mock.calls[0][0];
  expect(next.reference.patternId).toBe("Sparse");
  rerender(<ReferenceControls {...props} h={next} />);
  changeNotes([]);
  expect(screen.getByRole("alert").textContent).toMatch(/Add a playable note/);
  expect(screen.getByRole("combobox", { name: "Reference pattern" })).toHaveProperty("value", "pattern:Sparse");
  changeNotes([note]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(commit).toHaveBeenCalledTimes(1);
});
