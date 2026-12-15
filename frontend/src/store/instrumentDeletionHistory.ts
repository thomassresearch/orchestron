import { snapshotMixer, validateAudioState } from "../lib/audioRouting";
import { replayArrangement } from "../lib/clipArranger/history";
import { deletedDevices, type DeletedRack } from "../lib/clipArranger/instrumentDeletion";
import { rackRemovalIds } from "../lib/insertRouting";
import { tracksUsingRackInstrument } from "../lib/rackTrackUsage";
import { readRoutingLayout } from "../lib/routingLayout";
import { rackRemovalUpdate } from "./appStoreSequencerTracksSlice";
import type { AppStore } from "./appStoreTypes";

function subset<T>(record: Record<string, T>, ids: Set<string>) {
  return Object.fromEntries(Object.entries(record).filter(([id]) => ids.has(id)));
}

export function captureRack(state: AppStore, ownerId: string): DeletedRack {
  const ids = rackRemovalIds(state.audioGraph.insertOwners, ownerId);
  const routes = state.audioGraph.routes.flatMap((route, index) =>
    ids.has(route.sourceId) || ids.has(route.targetId) ? [{ route, index }] : []);
  return structuredClone({
    bindings: state.sequencerInstruments.flatMap((binding, index) => ids.has(binding.id) ? [{ binding, index }] : []),
    routes, insertOwners: subset(state.audioGraph.insertOwners, ids),
    mixer: snapshotMixer({ strips: subset(state.mixer.strips, ids), sends: subset(state.mixer.sends, new Set(routes.map(r => r.route.id))) }),
    layout: subset(state.routingLayout, ids), banks: subset(state.dx7BankEdits, ids)
  });
}

function conflict(): never { throw Error("The rack has changed. Check the instrument and its MIDI channel before retrying."); }

export function restoreRack(state: AppStore, ownerId: string, rack: DeletedRack) {
  const bindings = [...state.sequencerInstruments], routes = [...state.audioGraph.routes];
  const ids = rackRemovalIds(rack.insertOwners, ownerId);
  if (!rack.bindings.some(b => b.binding.id === ownerId) || bindings.length + rack.bindings.length > 64) conflict();
  for (const { binding, index } of rack.bindings) {
    if (!ids.has(binding.id) || !Number.isInteger(index) || index < 0 || typeof binding.patchId !== "string" ||
        !Number.isInteger(binding.midiChannel) || binding.midiChannel < 0 || binding.midiChannel > 16 ||
        bindings.some(b => b.id === binding.id || binding.midiChannel && b.midiChannel === binding.midiChannel) ||
        state.sequencer.arpeggiators.some(a => a.inputChannel === binding.midiChannel)) conflict();
    bindings.splice(index, 0, structuredClone(binding));
  }
  for (const { route, index } of rack.routes) {
    if (!Number.isInteger(index) || index < 0 || !ids.has(route.sourceId) && !ids.has(route.targetId)) conflict();
    routes.splice(index, 0, structuredClone(route));
  }
  const audioGraph = { ...state.audioGraph, routes, insertOwners: { ...state.audioGraph.insertOwners, ...subset(rack.insertOwners, ids) } };
  const mixer = structuredClone({
    ...state.mixer,
    strips: { ...state.mixer.strips, ...subset(rack.mixer.strips, ids) },
    sends: { ...state.mixer.sends, ...subset(rack.mixer.sends, new Set(rack.routes.map(r => r.route.id))) }
  });
  validateAudioState(audioGraph, mixer);
  return { sequencerInstruments: bindings, audioGraph, mixer,
    routingLayout: readRoutingLayout({ ...state.routingLayout, ...subset(rack.layout, ids) }, bindings, audioGraph),
    dx7BankEdits: { ...state.dx7BankEdits, ...structuredClone(subset(rack.banks, ids)) } };
}

/** Keep rack and sequencer replay atomic, including when a MIDI channel has been reused. */
export function arrangementReplayUpdate(state: AppStore, forward: boolean) {
  const { sequencer, sequencerInstruments, activeSessionState } = state;
  const history = sequencer.clipHistory;
  const index = (history?.cursor ?? 0) - (forward ? 0 : 1);
  const deletion = history?.entries[index]?.instrumentDeletion;
  const running = activeSessionState === "running";
  const edit = history?.entries[index]?.material;
  if (edit && !running) {
    let working = state;
    for (const rack of forward ? edit.racks : [...edit.racks].reverse()) {
      if (forward) {
        if (rack.bindings.some(({binding}) => !state.patches.some(p => p.id === binding.patchId))) conflict();
        working = { ...working, ...restoreRack(working, rack.ownerId, rack) };
      } else {
        const current = captureRack(working, rack.ownerId);
        const ids = new Set(rack.bindings.map(b => b.binding.id));
        const owned = new Set(edit.devices.map(d => d.device.id));
        if (current.bindings.length !== ids.size || current.bindings.some(({binding}) =>
          !rack.bindings.some(b => b.binding.id === binding.id && b.binding.patchId === binding.patchId)) ||
          current.routes.length !== rack.routes.length || current.routes.some(r => !rack.routes.some(t => t.route.id === r.route.id)) ||
          sequencer.clipArrangement?.lanes.some(l => !owned.has(l.id) && ids.has(l.instrumentId ?? l.targetInstrumentId ?? "")) ||
          sequencer.controllerSequencers.some(t => !owned.has(t.id) && ids.has(t.automationTarget?.instrumentId ?? ""))) conflict();
        working = { ...working, ...rackRemovalUpdate(working, rack.ownerId) };
      }
    }
    const next = replayArrangement(sequencer, forward, false, working.sequencerInstruments);
    if (forward && next.arpeggiators.some(a => working.sequencerInstruments.some(b => b.midiChannel === a.inputChannel))) conflict();
    const { sequencerInstruments: bindings, audioGraph, mixer, routingLayout, dx7BankEdits } = working;
    return { sequencer: next, sequencerInstruments: bindings, audioGraph, mixer, routingLayout, dx7BankEdits };
  }
  if (!deletion || running) return { sequencer: replayArrangement(sequencer, forward, running, sequencerInstruments) };
  const { ownerId, rack, devices } = deletion;
  if (forward && rack) {
    const ids = rackRemovalIds(state.audioGraph.insertOwners, ownerId);
    if (ids.size !== rack.bindings.length || rack.bindings.some(b => !ids.has(b.binding.id) ||
        !sequencerInstruments.some(current => current.id === b.binding.id && current.patchId === b.binding.patchId)) ||
        tracksUsingRackInstrument(sequencer, sequencerInstruments, state.audioGraph.insertOwners, ownerId).length) conflict();
  }
  const update = !rack ? { sequencerInstruments } : forward ? rackRemovalUpdate(state, ownerId) : restoreRack(state, ownerId, rack);
  const next = replayArrangement(sequencer, forward, false, update.sequencerInstruments);
  if (forward) {
    // The user may have edited a restored device or mixer strip since Undo.
    const refreshed = { ownerId, devices: deletedDevices(sequencer, new Set(devices.map(d => d.device.id))),
      ...(rack && { rack: captureRack(state, ownerId) }) };
    next.clipHistory = { ...next.clipHistory!, entries: next.clipHistory!.entries.map((entry, i) =>
      i === index ? { ...entry, instrumentDeletion: refreshed } : entry) };
  }
  return { ...update, sequencer: next };
}
