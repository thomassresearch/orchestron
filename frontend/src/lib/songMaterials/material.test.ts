import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReviewPanel } from "../../components/clipArranger/SongMaterials";
import { auditionSetup } from "./audition";
import subPatch from "../../../../backend/tests/fixtures/patches/ambient_rounded_sub.patch.json";
import { expect, it } from "vitest";
import {
  defaultSequencerState,
  buildSequencerConfigSnapshot,
  parseSequencerConfigSnapshot,
} from "../../store/appStoreModel";
import { arrangementForCopy, cancelArrangementEdits, stageClipWindowEdit } from "../../store/arrangementEdits";
import { useAppStore } from "../../store/useAppStore";
import { arrangementReplayUpdate } from "../../store/instrumentDeletionHistory";
import { migrateClipArrangement } from "../clipArranger/migration";
import { captureClips, selectedClipSection } from "../clipArranger/clipboard";
import { QUARTER_TICKS as Q } from "../clipArranger/model";
import { collect, plan, gateInputs, type Material, type Choices } from "./material";
import type { PatchListItem, SequencerInstrumentBinding } from "../../types";
import suppliedGate from "../../../../backend/tests/fixtures/patches/trance_gate.patch.json";
import { performanceControllersForGraph } from "../performanceControllers";
import gate from "../../../../backend/tests/fixtures/song_materials/gate.json";
import {
  defaultControllerSequencer,
  defaultDrummerSequencerTrack,
  defaultArpeggiator,
} from "../../store/appStoreModel";
import { createClipGroup } from "../clipArranger/clipGroups";
import { copyClipRange } from "../clipArranger/operations";
import { wireInsertChain } from "../insertRouting";
import { defaultStrip, emptyAudioGraph } from "../audioRouting";
import { historyRackBindings, remapSnapshotPatchIds } from "../patchCatalog";
import { buildPerformanceExportPayload } from "../bundleImportExport";
import automation from "../../../../backend/tests/fixtures/sequencers/instrument_automation.json";
import { generateAutomation } from "../../store/automationActions";

