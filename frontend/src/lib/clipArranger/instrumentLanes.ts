import { reconcileClipGroups } from "./clipGroups";
import type { ArpeggiatorState, SequencerInstrumentBinding, SequencerState, SequencerTrackState, ScoreTrackState, DrummerSequencerTrackState } from "../../types";
import { sourceKeys } from "./migration";
import type { ClipLane, SourceKind } from "./model";

export const noteSources = ["sequencer", "score", "drummer"] as const;
export const instrumentSources = [...noteSources, "controller"] as const;
export type InstrumentSource = typeof instrumentSources[number];
export type NoteSource = typeof noteSources[number];
export type NoteDevice = SequencerTrackState | ScoreTrackState | DrummerSequencerTrackState;
export type LaneDeviceChange = { action: "add" | "delete"; index: number; syncIds: string[] } &
  ({ source: "controller"; device: SequencerState["controllerSequencers"][number] } | { source: NoteSource; device: NoteDevice } | { source: "arpeggiator"; device: ArpeggiatorState });

export function arpTarget(lane: ClipLane | undefined, arp: ArpeggiatorState, bindings: SequencerInstrumentBinding[]) {
  const matches = bindings.filter(b => b.midiChannel > 0 && (lane?.targetInstrumentId === undefined
    ? b.midiChannel === arp.targetChannel : b.id === lane.targetInstrumentId));
  return matches.length === 1 ? matches[0] : undefined;
}

/** An explicit orphan or ARP input never inherits a channel's Singer. */
export function scoreBinding(id: string, state: SequencerState, bindings: SequencerInstrumentBinding[]) {
  const lane = state.clipArrangement?.lanes.find(l => l.id === id);
  if (lane) return lane.source === "score" && !isDetached(lane) ? laneInstrument(lane,state,bindings) : undefined;
  const channel = state.scoreTracks.find(t => t.id === id)?.midiChannel;
  if (!channel || state.arpeggiators.some(a => a.inputChannel === channel)) return;
  const matches = bindings.filter(b => b.midiChannel === channel);
  return matches.length === 1 ? matches[0] : undefined;
}

export function singerCapability(id: string, state: SequencerState, bindings: SequencerInstrumentBinding[],
  patches: Pick<import("../../types").PatchListItem,"id"|"is_template"|"always_on"|"has_singer">[],
  options: { enabled: boolean; broken?: boolean; available?: boolean }) {
  const binding = scoreBinding(id,state,bindings);
  if (!binding) return "unresolved";
  const patch = patches.find(p => p.id === binding.patchId);
  if (!patch || patch.is_template || patch.always_on || options.broken) return "broken";
  if (!patch.has_singer) return "dormant";
  if (!options.enabled) return "disabled";
  return options.available ? "ready" : "unavailable";
}

export function chordOwner(lane: ClipLane, state: SequencerState) {
  if (lane.instrumentId || (lane.source !== "sequencer" && lane.source !== "score")) return;
  if (lane.arpeggiatorId) return lane.arpeggiatorId;
  const channel = state[sourceKeys[lane.source]].find(t => t.id === lane.id)?.midiChannel;
  const matches = state.arpeggiators.filter(a => a.inputChannel === channel);
  return matches.length === 1 ? matches[0].id : undefined;
}

export function isNoteSource(source: SourceKind): source is NoteSource {
  return source === "sequencer" || source === "score" || source === "drummer";
}

/** Older lanes address channels, including arpeggiator inputs and ambiguous routes. */
export function laneInstrument(lane: ClipLane, state: SequencerState, bindings: SequencerInstrumentBinding[]) {
  if (lane.instrumentId !== undefined) return bindings.find(b => b.id === lane.instrumentId && b.midiChannel > 0);
  if (!isNoteSource(lane.source) || lane.arpeggiatorId) return undefined;
  const channel = state[sourceKeys[lane.source]].find(t => t.id === lane.id)?.midiChannel;
  if (!channel || state.arpeggiators.some(a => a.inputChannel === channel)) return undefined;
  const matches = bindings.filter(b => b.midiChannel === channel);
  return matches.length === 1 ? matches[0] : undefined;
}

export function noteLaneOwnerId(id: string, state: SequencerState, bindings: SequencerInstrumentBinding[]) {
  const lane = state.clipArrangement?.lanes.find(l => l.id === id);
  return lane && (lane.arpeggiatorId ?? lane.instrumentId ?? laneInstrument(lane, state, bindings)?.id);
}

// A detached track uses its own ID as a missing route. A rack removal
// instead keeps the former rack ID, so its tracks can reconnect together.
export function isDetached(lane: ClipLane) {
  return lane.instrumentId === lane.id;
}

/** Editor key previews send manual MIDI, bypassing the playback compiler. */
export function missingNoteInstrument(id: string, state: SequencerState, bindings: SequencerInstrumentBinding[]) {
  const lane = state.clipArrangement?.lanes.find(l => l.id === id);
  return !!lane?.instrumentId && !laneInstrument(lane, state, bindings);
}

