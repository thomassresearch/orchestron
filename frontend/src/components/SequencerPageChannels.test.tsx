// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../backend/tests/fixtures/performances/device_names.json";
import { useAppStore } from "../store/useAppStore";
import { INITIAL_PANEL_COLLAPSE_STATE } from "./CollapsiblePanel";
import { SequencerPage } from "./SequencerPage";

function actions<T>(overrides: object = {}): T {
  return new Proxy(overrides, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as T;
}
function Page({ workspace = false }: { workspace?: boolean }) {
  const { sequencer, patches, sequencerInstruments, setMidiControllerTargetChannels, setControllerSequencerTargetChannels } = useAppStore();
  return <SequencerPage performWorkspace={workspace} collapsedPanels={INITIAL_PANEL_COLLAPSE_STATE} onPanelCollapsedChange={() => {}}
    instrumentActions={actions()} transportActions={actions()} melodicTrackActions={actions()} drummerTrackActions={actions()}
    pianoRollActions={actions({ onPianoRollMidiChannelChange: useAppStore.getState().setPianoRollMidiChannel,
      onPianoRollAutoChordEnabledChange: useAppStore.getState().setPianoRollAutoChordEnabled,
      onPianoRollAutoChordSizeChange: useAppStore.getState().setPianoRollAutoChordSize })} arpeggiatorActions={actions()} performanceActions={actions()}
    midiControllerActions={actions({ onMidiControllerTargetChannelsChange: setMidiControllerTargetChannels })}
    controllerSequencerActions={actions({
      onControllerSequencerTargetChannelsChange: setControllerSequencerTargetChannels,
      onControllerSequencerModeChange: useAppStore.getState().setControllerSequencerMode,
      onControllerSequencerStepChange: useAppStore.getState().setControllerSequencerStep,
      onControllerSequencerGatePercentChange: useAppStore.getState().setControllerSequencerGatePercent,
      onControllerSequencerResetValueChange: useAppStore.getState().setControllerSequencerResetValue
    })}
    data={{ guiLanguage: "english", patches, performances: [], instrumentBindings: sequencerInstruments, sequencer,
      sequencerTransportSubunit: 0, currentPerformanceId: null, performanceName: "Channels", performanceDescription: "",
      instrumentsRunning: false, sessionState: "stopped", midiInputName: null, transportError: null }} />;
}
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  useAppStore.setState(useAppStore.getInitialState(), true);
  useAppStore.getState().applySequencerConfigSnapshot(fixture.config);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("routes the keyboard from its header with rack and arpeggiator names while settings are closed", async () => {
  useAppStore.setState({ patches: [{ id: "bass", name: "Reed Bass", instrument_type: "bass", always_on: false,
    description: "", is_template: false, audio_inlet_names: [], audio_outlet_names: [], schema_version: 1, updated_at: "" }] });
  const state = useAppStore.getState();
  state.addSequencerInstrument("bass");
  state.updateArpeggiator(state.sequencer.arpeggiators[0].id, { inputChannel: 16, targetChannel: 1 });
  render(<Page workspace />);
  fireEvent.click(await screen.findByRole("button", { name: "Keyboard" }));
  const keyboard = within(screen.getByRole("region", { name: "Keyboard" }));
  const settings = keyboard.getByText("Keyboard settings");
  expect(settings.closest("details")?.open).toBe(false);
  const channel = keyboard.getByRole("combobox", { name: `MIDI Channel · ${state.sequencer.pianoRolls[0].name}` });
  const options = within(channel);
  expect(options.getAllByRole("option")).toHaveLength(16);
  expect(options.getByRole("option", { name: "CH01 · Reed Bass" })).toBeTruthy();
  expect(options.getByRole("option", { name: "CH15" })).toBeTruthy();
  expect(options.getByRole("option", { name: "CH16 · ARP · Rising Arp" })).toBeTruthy();
  fireEvent.change(channel, { target: { value: "16" } });
  expect(useAppStore.getState().sequencer.pianoRolls[0].midiChannel).toBe(16);
  expect(keyboard.getByTitle("CH16 · ARP · Rising Arp → CH01 · Reed Bass")).toBeTruthy();
  fireEvent.click(settings);
  await keyboard.findByRole("spinbutton", { name: "Velocity" });
  expect(keyboard.queryByRole("spinbutton", { name: "MIDI Channel" })).toBeNull();
});

it("wires both selectors independently, checks all channels by default, and protects the final channel", () => {
  render(<Page />);
  const groups = screen.getAllByRole("group", { name: "MIDI Channels" });
  expect(groups).toHaveLength(2);
  for (const group of groups) {
    expect(within(group).getAllByRole("checkbox")).toHaveLength(16);
    for (const checkbox of within(group).getAllByRole("checkbox")) expect((checkbox as HTMLInputElement).checked).toBe(true);
  }
  for (let channel = 1; channel <= 15; channel++) fireEvent.click(within(groups[0]).getByRole("checkbox", { name: `MIDI channel ${channel}` }));
  const last = within(groups[0]).getByRole("checkbox", { name: "MIDI channel 16" }) as HTMLInputElement;
  expect(last.checked).toBe(true);
  expect(last.disabled).toBe(true);
  expect(useAppStore.getState().sequencer.controllerSequencers[0].targetChannels).toEqual([16]);
  expect(within(groups[1]).getAllByRole("checkbox").every(input => (input as HTMLInputElement).checked)).toBe(true);
  fireEvent.click(within(groups[1]).getByRole("checkbox", { name: "MIDI channel 1" }));
  expect(useAppStore.getState().sequencer.midiControllers[0].targetChannels).not.toContain(1);
  fireEvent.click(within(groups[0]).getByRole("checkbox", { name: "MIDI channel 1" }));
  expect(last.disabled).toBe(false);
  last.focus();
  expect(document.activeElement).toBe(last);
});


it("wires autochord controls and retains the selected size when switched off", () => {
  render(<Page />);
  const toggle = screen.getByRole("checkbox", { name: "Autochord" });
  const size = screen.getByRole("combobox", { name: "Chord notes" }) as HTMLSelectElement;
  expect(size.disabled).toBe(true); expect(size.value).toBe("3");
  fireEvent.click(toggle); expect(size.disabled).toBe(false);
  fireEvent.change(size, { target: { value: "5" } });
  expect(useAppStore.getState().sequencer.pianoRolls[0]).toMatchObject({ autoChordEnabled: true, autoChordSize: 5 });
  fireEvent.click(toggle); expect(size.disabled).toBe(true); expect(size.value).toBe("5");
});

it("offers independent ARP input and output menus, with optional Melodic and Score chord lanes", async () => {
  const { addClipLane } = await import("../store/clipActions");
  const store = useAppStore.getState;
  const binding = { id: "synth", patchId: "Synth", midiChannel: 6, level: 10, effectSourceIds: [], effectRoutes: [] };
  useAppStore.setState(s => ({ sequencerInstruments: [binding], sequencer: { ...s.sequencer, arpeggiators: [],
    tracks: [], scoreTracks: [], drummerTracks: [], controllerSequencers: [],
    clipArrangement: { version: 1, revision: 0, end: 322560, lanes: [] } } }));
  const id = addClipLane("arpeggiator", store().addArpeggiator)!.laneId;
  const { container } = render(<Page workspace />);
  await screen.findByRole("button", { name: /ARP · Arpeggiator 1/ });
  const header = within(container.querySelector<HTMLElement>("[data-arp-header]")!);
  const [input, output, add] = header.getAllByRole("combobox") as HTMLSelectElement[];
  expect(input.options[5].disabled).toBe(true);
  fireEvent.change(input, { target: { value: "5" } });
  expect(input.value).toBe("5");
  expect(output.value).toBe("6");
  expect(Array.from(output.options, o => o.value)).toEqual(["6", "add"]);
  expect(container.querySelectorAll("[data-clip-lane]")).toHaveLength(1);
  for (const kind of ["sequencer", "score"]) fireEvent.change(add, { target: { value: kind } });
  expect(store().sequencer.clipArrangement!.lanes.filter(l => l.arpeggiatorId === id).map(l => l.source)).toEqual(["sequencer", "score"]);
  const controls = header.getByRole("button", { name: "Controllers" });
  expect(controls.getAttribute("data-lane-controllers")).toBe(id);
  expect(container.querySelectorAll("[data-clip-lane] [data-lane-controllers]")).toHaveLength(0);
  const moves = screen.getAllByRole("button", { name: /Move to…/ });
  expect(moves).toHaveLength(2);
  fireEvent.click(moves[0]);
  expect(screen.queryByRole("menuitem", { name: /Arpeggiator 1/ })).toBeNull();
  fireEvent.click(screen.getByRole("menuitem", { name: "Synth · CH06" }));
  expect(store().sequencer.clipArrangement!.lanes[1].instrumentId).toBe("synth");
  expect(container.querySelector('[data-instrument-controllers="synth"]')).toBeTruthy();
  fireEvent.click(header.getByRole("button", { name: /ARP/ }));
  expect(header.getByRole("button", { name: "Controllers" })).toBe(controls);
  expect(container.querySelectorAll("[data-clip-lane]")).toHaveLength(1);
});

it("requires a destination for the first Score and lets an unassigned track move to a folded group", async () => {
  const store = useAppStore.getState;
  useAppStore.setState(s => ({ sequencerInstruments: [], sequencer: { ...s.sequencer, arpeggiators: [],
    tracks: [], scoreTracks: [], drummerTracks: [], controllerSequencers: [],
    clipArrangement: { version: 1, revision: 0, end: 322560, lanes: [] } } }));
  const { container } = render(<Page workspace />);
  fireEvent.click(await screen.findByRole("button", { name: "＋ Add track…" }));
  const dialog = within(screen.getByRole("dialog", { name: "Add track" }));
  fireEvent.change(dialog.getByRole("combobox", { name: "Track type" }), { target: { value: "score" } });
  const submit = dialog.getByRole("button", { name: "Add track" }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.change(dialog.getByRole("combobox", { name: "Destination" }), { target: { value: "silent" } });
  fireEvent.click(submit);
  const lane = store().sequencer.clipArrangement!.lanes[0];
  expect(lane.clips).toHaveLength(1);
  expect(lane.instrumentId).toBe(lane.id);
  act(() => useAppStore.setState({ sequencerInstruments: ["Piano", "Strings"].map((id, i) => ({
    id, patchId: id, midiChannel: i + 1, level: 1, effectRoutes: [], effectSourceIds: []
  })) }));
  fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
  fireEvent.click(screen.getByRole("button", { name: /Assign instrument… · Score/ }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Strings · CH02" }));
  expect(container.querySelector('[data-instrument-id="Strings"]')).toBeTruthy();
  expect(container.querySelectorAll("[data-folded-instrument]")).toHaveLength(1);
  expect(container.querySelectorAll("select[data-instrument-channel], [data-clip-lane] select[data-track-channel]")).toHaveLength(0);
  expect(store().sequencer.scoreTracks[0].midiChannel).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "＋ Add track…" }));
  expect((screen.getByRole("combobox", { name: "Destination" }) as HTMLSelectElement).value).toBe("instrument:Strings");
  fireEvent.click(within(screen.getByRole("dialog")).getByText("Cancel"));
  expect(store().sequencer.clipArrangement!.lanes).toHaveLength(1);
});

it("adds a Controller alongside the instrument's Score without a separate channel picker", async () => {
  const binding = { id: "synth", patchId: "Synth", midiChannel: 6, level: 10, effectSourceIds: [], effectRoutes: [] };
  useAppStore.setState(s => ({ sequencerInstruments: [binding], sequencer: { ...s.sequencer, arpeggiators: [],
    tracks: [], scoreTracks: [], drummerTracks: [], controllerSequencers: [],
    clipArrangement: { version: 1, revision: 0, end: 322560, lanes: [] } } }));
  const { container } = render(<Page workspace />);
  const add = await screen.findByRole("combobox", { name: /Add track · Synth/ });
  for (const value of ["score", "controller"]) fireEvent.change(add, { target: { value } });
  const lanes = container.querySelectorAll('[data-clip-lane][data-instrument-id="synth"]');
  expect(lanes).toHaveLength(2);
  const cc = within(lanes[1] as HTMLElement).getByRole("spinbutton", { name: /Controller #/ });
  fireEvent.change(cc, { target: { value: "24" } });
  expect(useAppStore.getState().sequencer.controllerSequencers[0].controllerNumber).toBe(24);
  expect(lanes[1].querySelector("[data-track-channel]")).toBeNull();
  expect(useAppStore.getState().sequencer.controllerSequencers[0].targetChannels).toEqual([6]);
});

it.each(["instrument", "standalone"])("shows one curve editor and keeps numeric settings for a %s controller", async kind => {
  const { addInstrumentLane, addClipLane, openClipEditor } = await import("../store/clipActions");
  const binding = { id: "synth", patchId: "Synth", midiChannel: 6, level: 10, effectSourceIds: [], effectRoutes: [] };
  useAppStore.setState(s => ({ sequencerInstruments: [binding], sequencer: { ...s.sequencer, arpeggiators: [],
    tracks: [], scoreTracks: [], drummerTracks: [], controllerSequencers: [],
    clipArrangement: { version: 1, revision: 0, end: 322560, lanes: [] } } }));
  const state = useAppStore.getState;
  if (kind === "instrument") {
    addInstrumentLane("controller", binding.id);
    const sequencer = structuredClone(state().sequencer);
    const lane = sequencer.clipArrangement!.lanes[0];
    lane.clips.push({ id: "window", name: "Sweep", start: 0, length: 40320, offset: 0, mode: "once",
      children: [{ id: "use", definitionId: lane.definitions[0].id }] });
    useAppStore.setState({ sequencer });
    openClipEditor({ laneId: lane.id, clipId: "window", path: ["use"], pass: 0 }, "all");
  } else {
    openClipEditor(addClipLane("controller", state().addControllerSequencer)!, "all");
  }
  const { container } = render(<Page workspace />);
  await screen.findByRole("button", { name: "Play edit" });
  expect(container.querySelector("[data-clip-lane][data-expanded=true]")).toBeTruthy();
  expect(container.querySelectorAll(".ws-curve-editor")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  fireEvent.click(screen.getByText("Curve point · Position / Value"));
  expect(screen.getByLabelText("Value 1")).toBeTruthy();
  if (kind === "instrument") expect(screen.getByText("Content · Position: 0–50%")).toBeTruthy();

  const button = (name: string) => screen.getByRole("button", { name });
  fireEvent.click(button("Gate Mode"));
  fireEvent.change(screen.getByLabelText("Gate duration"), { target: { value: "65" } });
  fireEvent.change(screen.getByLabelText("Reset Value"), { target: { value: "9" } });
  fireEvent.click(button("Settings"));
  expect(container.querySelector(".ws-curve-editor")).toBeNull();
  fireEvent.click(screen.getByLabelText("Step 1"));
  fireEvent.click(button("HOLD 2"));
  for (const mode of ["Step Mode", "Curve Mode", "Gate Mode"]) {
    fireEvent.click(button("Settings"));
    fireEvent.click(button(mode));
    fireEvent.click(button("Settings"));
    expect(container.querySelectorAll(".ws-curve-editor")).toHaveLength(mode === "Curve Mode" ? 1 : 0);
    if (mode === "Step Mode") expect((screen.getByLabelText("Step 1") as HTMLInputElement).value).toBe("");
  }
  expect((screen.getByLabelText("Step 1") as HTMLInputElement).value).toBe("127");
  expect(button("HOLD 2").getAttribute("aria-pressed")).toBe("true");
  expect(state().sequencer.controllerSequencers[0]).toMatchObject({ gatePercent: 65, resetValue: 9 });
  if (kind === "instrument") expect(state().sequencer.controllerSequencers[0].targetChannels).toEqual([6]);
});