const choices: Choices = { sound: "original", mode: "place", owners: {}, tracks: {} };
const bass: SequencerInstrumentBinding = {
  id: "bass",
  patchId: "sub",
  midiChannel: 1,
  level: 1,
  effectRoutes: [],
  effectSourceIds: [],
};
function song() {
  const sequencer = defaultSequencerState();
  const t = sequencer.tracks[0];
  t.midiChannel = 1;
  t.padLoopEnabled = true;
  t.padLoopRepeat = false;
  t.padLoopPattern = {
    groups: [],
    superGroups: [],
    rootSequence: [
      { type: "pad", padIndex: 0 },
      { type: "pad", padIndex: 0 },
    ],
  };
  const model = migrateClipArrangement(sequencer).model!;
  model.version = 7;
  model.lanes[0].instrumentId = "bass";
  sequencer.clipArrangement = model;
  const state = {
    ...useAppStore.getInitialState(),
    sequencer,
    sequencerInstruments: [bass],
    patches: [{ id: "sub", name: "Sub", always_on: false } as PatchListItem],
  };
  const content = captureClips(
    model,
    sequencer,
    selectedClipSection(model, new Set(model.lanes[0].clips.map((c) => c.id))),
  );
  const material = { ...collect(state, model, content), name: "Groove", length: content.length } as Material;
  return { state, material };
}
it("uses configured gate inputs, including separate switches and defaults", () => {
  const patch = {
    performance_controllers: performanceControllersForGraph(
      suppliedGate.graph as unknown as import("../../types").PatchGraph,
    ),
  } as PatchListItem;
  expect(gateInputs(bass, patch)).toEqual(["16/24", "16/29"]);
  expect(gateInputs({ ...bass, performanceControllerValues: { ...gate, tg_gate_enabled: 1 } }, patch)).toEqual([
    "12/55",
    "15/31",
  ]);
  expect(gateInputs({ ...bass, performanceControllerValues: gate }, patch)).toEqual(["15/31"]);
  expect(gateInputs({ ...bass, performanceControllerValues: { ...gate, tg_lfo_enabled: 0 } }, patch)).toEqual([]);
  expect(gateInputs(bass, { ...patch, performance_controllers: [] })).toEqual([]);
});
it.each([
  [21, 1, "Sub · 1"],
  [74, 1, "Sub · 1"],
  [23, 16, "Master · Gain · 16/23"],
  [25, 1, "Sub · Pan / Balance · 1/25"],
  [26, 1, "Sub · Send · 1/26"],
  [0, 12, "Return · Gain · 12/0"],
] as const)("requires review when standalone CC %i on channel %i reaches an existing control", (cc, channel, label) => {
  const { state } = song();
  state.patches = [{
    ...state.patches[0],
    performance_controllers: automation.controls,
    midi_inputs: [{ node_id: "brightness", cc: 74, label: "Brightness" }],
  } as PatchListItem];
  state.patches.push({ id: "fx", name: "Return", always_on: true } as PatchListItem);
  state.sequencerInstruments = [{ ...bass, performanceControllerMidiCCs: automation.mappings },
    { ...bass, id: "return", patchId: "fx", midiChannel: 0 }];
  state.audioGraph = { ...emptyAudioGraph(), routes: [{ id: "wet", sourceId: "bass", targetId: "return",
    kind: "send", sourcePort: "left", targetPort: "left", sourceStage: "strip", targetStage: "input" }] };
  state.mixer = {
    ...(channel === 12 ? { midiChannel: 12 } : {}),
    strips: { $master: { ...defaultStrip(), gainCC: 23 }, bass: { ...defaultStrip(), balanceCC: 25 },
      return: { ...defaultStrip(), gainCC: 0 } },
    sends: { wet: { tap: "post", gainDb: -6, gainCC: 26 } },
  };
  const writer = defaultControllerSequencer();
  Object.assign(writer, { controllerNumber: cc, padLoopEnabled: true });
  writer.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  const sequencer = { ...state.sequencer, controllerSequencers: [writer] };
  const model = migrateClipArrangement(sequencer).model!;
  const lane = model.lanes.find(l => l.id === writer.id)!;
  const content = captureClips(model, sequencer, selectedClipSection(model, new Set([lane.clips[0].id])));
  const review = (channel: number) => {
    writer.targetChannels = [channel];
    const item: Material = {
      ...collect({ ...state, sequencer }, model, content),
      id: "cc", revision: 1, name: "CC", tags: [], notes: "", length: content.length,
      tracks: 1, sounds: [], patchDefinitions: [],
    };
    const proposal = plan(state, item, {}, 0, choices);
    return renderToStaticMarkup(createElement(ReviewPanel, {
      review: { item, basis: state, matches: {}, at: 0 }, proposal, choices, choose: () => {}, language: "english",
    }));
  };
  expect(review(2)).not.toContain("Use shared MIDI controls");
  const html = review(channel);
  expect(html).toContain(label);
  expect(html).toContain("Use shared MIDI controls");
  expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*required/);
});

it("checks imported mixer controls on the newly allocated channel against existing writers", () => {
  const { state, material } = song();
  material.racks[0].mixer.strips.bass = { ...defaultStrip(), gainCC: 21 };
  material.patchDefinitions = [];
  const writer = { ...defaultControllerSequencer(), name: "Fade", controllerNumber: 21, targetChannels: [2] };
  state.sequencer.controllerSequencers = [writer];
  const separate = { ...choices, owners: { bass: "+" } };
  const matches = { sub: ["sub"] };
  const at = 32 * Q;
  const proposal = plan(state, material, matches, at, separate);
  const html = renderToStaticMarkup(createElement(ReviewPanel, {
    review: { item: material, basis: state, matches, at }, proposal, choices: separate, choose: () => {}, language: "english",
  }));
  expect(html).toContain("Sub · Gain · 2/21");
  expect(html).toContain("Fade");
  expect(html).toContain("Use shared MIDI controls");
});

