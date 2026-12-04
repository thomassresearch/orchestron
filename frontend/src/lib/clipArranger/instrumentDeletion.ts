import type { AudioGraph, MixerState, RoutingLayout, SequencerInstrumentBinding, SequencerState, Dx7Banks } from "../../types";
import { sourceKeys } from "./migration";
import { applyLaneDevice, type LaneDeviceChange } from "./instrumentLanes";

export interface DeletedRack {
  bindings: { index: number; binding: SequencerInstrumentBinding }[];
  routes: { index: number; route: AudioGraph["routes"][number] }[];
  insertOwners: AudioGraph["insertOwners"];
  mixer: MixerState;
  layout: RoutingLayout;
  banks: Record<string, Dx7Banks>;
}

export interface InstrumentDeletion {
  ownerId: string;
  devices: LaneDeviceChange[];
  rack?: DeletedRack;
}

// Delete from the highest index down so the inverse can insert in ascending order.
export function deletedDevices(state: SequencerState, ids: Set<string>) {
  const changes: LaneDeviceChange[] = [];
  for (const source of ["sequencer", "score", "drummer", "controller"] as const) {
    const devices = state[sourceKeys[source]];
    for (let index = devices.length - 1; index >= 0; index--) {
      const device = devices[index];
      if (ids.has(device.id)) changes.push({ action: "delete", source, index, device,
        syncIds: state.tracks.filter(t => t.syncToTrackId === device.id).map(t => t.id) } as LaneDeviceChange);
    }
  }
  if (changes.length !== ids.size) throw Error("Missing instrument lane device.");
  return structuredClone(changes);
}

export function applyDeletedDevices(state: SequencerState, changes: LaneDeviceChange[], forward: boolean) {
  for (const change of forward ? changes : [...changes].reverse()) {
    if (change.action !== "delete" || change.source === "arpeggiator") throw Error("Invalid instrument deletion.");
    state = applyLaneDevice(state, change, forward);
  }
  return state;
}
