import { defaultSequencerState } from "../src/store/appStoreModel";
import { useAppStore } from "../src/store/useAppStore";
import { migrateClipArrangement } from "../src/lib/clipArranger/migration";
import { captureClips, selectedClipSection } from "../src/lib/clipArranger/clipboard";
import { collect, type Material } from "../src/lib/songMaterials/material";
import type { PatchListItem, SequencerInstrumentBinding } from "../src/types";

export const bass: SequencerInstrumentBinding = {
  id: "bass",
  patchId: "sub",
  midiChannel: 1,
  level: 1,
  effectRoutes: [],
  effectSourceIds: [],
};
export function song() {
  const sequencer = defaultSequencerState();
  const t = sequencer.tracks[0];
  t.midiChannel = 1;
  t.padLoopEnabled = true;
  t.padLoopRepeat = false;
  t.padLoopPattern = {
    groups: [],
    superGroups: [],
    rootSequence: [
      { type: "pad", padIndex: 0 },
      { type: "pad", padIndex: 0 },
    ],
  };
  const model = migrateClipArrangement(sequencer).model!;
  model.version = 7;
  model.lanes[0].instrumentId = "bass";
  sequencer.clipArrangement = model;
  const state = {
    ...useAppStore.getInitialState(),
    sequencer,
    sequencerInstruments: [bass],
    patches: [{ id: "sub", name: "Sub", always_on: false } as PatchListItem],
  };
  const content = captureClips(
    model,
    sequencer,
    selectedClipSection(model, new Set(model.lanes[0].clips.map((c) => c.id))),
  );
  const material = { ...collect(state, model, content), name: "Groove", length: content.length } as Material;
  return { state, material };
}
