import { scoreBinding } from "../../lib/clipArranger/instrumentLanes";
import { workingSequencer } from "../../lib/clipArranger/editSession";
import { scoreLengthTicks } from "../../lib/scoreSequencer";
import { requiresGuide } from "../../lib/singerChoir";
import { useAppStore } from "../../store/useAppStore";
import type { ScorePadState } from "../../types";

// Rack actions act on the complete binding. Inspect authored and working patterns,
// including unplaced definitions, before retiring a part or detaching a guide.
export function affectedPatterns(owner: string, partId?: string) {
  const { sequencer, sequencerInstruments: bindings, clipDrafts } = useAppStore.getState();
  const config = bindings.find((b) => b.id === owner)?.singer;
  const names = new Set<string>();
  const lineup = config?.harmony?.lineupId ?? owner;
  for (const state of new Set([sequencer, workingSequencer(sequencer)])) {
    for (const track of state.scoreTracks) {
      const lane = state.clipArrangement?.lanes.find((l) => l.id === track.id);
      const assigned = scoreBinding(track.id, state, bindings)?.id === owner;
      function inspect(pad: ScorePadState, name: string) {
        const edits = pad.vocals?.harmonyEdits;
        const used = partId
          ? (edits?.lineupId === lineup && edits.edits.some((e) => e.target.partId === partId)) ||
            (pad.vocals?.expressionOverrides?.lineupId === lineup &&
              pad.vocals.expressionOverrides.layers.some(l => l.target.partId === partId))
          : assigned &&
            pad.vocals &&
            requiresGuide(config, owner, pad.vocals, pad.notes, scoreLengthTicks(pad, track.timing));
        if (used) names.add(track.name + " · " + name);
      }
      if (!lane || partId) track.pads.forEach((p, i) => inspect(p, "#" + (i + 1)));
      for (const def of lane?.definitions ?? [])
        if (def.kind === "pattern" && def.source === "score") inspect(def.payload, def.name);
      for (const draft of Object.values(clipDrafts)) {
        const def = draft.definition;
        if (draft.target.laneId === track.id && def.kind === "pattern" && def.source === "score")
          inspect(def.payload, def.name);
      }
    }
  }
  return [...names];
}
