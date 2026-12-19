// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { useAppStore } from "../../store/useAppStore";
import { useSingerWait } from "../../lib/singerWait";
import { SingerRack, SingerWait } from "./SingerRack";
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