it("reuses a matching instance and creates independent pattern copies", () => {
  const { state, material } = song();
  const a = plan(state, material, { sub: ["sub"] }, 32 * Q, choices);
  expect(a.update.sequencerInstruments).toEqual([bass]);
  const lane = a.update.sequencer.clipArrangement.lanes[0];
  expect(lane.definitions.length).toBeGreaterThan(state.sequencer.clipArrangement!.lanes[0].definitions.length);
  const next = plan({ ...state, ...a.update }, material, { sub: ["sub"] }, 64 * Q, choices);
  expect(next.update.sequencer.clipArrangement.lanes[0].definitions.length).toBeGreaterThan(lane.definitions.length);
  expect(() => plan(state, material, { sub: ["sub"] }, 0, choices)).toThrow();
});
it("adds a separate sound, replays after reload and refuses occupied channels", () => {
  const { state, material } = song();
  const before = { ...state, sequencerInstruments: [{ ...bass, performanceControllerValues: { tone: 1 } }] };
  const { update } = plan(before, material, { sub: ["sub"] }, 32 * Q, choices);
  expect(update.sequencerInstruments.map((b) => b.midiChannel)).toEqual([1, 2]);
  const after = { ...before, ...update };
  const undo = { ...after, ...arrangementReplayUpdate(after, false) };
  expect(undo.sequencer.clipArrangement).toEqual(before.sequencer.clipArrangement);
  expect(undo.sequencerInstruments).toEqual(before.sequencerInstruments);
  expect(() =>
    arrangementReplayUpdate(
      { ...undo, sequencerInstruments: [...undo.sequencerInstruments, { ...bass, id: "another", midiChannel: 2 }] },
      true,
    ),
  ).toThrow();
  const snapshot = JSON.parse(
    JSON.stringify(
      buildSequencerConfigSnapshot(undo.sequencer, undo.sequencerInstruments, undo.audioGraph, undo.mixer),
    ),
  );
  const parsed = parseSequencerConfigSnapshot(snapshot, state.patches, null);
  expect(parsed.sequencer.clipHistory?.entries).toHaveLength(1);
  const redo = arrangementReplayUpdate({ ...undo, sequencer: parsed.sequencer }, true);
  expect(redo.sequencer.clipArrangement).toEqual(after.sequencer.clipArrangement);
  expect(redo.sequencer.tracks.map((t) => t.id)).toEqual(after.sequencer.tracks.map((t) => t.id));
});

it("A1/A2/A5 places an eight-bar group with a reused drum strip and a new bass", () => {
  const { state } = song();
  const drum = defaultDrummerSequencerTrack();
  drum.padLoopEnabled = true;
  drum.padLoopRepeat = false;
  drum.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  const kit = { ...bass, id: "kit", patchId: "drum", midiChannel: 10 };
  const src = { ...state, sequencerInstruments: [bass, kit], sequencer: { ...state.sequencer, drummerTracks: [drum] } };
  const model = migrateClipArrangement(src.sequencer).model!;
  model.version = 7;
  model.end = 42 * Q;
  const [low, beat] = model.lanes;
  low.instrumentId = bass.id;
  beat.instrumentId = kit.id;
  const first = low.clips[0];
  first.start = 12 * Q;
  low.clips.push({
    ...first,
    id: "again",
    start: 28 * Q,
    children: first.children.map((c) => ({ ...c, id: c.id + "-again" })),
  });
  Object.assign(beat.clips[0], { start: 8 * Q, length: 32 * Q, mode: "loop" });
  const ids = new Set(model.lanes.flatMap((l) => l.clips.map((c) => c.id)));
  const grouped = createClipGroup(model, ids);
  const section = copyClipRange(grouped, [low.id, beat.id], 6 * Q, 36 * Q);
  expect(section.clipGroups).toHaveLength(1);
  expect(section.lanes[1].clips[0].start).toBe(2 * Q);
  expect(copyClipRange(grouped, [low.id, beat.id], 10 * Q, 22 * Q).clipGroups).toBeUndefined();
  const content = captureClips(grouped, src.sequencer, selectedClipSection(grouped, ids));
  const m = { ...collect(src, grouped, content), name: "Driving groove" } as Material;
  const dest = song().state;
  dest.sequencer.timing.tempoBPM = 124;
  dest.sequencerInstruments = [{ ...kit, id: "kit-copy", midiChannel: 4 }];
  dest.sequencer.clipArrangement!.lanes[0].instrumentId = "kit-copy";
  const a = plan(dest, m, { sub: ["sub"], drum: ["drum"] }, 64 * Q, choices);
  expect(a.ids.get("kit")).toBe("kit-copy");
  expect(a.update.sequencerInstruments).toHaveLength(2);
  const after = a.update.sequencer.clipArrangement;
  expect(after.end).toBe(96 * Q);
  expect(after.clipGroups?.[0].memberIds).toHaveLength(3);
  const line = after.lanes.find((l) => l.id === a.tracks.get(low.id))!;
  expect(line.clips.map((c) => c.start / Q)).toEqual([68, 84]);
  expect(line.definitions).toHaveLength(1);
  expect(a.update.sequencer.timing.tempoBPM).toBe(124);
  expect(arrangementReplayUpdate({ ...dest, ...a.update }, false).sequencer.clipArrangement).toEqual(
    dest.sequencer.clipArrangement,
  );
});

