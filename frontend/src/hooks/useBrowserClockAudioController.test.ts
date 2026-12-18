// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { BrowserClockAudioClient } from "../lib/browserClockAudio";
import { defaultDrummerSequencerTrack, defaultSequencerTrack } from "../store/appStoreModel";
import { useAppStore } from "../store/useAppStore";
import { useBrowserClockAudioController } from "./useBrowserClockAudioController";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mount(visible = true) {
  let nextId = 0;
  const pending = new Map<number, FrameRequestCallback>();
  const frame = vi.fn((callback: FrameRequestCallback) => { pending.set(++nextId, callback); return nextId; });
  const cancel = vi.fn((id: number) => pending.delete(id));
  vi.stubGlobal("requestAnimationFrame", frame);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue(visible ? "visible" : "hidden");
  vi.spyOn(api, "getRuntimeConfig").mockImplementation(() => new Promise(() => {}));
  const read = vi.spyOn(BrowserClockAudioClient.prototype, "getPlaybackTransportSubunit").mockReturnValue(100);
  const state = useAppStore.getInitialState();
  type Input = Parameters<typeof useBrowserClockAudioController>[0];
  const input: Input = {
    applyBrowserClockTransportEventsRef: { current: vi.fn() }, applySequencerStatusRef: { current: vi.fn() },
    browserClockLatencySettings: state.browserClockLatencySettings, sequencerRuntime: state.sequencerRuntime,
    setBrowserClockLatencySettings: vi.fn(), visualUpdatesEnabled: true,
    events: [{ type: "started", session_id: "test", ts: "2026-12-01", payload: { audio_mode: "browser_clock" } }],
    sequencer: { ...state.sequencer, isPlaying: true, playhead: 0,
      tracks: [defaultSequencerTrack()], drummerTracks: [defaultDrummerSequencerTrack()] }
  };
  const view = renderHook(useBrowserClockAudioController, { initialProps: input });
  const advance = (position: number) => {
    read.mockReturnValue(position);
    expect(pending.size).toBe(1);
    const [id, action] = [...pending][0];
    pending.delete(id);
    act(() => action(0));
    expect(pending.size).toBe(1);
    return view.result.current.displayedSequencerTransportSubunit;
  };
  const show = (yes: boolean) => {
    visibility.mockReturnValue(yes ? "visible" : "hidden");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
  };
  return { view, pending, input, frame, cancel, read, advance, show };
}

it("preserves the frame loop and local step across 60 position-only updates", () => {
  const { view, input, frame, cancel, read, advance, pending } = mount();
  for (let i = 1; i <= 60; i++) {
    view.rerender({ ...input, sequencer: { ...input.sequencer, playhead: i % 16,
      tracks: input.sequencer.tracks.map(t => ({ ...t, runtimeLocalStep: i % 8 })) } });
  }
  expect(frame).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
  expect(cancel).not.toHaveBeenCalled();
  expect(advance(210)).toBe(100);
  expect(advance(2520)).toBe(2520);
  expect(advance(2750)).toBe(2520);
  expect(advance(2600)).toBe(2600);
  view.unmount();
  expect(pending.size).toBe(0);
});

it("updates local timing and pad anchors in place and drops collapsed clocks", () => {
  const { view, input, advance, cancel } = mount();
  const track = input.sequencer.tracks[0];
  const sequencer = { ...input.sequencer, tracks: [{ ...track, timing: { ...track.timing, stepsPerBeat: 8 as const, beatRateNumerator: 2 as const } }] };
  view.rerender({ ...input, sequencer });
  expect(advance(500)).toBe(500);
  expect(advance(501)).toBe(500);
  expect(advance(1260)).toBe(1260);
  const launched = { ...sequencer, tracks: [{ ...sequencer.tracks[0], runtimePadStartSubunit: 700, activePad: 2 }] };
  view.rerender({ ...input, sequencer: launched });
  expect(advance(1300)).toBe(1300);
  expect(advance(1959)).toBe(1300);
  expect(advance(1960)).toBe(1960);
  view.rerender({ ...input, sequencer: launched, melodicVisualsVisible: false, drummerVisualsVisible: false });
  expect(advance(2520)).toBe(2520);
  expect(advance(3220)).toBe(2520);
  expect(cancel).not.toHaveBeenCalled();
});

it("suspends hidden, paused and stopped playback and resumes with one fresh clock", () => {
  const { view, input, read, pending, show } = mount(false);
  expect(read).not.toHaveBeenCalled();
  expect(pending.size).toBe(0);
  show(true);
  expect(pending.size).toBe(1);
  show(false);
  expect(pending.size).toBe(0);
  read.mockReturnValue(250);
  show(true);
  expect(view.result.current.displayedSequencerTransportSubunit).toBe(250);
  view.rerender({ ...input, visualUpdatesEnabled: false });
  expect(pending.size).toBe(0);
  view.rerender(input);
  expect(pending.size).toBe(1);
  view.rerender({ ...input, sequencer: { ...input.sequencer, isPlaying: false } });
  expect(pending.size).toBe(0);
  expect(view.result.current.displayedSequencerTransportSubunit).toBe(input.sequencerRuntime.transportSubunit);
  view.rerender({ ...input, events: [] });
  expect(pending.size).toBe(0);
});
