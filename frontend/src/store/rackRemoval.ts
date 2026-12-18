import { reconcileRackLanes } from "../lib/clipArranger/rackLaneRouting";
import { removeRackInstrument } from "../lib/insertRouting";
import { readRoutingLayout } from "../lib/routingLayout";
import { normalizeEffectRoutesForBindings, performablePatches } from "./appStoreModel";
import type { AppStore } from "./appStoreTypes";

// Keep replay and live removal independent of the store's initialization order.
export function rackRemovalUpdate(state: AppStore, bindingId: string) {
  const next = removeRackInstrument(state.audioGraph, state.mixer, state.sequencerInstruments, state.patches, bindingId);
  return {
    sequencer: reconcileRackLanes(state.sequencer, state.sequencerInstruments, next.bindings),
    dx7BankEdits: Object.fromEntries(Object.entries(state.dx7BankEdits).filter(([id]) => id !== bindingId)),
    routingLayout: readRoutingLayout(state.routingLayout, next.bindings, next.audioGraph),
    audioGraph: next.audioGraph,
    mixer: next.mixer,
    sequencerInstruments: normalizeEffectRoutesForBindings(
      next.bindings,
      performablePatches(state.patches)
    )
  };
}