it("A6/A7 distinguishes ambiguous, adapted, patterns-only, and exhausted rack plans", () => {
  const { state, material: m } = song(),
    matches = { sub: ["sub"] };
  const duplicate = { ...bass, id: "other", midiChannel: 2 };
  expect(() => plan({ ...state, sequencerInstruments: [bass, duplicate] }, m, matches, 12 * Q, choices)).toThrow(
    /Choose/,
  );
  const changed = { ...state, sequencerInstruments: [{ ...bass, performanceControllerValues: { a: 2 } }] };
  expect(() => plan(changed, m, matches, 12 * Q, { ...choices, owners: { bass: bass.id } })).toThrow(/matching/);
  expect(plan(changed, m, matches, 12 * Q, { ...choices, sound: "adapt" }).update.sequencerInstruments).toHaveLength(1);
  const p = plan(changed, m, {}, 12 * Q, { ...choices, sound: "patterns" });
  expect(p.required).toEqual([]);
  expect(p.update.sequencerInstruments).toBe(changed.sequencerInstruments);
  const full = Array.from({ length: 16 }, (_, i) => ({
    ...bass,
    id: "rack-" + i,
    midiChannel: i + 1,
    patchId: "different",
  }));
  expect(() => plan({ ...state, sequencerInstruments: full }, m, matches, 12 * Q, choices)).toThrow(/MIDI/);
  expect(() => plan({ ...state, activeSessionState: "running" }, m, matches, 12 * Q, choices)).toThrow(/Stop/);
});

it("A8 restores overwritten and shifted music in one operation", () => {
  const { state, material } = song();
  for (const mode of ["overwrite", "insert"] as const) {
    const { update } = plan(state, material, { sub: ["sub"] }, 2 * Q, { ...choices, mode });
    expect(update.sequencer.clipArrangement.lanes[0].clips[0].length).toEqual(2 * Q);
    expect(arrangementReplayUpdate({ ...state, ...update }, false).sequencer.clipArrangement).toEqual(
      state.sequencer.clipArrangement,
    );
  }
});

it("A9 imports the serial gate and its configured step lane once and restores both on Redo", () => {
  const { state } = song();
  const ports = ["left", "right"];
  const gatePatch = {
    ...state.patches[0],
    id: "gate",
    always_on: true,
    audio_inlet_names: ports,
    audio_outlet_names: ports,
  };
  const patches = [{ ...state.patches[0], audio_outlet_names: ports }, gatePatch];
  const fx = { ...bass, id: "fx", patchId: "gate", midiChannel: 0, performanceControllerValues: gate };
  const bindings = [bass, fx];
  const cc = defaultControllerSequencer();
  Object.assign(cc, { controllerMode: "step", targetChannels: [15], controllerNumber: 31, padLoopEnabled: true });
  cc.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  cc.pads[0].steps[0] = 127;
  cc.pads[0].steps[12] = 0;
  const src = {
    ...state,
    patches,
    sequencer: { ...state.sequencer, controllerSequencers: [cc] },
    sequencerInstruments: bindings,
    audioGraph: wireInsertChain(emptyAudioGraph(), bindings, patches, "bass", ["fx"]),
  };
  const model = migrateClipArrangement(src.sequencer).model!;
  const content = captureClips(
    model,
    src.sequencer,
    selectedClipSection(model, new Set(model.lanes.map((l) => l.clips[0].id))),
  );
  const m = { ...collect(src, model, content), name: "Gate" } as Material;
  const preview = auditionSetup(
    {
      ...m,
      length: content.length,
      patchDefinitions: [
        { ...subPatch, sourcePatchId: "sub" },
        { ...suppliedGate, sourcePatchId: "gate" },
      ],
    },
    98,
    true,
  );
  expect(preview.payload.session.instruments.find((i) => i.patch_id === "gate")?.performance_controller_values).toEqual(
    gate,
  );
  expect(preview.config.controller_tracks[0]).toMatchObject({
    controller_number: 31,
    target_channels: [15],
    enabled: true,
  });
  expect(preview.payload.session.audio_graph.routes.filter((r) => r.kind === "insert")).toHaveLength(4);
  const dest = { ...song().state, patches };
  const a = plan(dest, m, { sub: ["sub"], gate: ["gate"] }, 16 * Q, choices);
  expect(a.update.audioGraph.insertOwners[a.ids.get("fx")!]).toEqual(a.ids.get("bass"));
  expect(a.update.audioGraph.routes.filter((r) => r.kind === "insert")).toHaveLength(4);
  expect(a.update.sequencerInstruments[2].performanceControllerValues).toEqual(gate);
  expect(a.update.sequencer.controllerSequencers[0].targetChannels).toEqual([15]);
  const next = { ...dest, ...a.update },
    undo = { ...next, ...arrangementReplayUpdate(next, false) };
  expect(undo.audioGraph).toEqual(dest.audioGraph);
  expect(undo.sequencer.controllerSequencers).toHaveLength(0);
  const snap = buildSequencerConfigSnapshot(undo.sequencer, undo.sequencerInstruments, undo.audioGraph, undo.mixer);
  const exported = buildPerformanceExportPayload({
    snapshot: snap,
    selectedPatches: [],
    performanceName: "Test",
    performanceDescription: "",
  });
  const moved = remapSnapshotPatchIds(exported.payload.performance.config, new Map([["gate", "new-gate"]]), patches);
  expect(historyRackBindings(moved).map((b) => b.patchId)).toContain("new-gate");
  const reload = parseSequencerConfigSnapshot(JSON.parse(JSON.stringify(snap)), patches, null);
  const redo = arrangementReplayUpdate({ ...undo, sequencer: reload.sequencer }, true);
  expect(redo.sequencer.controllerSequencers[0].controllerNumber).toBe(31);
  expect(redo.audioGraph).toEqual(a.update.audioGraph);
});

