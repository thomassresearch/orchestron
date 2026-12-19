import { readTakes, type SingerTakes } from "../lib/singer";
import { useArrangementEdits } from "../lib/clipArranger/editSession";
import { useAppStore } from "./useAppStore";

// Runtime acknowledgements carry verified assets, never a new musical edit revision.
export function rememberTakes(items: SingerTakes["selections"]) {
  if (!items.length) return;
  const state = useAppStore.getState(),
    arrangement = useArrangementEdits.getState();
  const staged = !!arrangement.session;
  const existing = (staged && arrangement.vocalDraft) || state.sequencer.singerTakes;
  const byKey = new Map(existing?.selections.map((t) => [t.inputKey, t]));
  if (items.every((t) => byKey.get(t.inputKey)?.digest === t.digest)) return;
  for (const item of items) byKey.set(item.inputKey, item);
  const { singerTakes } = readTakes({ version: 1, selections: [...byKey.values()] });
  if (staged) useArrangementEdits.setState({ vocalDraft: singerTakes });
  else useAppStore.setState({ sequencer: { ...state.sequencer, singerTakes } });
}