export function instrumentRows(lanes: ClipLane[], state: SequencerState, bindings: SequencerInstrumentBinding[],
  insertOwners?: Record<string, string>) {
  type Row = { arp?: ArpeggiatorState; ownerId?: string; instrument?: SequencerInstrumentBinding; lanes: ClipLane[]; automation: ClipLane[] };
  const rows: Row[] = [], groups = new Map<string, Row>();
  const instruments = new Map(bindings.filter(b => b.midiChannel > 0).map(b => [b.id, b]));
  const automationOwners = new Map(state.controllerSequencers.map(t => [t.id, t.automationTarget?.instrumentId]));
  function group(ownerId: string) {
    let row = groups.get(ownerId);
    if (!row) {
      row = { ownerId, instrument: instruments.get(ownerId), lanes: [], automation: [] };
      rows.push(row);
      groups.set(ownerId, row);
    }
    return row;
  }
  const arps = new Map(state.arpeggiators.map(a => [a.id, a]));
  const arpLanes = new Set(lanes.filter(l => l.source === "arpeggiator").map(l => l.id));
  const chordGroups = new Map<string, ClipLane[]>();
  for (const lane of lanes) {
    const id = chordOwner(lane, state);
    if (id && arpLanes.has(id))
      chordGroups.set(id, [...(chordGroups.get(id) ?? []), lane]);
  }
  for (const lane of lanes) {
    if (lane.source === "arpeggiator") {
      rows.push({ arp: arps.get(lane.id), lanes: [lane, ...(chordGroups.get(lane.id) ?? [])], automation: [] });
      continue;
    }
    if (arpLanes.has(chordOwner(lane, state) ?? "")) continue;
    const target = lane.source === "controller" && automationOwners.get(lane.id);
    const owner = lane.instrumentId ?? laneInstrument(lane, state, bindings)?.id;
    if (target) group(target).automation.push(lane);
    else if (owner && !isDetached(lane)) group(owner).lanes.push(lane);
    else rows.push({ lanes: [lane], automation: [] });
  }
  // Only suppress empty headers. Notes and automation always expose their owner.
  const hidden = new Set(state.clipArrangement?.hiddenInstrumentIds);
  for (const id of instruments.keys()) if (!hidden.has(id)) group(id);
  if (!insertOwners) return rows;

  // Only the arranger view exposes effect rows. Note routing and deletion still use playable groups.
  const inserts = new Map<string, Row[]>();
  const nested = new Set<Row>();
  for (const b of bindings) {
    if (b.midiChannel || (!groups.has(b.id) && !Object.keys(b.performanceControllerMidiCCs ?? {}).length)) continue;
    const effect = group(b.id);
    effect.instrument = b;
    const parent = insertOwners[b.id];
    if (!instruments.has(parent) || !groups.has(parent)) continue;
    inserts.set(parent, [...inserts.get(parent) ?? [], effect]);
    nested.add(effect);
  }
  return rows.flatMap(row => nested.has(row) ? [] : [row, ...inserts.get(row.ownerId ?? "") ?? []]);
}

/** Keep the editable device channel in sync with its rack owner, including devices restored by Undo. */
export function alignInstrumentLaneChannels(state: SequencerState, bindings: SequencerInstrumentBinding[]) {
  const lanes = state.clipArrangement?.lanes;
  if (!lanes?.some(l => l.instrumentId || l.arpeggiatorId || l.targetInstrumentId)) return state;
  const channels = new Map(bindings.filter(binding => binding.midiChannel > 0).map(binding => [binding.id, binding.midiChannel]));
  const inputs = new Map(state.arpeggiators.map(a => [a.id, a.inputChannel]));
  const routes = new Map(lanes.map(lane => [lane.id, lane.arpeggiatorId ? inputs.get(lane.arpeggiatorId) : channels.get(lane.instrumentId!)]));
  const arpeggiators = state.arpeggiators.map(arp => {
    const lane = lanes.find(l => l.id === arp.id);
    const targetChannel = lane && channels.get(lane.targetInstrumentId!);
    return targetChannel && targetChannel !== arp.targetChannel ? { ...arp, targetChannel } : arp;
  });
  let next = arpeggiators.some((a,i) => a !== state.arpeggiators[i]) ? { ...state, arpeggiators } : state;
  const controllerSequencers = state.controllerSequencers.map(track => {
    const channel = routes.get(track.id);
    return channel && (track.targetChannels.length !== 1 || track.targetChannels[0] !== channel)
      ? { ...track, targetChannels: [channel] } : track;
  });
  if (controllerSequencers.some((t, i) => t !== state.controllerSequencers[i])) next = { ...next, controllerSequencers };
  for (const source of noteSources) {
    const key = sourceKeys[source];
    if (state[key].some(device => routes.get(device.id) && routes.get(device.id) !== device.midiChannel)) {
      next = { ...next, [key]: state[key].map(device => {
        const channel = routes.get(device.id);
        return channel && channel !== device.midiChannel ? { ...device, midiChannel: channel } : device;
      }) };
    }
  }
  return next;
}