it("A7 preserves the ARP chord chain and reserves the new input", () => {
  const { state } = song();
  const arp = defaultArpeggiator(1, 3, 1);
  arp.padLoopEnabled = true;
  arp.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  state.sequencer.tracks[0].midiChannel = 3;
  state.sequencer.arpeggiators = [arp];
  const model = migrateClipArrangement(state.sequencer).model!;
  const content = captureClips(
    model,
    state.sequencer,
    selectedClipSection(model, new Set(model.lanes.map((l) => l.clips[0].id))),
  );
  const m = { ...collect(state, model, content), name: "Chords" } as Material;
  const dest = song().state;
  const a = plan(dest, m, { sub: ["sub"] }, 16 * Q, choices);
  const imported = a.update.sequencer.arpeggiators[0];
  expect(imported.inputChannel).toBe(3);
  expect(a.update.sequencer.clipArrangement.lanes.find((l) => l.arpeggiatorId === imported.id)).toBeTruthy();
  expect(a.update.sequencer.clipArrangement.lanes.find((l) => l.id === imported.id)?.targetInstrumentId).toBe("bass");
});

it("A10 maps automation to the receiving rack, rejects missing nodes and retains curve duration", () => {
  const { state } = song();
  const patch = { ...state.patches[0], performance_controllers: automation.controls } as PatchListItem;
  const source = { ...bass, performanceControllerMidiCCs: automation.mappings };
  state.sequencer.clipArrangement!.end = automation.durationTicks;
  useAppStore.setState({ ...state, sequencerInstruments: [source], patches: [patch] }, true);
  try {
    const l = state.sequencer.clipArrangement!.lanes[0];
    generateAutomation(l.id, l.clips[0].id, "bass");
    const s = useAppStore.getState(),
      model = s.sequencer.clipArrangement!;
    const content = captureClips(
      model,
      s.sequencer,
      selectedClipSection(model, new Set(model.lanes.flatMap((lane) => lane.clips.map((w) => w.id)))),
    );
    const m = { ...collect(s, model, content), name: "Filter" } as Material;
    const dest = song().state;
    dest.patches = [patch];
    dest.sequencerInstruments = [{ ...source, id: "other", midiChannel: 4 }];
    const a = plan(dest, m, { sub: ["sub"] }, 64 * Q, choices);
    const tracks = a.update.sequencer.controllerSequencers;
    expect(tracks).toHaveLength(2);
    expect(tracks[0].automationTarget?.instrumentId).toBe("other");
    expect(tracks[0].targetChannels).toEqual([4]);
    for (const sound of ["original", "adapt"] as const) {
      const repeated = plan({ ...dest, ...a.update }, m, { sub: ["sub"] }, 160 * Q, { ...choices, sound });
      expect(repeated.update.sequencer.controllerSequencers).toEqual(tracks);
      for (const track of tracks) {
        const lane = repeated.update.sequencer.clipArrangement.lanes.find(l => l.id === track.id)!;
        expect(lane.clips.map(c => c.start)).toEqual([64 * Q, 160 * Q]);
      }
    }
    expect(a.update.sequencer.clipArrangement.lanes.find((lane) => lane.id === tracks[0].id)!.clips[0].length).toEqual(
      model.lanes[1].clips[0].length,
    );
    expect(() =>
      plan({ ...dest, patches: [{ ...patch, performance_controllers: [] }] }, m, { sub: ["sub"] }, 64 * Q, choices),
    ).toThrow(/controller/);
  } finally {
    useAppStore.setState(useAppStore.getInitialState(), true);
  }
});

