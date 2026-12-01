import type { SequencerState, SequencerInstrumentBinding } from "../../types";
import { alignInstrumentLaneChannels, instrumentRows, laneInstrument } from "./instrumentLanes";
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
    ...snapshot, version: snapshot.version < 7 ? 7 : snapshot.version, lanes: snapshot.lanes.map(lane => !lane.instrumentId && inferred.has(lane.id)
      ? { ...lane, instrumentId: inferred.get(lane.id) } : lane)
  });
  return { ...state, clipArrangement: bind(model), clipHistory: mapClipHistory(state.clipHistory, model, bind) };
}

/** Promote an older song only when it actually uses parallel instrument lanes. */
export function prepareInstrumentLaneGroups(state: SequencerState, bindings: SequencerInstrumentBinding[]) {
  if (!state.clipArrangement || !bindings.length) return state;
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
  const channels = new Map(bindings.map(b => [b.id, b.midiChannel]));
  const changed = new Set(previous.filter(b => channels.get(b.id) !== b.midiChannel).map(b => b.id));
  if (!changed.size) return state;
  return alignInstrumentLaneChannels(bindInstrumentLanes(state, previous, changed), bindings);
}
