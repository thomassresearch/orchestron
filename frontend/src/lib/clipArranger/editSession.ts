import { placementView, placementBasis } from './finitePlacements';
import { arrangementTimings } from './migration';
import { equalContent } from "./comparison";
import { create } from "zustand";
import type { SequencerState } from "../../types";
import type { ClipArrangement, DefinitionDraft } from "./model";
import type { StructureDraft } from "./structure";

/** Immutable editor frames share references. Only the final model enters persisted clip history. */
export type EditFrame = {
  model: ClipArrangement;
  drafts: Record<string, DefinitionDraft>;
  structure: StructureDraft | null;
  editor: string | null;
};
export type EditSession = { basis: ClipArrangement; model: ClipArrangement; past: EditFrame[]; future: EditFrame[] };
export const useArrangementEdits = create<{ session: EditSession | null; vocalDraft?: SequencerState["singerTakes"] }>(() => ({ session: null }));

export function workingArrangement(sequencer: SequencerState) {
  const session = useArrangementEdits.getState().session;
  if (session && equalContent(sequencer.clipArrangement, session.basis)) return session.model;
  return sequencer.clipArrangement && placementView(sequencer.clipArrangement, arrangementTimings(sequencer));
}
export function workingSequencer(sequencer: SequencerState, session = useArrangementEdits.getState().session): SequencerState {
  const model = session && equalContent(sequencer.clipArrangement, session.basis) ? session.model
    : sequencer.clipArrangement && placementView(sequencer.clipArrangement, arrangementTimings(sequencer));
  return model && model !== sequencer.clipArrangement ? {...sequencer, clipArrangement:model} : sequencer;
}
export function sameArrangement(a: ClipArrangement, b: ClipArrangement) {
  // Reversing a gesture manually can advance revision counters without changing any music.
  return equalContent(placementBasis(a), placementBasis(b), true);
}
