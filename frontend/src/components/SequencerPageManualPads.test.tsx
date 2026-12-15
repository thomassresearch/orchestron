// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../backend/tests/fixtures/performances/device_names.json";
import { mergedSequencerState } from "../lib/mergedSequencerState";
import { useAppStore } from "../store/useAppStore";
import { INITIAL_PANEL_COLLAPSE_STATE } from "./CollapsiblePanel";
import { SequencerPage } from "./SequencerPage";

const devices = [
  { collection: "tracks", runtimeKey: "trackStateById" },
  { collection: "drummerTracks", runtimeKey: "drummerStateById" },
  { collection: "controllerSequencers", runtimeKey: "controllerStateById" }
] as const;
type Device = typeof devices[number];

function actions<T>(overrides: object = {}): T {
  return new Proxy(overrides, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as T;
}
function Page({ launch, copy, short, long }: {
  launch: (id: string, pad: number) => void;
  copy: (id: string, source: number, target: number) => void;
  short: (id: string, index: number, direction: number) => void;
  long: (id: string, index: number, direction: number) => void;
}) {
  const store = useAppStore();
  const sequencer = mergedSequencerState(store.sequencer, store.sequencerRuntime);
  return <SequencerPage collapsedPanels={INITIAL_PANEL_COLLAPSE_STATE} onPanelCollapsedChange={() => {}}
    instrumentActions={actions()} transportActions={actions()}
    melodicTrackActions={actions({ onSequencerPadPress: launch, onSequencerPadCopy: copy,
      onSequencerPadTransposeShort: short, onSequencerPadTransposeLong: long })}
    drummerTrackActions={actions({ onDrummerSequencerPadPress: launch, onDrummerSequencerPadCopy: copy })}
    controllerSequencerActions={actions({ onControllerSequencerPadPress: launch, onControllerSequencerPadCopy: copy })}
    pianoRollActions={actions()} arpeggiatorActions={actions()} performanceActions={actions()} midiControllerActions={actions()}
    data={{ guiLanguage: "english", patches: [], performances: [], instrumentBindings: [], sequencer,
      sequencerTransportSubunit: 0, currentPerformanceId: null, performanceName: "Manual pads", performanceDescription: "",
      instrumentsRunning: true, sessionState: "running", midiInputName: null, transportError: null }} />;
}
function playback(device: Device, id: string, activePad: number, queuedPad: number | null, enabled = true) {
  useAppStore.setState(state => ({ sequencerRuntime: { ...state.sequencerRuntime, isPlaying: true,
    [device.runtimeKey]: { ...state.sequencerRuntime[device.runtimeKey], [id]: { enabled, activePad, queuedPad } }
  } }));
}
function setup(device: Device, arrangement = false, enabled = true) {
  const id = useAppStore.getState().sequencer[device.collection][0].id;
  useAppStore.setState(state => ({ sequencer: { ...state.sequencer,
    [device.collection]: state.sequencer[device.collection].map(track => ({ ...track, padLoopEnabled: arrangement }))
  } }));
  playback(device, id, 0, null, enabled);
  const launch = vi.fn((trackId: string, pad: number) => {
    const playing = useAppStore.getState().sequencerRuntime[device.runtimeKey][trackId]?.activePad ?? 0;
    playback(device, trackId, playing, pad === playing ? null : pad);
  });
  const copy = vi.fn(), short = vi.fn(), long = vi.fn();
  const { container } = render(<Page launch={launch} copy={copy} short={short} long={long} />);
  const article = within(container.querySelector<HTMLElement>(`#sequencer-${id}`)!);
  const pad = (index: number) => article.getByRole("button", {
    name: device.collection === "controllerSequencers" ? new RegExp(`^Controller pattern pad #${index + 1}( |$)`) : `#${index + 1}`
  });
  return { id, launch, pad, article, copy, short, long };
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  useAppStore.setState(useAppStore.getInitialState(), true);
  useAppStore.getState().applySequencerConfigSnapshot(fixture.config);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(devices)("queues $collection pad clicks and follows the sounding pad through the boundary", device => {
  const { id, launch, pad, article } = setup(device);
  const authored = useAppStore.getState().sequencer;
  fireEvent.click(pad(1));
  expect(launch).toHaveBeenLastCalledWith(id, 1);
  expect(useAppStore.getState().sequencerEditingPads[id]).toBe(1);
  expect(pad(0).className).toContain("ring-cyan-400");
  expect(pad(1).className).toContain("outline-amber-400");
  expect(pad(1).className).not.toContain("ring-cyan-400");
  expect(article.getByRole("button", { name: "Stop" })).toBeTruthy();

  fireEvent.click(pad(2));
  expect(launch).toHaveBeenLastCalledWith(id, 2);
  expect(pad(1).className).not.toContain("outline-amber-400");
  expect(pad(2).className).toContain("outline-amber-400");
  act(() => playback(device, id, 2, null));
  expect(pad(2).className).toContain("ring-cyan-400");
  expect(pad(2).className).not.toContain("outline-amber-400");
  expect(pad(0).className).not.toContain("ring-cyan-400");
  expect(useAppStore.getState().sequencer).toBe(authored);
});

it.each(devices)("keeps $collection Arrangement pad clicks as editing selection", device => {
  const { id, launch, pad } = setup(device, true);
  fireEvent.click(pad(1));
  expect(useAppStore.getState().sequencerEditingPads[id]).toBe(1);
  expect(launch).not.toHaveBeenCalled();
});

it.each(devices)("does not launch a stopped $collection device while another device plays", device => {
  const { id, launch, pad } = setup(device, false, false);
  fireEvent.click(pad(1));
  expect(useAppStore.getState().sequencerEditingPads[id]).toBe(1);
  expect(launch).not.toHaveBeenCalled();
});

it.each(devices)("copies within one $collection device and ignores unrelated or invalid drops", device => {
  const { copy, pad, id } = setup(device);
  const items = new Map<string, string>();
  const dataTransfer = { setData: items.set.bind(items), getData: items.get.bind(items), dropEffect: "" };
  fireEvent.dragStart(pad(1), { dataTransfer });
  fireEvent.dragOver(pad(2), { dataTransfer });
  expect(dataTransfer.dropEffect).toBe("copy");
  fireEvent.drop(pad(1), { dataTransfer });
  fireEvent.drop(pad(2), { dataTransfer });
  expect(copy).toHaveBeenCalledWith(id, 1, 2);
  items.clear();
  for (const [trackId, index] of [[id, -1], [id, 8], [id, 1.5], ["other", 3]]) {
    items.set("text/plain", JSON.stringify({ trackId, padIndex: index }));
    fireEvent.drop(pad(2), { dataTransfer });
  }
  expect(copy).toHaveBeenCalledTimes(1);
});

it("supports keyboard transposition and cancels displaced pointer holds", () => {
  vi.useFakeTimers();
  const { id, article, short, long } = setup(devices[0]);
  const down = article.getByRole("button", { name: /^Transpose pattern pad #1 down / });
  const up = article.getByRole("button", { name: /^Transpose pattern pad #1 up / });
  fireEvent.keyDown(down, { key: "Enter" });
  fireEvent.keyDown(up, { key: " " });
  expect(short.mock.calls).toEqual([[id, 0, -1], [id, 0, 1]]);
  fireEvent.pointerDown(down);
  fireEvent.lostPointerCapture(down);
  fireEvent.pointerDown(up);
  act(() => vi.advanceTimersByTime(500));
  fireEvent.pointerUp(up);
  expect(long.mock.calls).toEqual([[id, 0, 1]]);
  expect(short).toHaveBeenCalledTimes(2);
});
