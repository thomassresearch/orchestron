import type { SequencerState, SequencerInstrumentBinding } from "../../types";
import { alignInstrumentLaneChannels, arpTarget, chordOwner, instrumentRows, laneInstrument } from "./instrumentLanes";
import type { ClipArrangement } from "./model";
import { mapClipHistory } from "./history";

/** Upgrade inferred routes and their history together, before a rack or lane edit. */
export function bindInstrumentLanes(state: SequencerState, bindings: SequencerInstrumentBinding[], owners: Set<string>) {
  const model = state.clipArrangement;
  if (!model) return state;
  const inferred = new Map<string, string>();
  for (const lane of model.lanes) {
    const owner = !lane.instrumentId && laneInstrument(lane, state, bindings);
    if (owner && owners.has(owner.id)) inferred.set(lane.id, owner.id);
  }
  if (!inferred.size) return state;
  const bind = (snapshot: ClipArrangement): ClipArrangement => ({
    ...snapshot, version: snapshot.version < 7 ? 7 : snapshot.version, lanes: snapshot.lanes.map(lane => !lane.instrumentId && !lane.arpeggiatorId && inferred.has(lane.id)
      ? { ...lane, instrumentId: inferred.get(lane.id) } : lane)
  });
  return { ...state, clipArrangement: bind(model), clipHistory: mapClipHistory(state.clipHistory, model, bind) };
}

/** Capture channel-only routes while the original devices are still present. */
export function bindArpRoutes(state: SequencerState, bindings: SequencerInstrumentBinding[]) {
  const model = state.clipArrangement;
  if (!model || !state.arpeggiators.length) return state;
  const arpIds = new Set(model.lanes.filter(l => l.source === "arpeggiator").map(l => l.id));
  const bind = (snapshot: ClipArrangement): ClipArrangement => {
    const lanes = snapshot.lanes.map(lane => {
      if (lane.source === "arpeggiator" && lane.targetInstrumentId === undefined) {
        const arp = state.arpeggiators.find(a => a.id === lane.id);
        const target = arp && arpTarget(lane, arp, bindings);
        if (target) return { ...lane, targetInstrumentId: target.id };
      }
      const id = chordOwner(lane, state);
      return id && !lane.arpeggiatorId && arpIds.has(id) && snapshot.lanes.some(a => a.id === id)
        ? { ...lane, arpeggiatorId: id } : lane;
    });
    return lanes.some((l,i) => l !== snapshot.lanes[i]) ? { ...snapshot, lanes, version: snapshot.version < 11 ? 11 : snapshot.version } : snapshot;
  };
  const next = bind(model);
  return next === model ? state : { ...state, clipArrangement: next, clipHistory: mapClipHistory(state.clipHistory, model, bind) };
}

/** Promote an older song only when it actually uses parallel instrument lanes. */
export function prepareInstrumentLaneGroups(state: SequencerState, bindings: SequencerInstrumentBinding[]) {
  state = bindArpRoutes(state, bindings);
  if (!state.clipArrangement) return state;
  const owners = new Set<string>();
  for (const row of instrumentRows(state.clipArrangement.lanes, state, bindings)) {
    if (row.instrument && row.lanes.length > 1 && row.lanes.some(lane => !lane.instrumentId)) owners.add(row.instrument.id);
  }
  const grouped = owners.size ? bindInstrumentLanes(state, bindings, owners) : state;
  return alignInstrumentLaneChannels(grouped, bindings);
}

/** Capture implicit routes before their channel changes or another instance can reuse it. */
export function reconcileRackLanes(state: SequencerState, previous: SequencerInstrumentBinding[], bindings: SequencerInstrumentBinding[]) {
  const model = state.clipArrangement;
  if (!model) return state;
  state = bindArpRoutes(state, previous);
  const channels = new Map(bindings.map(b => [b.id, b.midiChannel]));
  const changed = new Set(previous.filter(b => channels.get(b.id) !== b.midiChannel).map(b => b.id));
  if (!changed.size) return state;
  return alignInstrumentLaneChannels(bindInstrumentLanes(state, previous, changed), bindings);
}
