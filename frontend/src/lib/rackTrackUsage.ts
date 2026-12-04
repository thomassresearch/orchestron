import { arpTarget, laneInstrument } from "./clipArranger/instrumentLanes";
import type { AudioGraph, SequencerInstrumentBinding, SequencerState } from "../types";
import { rackRemovalIds } from "./insertRouting";
import { sourceKeys } from "./clipArranger/migration";
import { deviceRackChannels } from "./midiControllerChannels";

export function tracksUsingRackInstrument(sequencer: SequencerState, bindings: SequencerInstrumentBinding[], insertOwners: AudioGraph["insertOwners"], id: string): string[] {
  const removed = rackRemovalIds(insertOwners, id);
  const channels = new Set(bindings.filter(b => removed.has(b.id) && b.midiChannel > 0).map(b => b.midiChannel));
  // Explicit ARP destinations follow the rack ID, even if the channel has been reassigned.
  const arpOutputs = new Map(sequencer.arpeggiators.map(arp => {
    const lane = sequencer.clipArrangement?.lanes.find(l => l.id === arp.id);
    const channel = lane?.targetInstrumentId === undefined ? arp.targetChannel : arpTarget(lane, arp, bindings)?.midiChannel ?? 0;
    return [arp.inputChannel, channel];
  }));
  const users: string[] = [];
  for (const key of Object.values(sourceKeys)) {
    for (const track of sequencer[key]) {
      const lane = sequencer.clipArrangement?.lanes.find(l => l.id === track.id);
      if ("targetChannel" in track && lane?.targetInstrumentId !== undefined) {
        if (lane.targetInstrumentId && removed.has(lane.targetInstrumentId)) users.push(track.name);
        continue;
      }
      if (lane && (lane.instrumentId || laneInstrument(lane, sequencer, bindings))) continue;
      const automation = "automationTarget" in track && track.automationTarget;
      if (automation && lane) continue;
      if (automation ? removed.has(automation.instrumentId) : deviceRackChannels(track, arpOutputs).some(ch => channels.has(ch))) users.push(track.name);
    }
  }
  return users;
}