it("A11/A12 refuses external users, retains unrelated mixer edits, and branches after Undo", () => {
  const { state, material } = song();
  const a = plan(state, material, { sub: ["sub"] }, 16 * Q, { ...choices, owners: { bass: "+" } });
  const after = { ...state, ...a.update };
  const external = defaultControllerSequencer();
  external.automationTarget = { instrumentId: a.ids.get("bass")!, controllerNodeIds: ["tone"] };
  expect(() =>
    arrangementReplayUpdate({ ...after, sequencer: { ...after.sequencer, controllerSequencers: [external] } }, false),
  ).toThrow();
  const strip = { gainDb: -6, balance: 0, mute: false, solo: false };
  const undo = {
    ...after,
    ...arrangementReplayUpdate({ ...after, mixer: { strips: { bass: strip }, sends: {} } }, false),
  };
  expect(undo.mixer.strips.bass).toEqual(strip);
  const branch = plan(undo, material, { sub: ["sub"] }, 24 * Q, choices);
  expect(branch.update.sequencer.clipHistory.entries).toHaveLength(1);
  expect(branch.update.sequencer.clipHistory.cursor).toBe(1);
  const csd = buildPerformanceExportPayload({
    snapshot: buildSequencerConfigSnapshot(undo.sequencer, undo.sequencerInstruments),
    selectedPatches: [],
    performanceName: "Song",
    performanceDescription: "",
    purpose: "csd",
  });
  expect(csd.payload.performance.config.sequencer.clipHistory).toBeUndefined();
});

it("A3/A14 collects a displayed draft during playback without applying it", () => {
  const { state } = song();
  useAppStore.setState({ ...state, activeSessionState: "running" }, true);
  try {
    stageClipWindowEdit((basis) => {
      const model = structuredClone(basis);
      model.lanes[0].clips[0].name = "Pending";
      return { model };
    });
    const s = useAppStore.getState(),
      draft = arrangementForCopy();
    const section = selectedClipSection(draft, new Set([draft.lanes[0].clips[0].id]));
    const captured = collect(s, draft, captureClips(draft, s.sequencer, section));
    expect(captured.content.lanes[0].clips[0].name).toBe("Pending");
    expect(s.sequencer.clipArrangement!.lanes[0].clips[0].name).not.toBe("Pending");
    expect(useAppStore.getState()).toBe(s);
    cancelArrangementEdits();
    expect(captured.content.lanes[0].clips[0].name).toBe("Pending");
  } finally {
    cancelArrangementEdits();
    useAppStore.setState(useAppStore.getInitialState(), true);
  }
});

it("A4/A6 copies the current DX7 cartridge and discards the source rollback state", () => {
  const { state, material } = song();
  const banks = { slot: { name: "Current", data: "AQ==" } };
  const source = {
    ...state,
    sequencerInstruments: [{ ...bass, dx7Banks: banks }],
    dx7BankEdits: { bass: { slot: { name: "Previous", data: "Ag==" } } },
  };
  const captured = collect(source, state.sequencer.clipArrangement!, material.content);
  expect(captured.racks[0].banks).toEqual({});
  const result = plan(state, { ...material, ...captured }, { sub: ["sub"] }, 16 * Q, choices);
  expect(result.update.sequencerInstruments[1].dx7Banks).toEqual(banks);
  expect(result.update.dx7BankEdits).toEqual({});
});

