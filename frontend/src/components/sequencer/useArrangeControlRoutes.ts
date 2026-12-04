import { useMemo } from "react";
import { arpTarget } from "../../lib/clipArranger/instrumentLanes";
import { sourceKeys } from "../../lib/clipArranger/migration";
import { deviceRackChannels } from "../../lib/midiControllerChannels";
import { useAppStore } from "../../store/useAppStore";

/** The sound a lane addresses is independent of its current clip, audition and mute state. */
export function useArrangeControlRoutes(active: boolean) {
  const sequencer = useAppStore(s => active ? s.sequencer : null);
  const bindings = useAppStore(s => active ? s.sequencerInstruments : null);
  const patches = useAppStore(s => active ? s.patches : null);
  return useMemo(() => {
    type Route = { name: string; ids: string[]; enabled: boolean };
    const routes = { lane: new Map<string, Route>(), instrument: new Map<string, Route>() };
    if (!sequencer || !bindings || !patches) return routes;
    const library = new Map(patches.map(p => [p.id, p]));
    for (const binding of bindings) {
      const patch = library.get(binding.patchId);
      if (binding.midiChannel > 0) routes.instrument.set(binding.id, { name: patch?.name ?? binding.patchId,
        ids: [binding.id], enabled: !!patch?.performance_controllers?.some(control => !control.error) });
    }
    const arpOutputs = new Map(sequencer.arpeggiators.map(a => [a.inputChannel, a.targetChannel]));
    const clipLanes = sequencer.clipArrangement && new Map(sequencer.clipArrangement.lanes.map(lane => [lane.id, lane]));
    for (const key of Object.values(sourceKeys)) {
      for (const track of sequencer[key]) {
        if (clipLanes ? !clipLanes.has(track.id) : "playbackMode" in track && track.playbackMode === "live") continue;
        const lane = clipLanes?.get(track.id);
        if (lane && "targetChannel" in track) {
          const output = arpTarget(lane, track, bindings);
          const route = output && routes.instrument.get(output.id);
          routes.lane.set(track.id, route ?? { name: track.name, ids: [], enabled: false });
          continue;
        }
        const owner = lane?.instrumentId;
        const target = "automationTarget" in track ? track.automationTarget : undefined;
        const outputs = deviceRackChannels(track, arpOutputs);
        const instruments = bindings.filter(b => owner ? b.id === owner : target ? b.id === target.instrumentId
          : outputs.includes(b.midiChannel) && !library.get(b.patchId)?.always_on);
        routes.lane.set(track.id, { name: track.name, ids: instruments.map(b => b.id),
          enabled: instruments.some(b => library.get(b.patchId)?.performance_controllers?.some(control => !control.error)) });
      }
    }
    return routes;
  }, [sequencer, bindings, patches]);
}