/** Resolve each explicit binding during preparation. An orphan cannot address a reused MIDI channel. */
export function instrumentPlaybackState<T extends SequencerState>(state: T, bindings: SequencerInstrumentBinding[]): T {
  state = alignInstrumentLaneChannels(state, bindings) as T;
  const owned = state.clipArrangement?.lanes.filter(l => l.instrumentId !== undefined || l.arpeggiatorId);
  if (!owned?.length) return state;
  const channels = new Map(bindings.filter(b => b.midiChannel > 0).map(b => [b.id, b.midiChannel]));
  const routes = new Map(owned.map(l => [l.id, l.arpeggiatorId
    ? state.arpeggiators.find(a => a.id === l.arpeggiatorId)?.inputChannel : channels.get(l.instrumentId!)]));
  const route = <D extends NoteDevice>(devices: D[]) => devices.flatMap(d => {
    if (!routes.has(d.id)) return [d];
    const channel = routes.get(d.id);
    return channel ? [{ ...d, midiChannel: channel }] : [];
  });
  const tracks = route(state.tracks).map(t => t.syncToTrackId && routes.has(t.syncToTrackId) && !routes.get(t.syncToTrackId)
    ? { ...t, syncToTrackId: null } : t);
  const model = state.clipArrangement!;
  const lanes = model.lanes.filter(l => !routes.has(l.id) || routes.get(l.id));
  const audible = lanes.length === model.lanes.length ? model : { ...model, lanes };
  if (audible !== model) reconcileClipGroups(model, audible);
  const controllerSequencers = state.controllerSequencers.filter(t => !routes.has(t.id) || routes.get(t.id));
  return { ...state, clipArrangement: audible, controllerSequencers, tracks, scoreTracks: route(state.scoreTracks), drummerTracks: route(state.drummerTracks) };
}

export function applyLaneDevice(state: SequencerState, change: LaneDeviceChange, forward: boolean): SequencerState {
  if (change.source === "arpeggiator") {
    const { device, index } = change;
    const arpeggiators = [...state.arpeggiators];
    const current = arpeggiators.findIndex(a => a.id === device.id);
    if (!device.id || !Array.isArray(device.pads) || !Number.isInteger(index) || index < 0 || index >= 8 ||
        !["add", "delete"].includes(change.action) || change.syncIds.length) throw Error("Invalid ARP history.");
    if ((change.action === "add") === forward) {
      if (current >= 0 || index > arpeggiators.length || arpeggiators.length >= 8) throw Error("ARP history conflict.");
      arpeggiators.splice(index, 0, structuredClone(device));
    } else {
      if (current < 0) throw Error("Missing ARP device.");
      arpeggiators.splice(current, 1);
    }
    return { ...state, arpeggiators };
  }
  if (change.source === "controller") {
    const { device, index } = change;
    const controllers = [...state.controllerSequencers];
    const current = controllers.findIndex(t => t.id === device.id);
    if (!device.id || !device.timing || !Array.isArray(device.pads) || !Number.isInteger(index) || index < 0 || index >= 72 ||
        !["add", "delete"].includes(change.action) || change.syncIds.length) throw Error("Invalid controller history.");
    if ((change.action === "delete") === forward) {
      if (current < 0) throw Error("Missing controller device.");
      controllers.splice(current, 1);
    } else {
      if (current >= 0 || index > controllers.length || controllers.length >= 72 ||
          (!device.automationTarget && controllers.filter(t => !t.automationTarget).length >= 16)) throw Error("Controller history conflict.");
      controllers.splice(index, 0, structuredClone(device));
    }
    return { ...state, controllerSequencers: controllers };
  }
  if (!isNoteSource(change.source) || !Array.isArray(change.syncIds) || change.syncIds.length > 16 ||
      change.syncIds.some(id => typeof id !== "string" || !id.length || id.length > 128) ||
      new Set(change.syncIds).size !== change.syncIds.length || !Array.isArray(change.device?.pads) ||
      !change.device.timing || !change.device.id || !Number.isInteger(change.index) || change.index < 0 || change.index >= 16 ||
      !["add", "delete"].includes(change.action)) throw Error("Invalid lane history.");
  const key = sourceKeys[change.source], devices: NoteDevice[] = [...state[key]];
  const adding = (change.action === "add") === forward, id = change.device.id;
  const index = devices.findIndex(t => t.id === id);
  if (adding) {
    if (index >= 0 || devices.length >= 16 || change.index > devices.length) throw Error("Lane history conflicts with the current devices.");
    devices.splice(change.index, 0, structuredClone(change.device));
  } else {
    if (index < 0) throw Error("The lane device no longer exists.");
    devices.splice(index, 1);
  }
  const result = { ...state, [key]: devices };
  result.tracks = result.tracks.map(track => {
    if (!adding && track.syncToTrackId === id) return { ...track, syncToTrackId: null };
    if (adding && change.syncIds.includes(track.id) && !track.syncToTrackId) return { ...track, syncToTrackId: id };
    return track;
  });
  return result;
}