it("A8 replaces the complete section including trailing silence and restores the previous end", () => {
  const { state, material } = song();
  const model = state.sequencer.clipArrangement!;
  Object.assign(model.lanes[0].clips[0], { start: 28 * Q, length: 24 * Q, mode: "loop" });
  model.end = 52 * Q;
  material.content.length = material.length = 16 * Q;
  const drop = (mode: Choices["mode"]) => plan(state, material, { sub: ["sub"] }, 32 * Q, { ...choices, mode }).update;
  expect(() => drop("place")).toThrow();
  for (const mode of ["insert", "overwrite"] as const) {
    const update = drop(mode);
    const windows = update.sequencer.clipArrangement.lanes[0].clips;
    expect(windows.map((w) => [w.start / Q, (w.start + w.length) / Q])).toEqual([
      [28, 32],
      [32, 40],
      [48, mode === "overwrite" ? 52 : 68],
    ]);
    expect(arrangementReplayUpdate({ ...state, ...update }, false).sequencer.clipArrangement).toEqual(model);
  }
});

it("A11/A14 retains 25 insertions and rejects structural replay while running", () => {
  const { state, material } = song();
  let current = state;
  for (let i = 1; i <= 26; i++) {
    const { update } = plan(current, material, { sub: ["sub"] }, i * 8 * Q, choices);
    current = { ...current, ...update };
  }
  expect(current.sequencer.clipHistory?.entries).toHaveLength(25);
  expect(() => arrangementReplayUpdate({ ...current, activeSessionState: "running" }, false)).toThrow(/Stop/);
  const undone = { ...current, ...arrangementReplayUpdate(current, false) };
  expect(() => arrangementReplayUpdate({ ...undone, activeSessionState: "running" }, true)).toThrow(/Stop/);
  expect(arrangementReplayUpdate(undone, true).sequencer.clipArrangement).toEqual(current.sequencer.clipArrangement);
});

it("auditions the frozen patch independently of the live rack, drafts, lane output and history", () => {
  const { material } = song();
  material.patchDefinitions = [{ ...subPatch, sourcePatchId: "sub" }];
  material.meter = [3, 4];
  const snapshot = structuredClone(material);
  const live = useAppStore.getState();
  const preview = auditionSetup(material, 93, true);
  expect(preview.config).toMatchObject({
    timing: { tempo_bpm: 93, meter_numerator: 3 },
    playback_loop: true,
    playback_start_step: 0,
  });
  expect(preview.config.tracks[0]).toMatchObject({
    enabled: true,
    timing: { tempo_bpm: 93 },
    clip_schedule: { end: material.length },
  });
  expect(preview.config.lane_output).toBeUndefined();
  expect(preview.payload.patches[0].name).toBe(subPatch.name);
  expect(preview.payload.isolated).toBe(true);
  expect(preview.payload.session.instruments).toHaveLength(1);
  expect(preview.payload.session.instruments[0].id).not.toBe("bass");
  expect(material).toEqual(snapshot);
  expect(useAppStore.getState()).toBe(live);
  expect(auditionSetup(material, material.bpm, false).config.playback_loop).toBe(false);
  expect(() => auditionSetup({ ...material, patchDefinitions: [] }, 120, false)).toThrow();
});

it("places a controller on the new rack channel when copying a complete instrument group", () => {
  const { state } = song();
  const cc = defaultControllerSequencer();
  Object.assign(cc, { targetChannels: [1], controllerNumber: 20, padLoopEnabled: true });
  cc.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  const sequencer = { ...state.sequencer, controllerSequencers: [cc] };
  const model = migrateClipArrangement(sequencer).model!;
  model.version = 7;
  for (const lane of model.lanes) lane.instrumentId = bass.id;
  sequencer.clipArrangement = model;
  const ids = new Set(model.lanes.flatMap(l => l.clips.map(c => c.id)));
  const content = captureClips(model, sequencer, selectedClipSection(model, ids));
  const material = { ...collect({ ...state, sequencer }, model, content), name: "Filtered bass" } as Material;
  const { update } = plan(state, material, { sub: ["sub"] }, 32 * Q, { ...choices, owners: { bass: "+" } });
  const controller = update.sequencer.controllerSequencers[0];
  expect(controller).toMatchObject({ targetChannels: [2], controllerNumber: 20 });
  const lane = update.sequencer.clipArrangement!.lanes.find(l => l.id === controller.id);
  expect(lane?.instrumentId).toBe(update.sequencerInstruments[1].id);
});
