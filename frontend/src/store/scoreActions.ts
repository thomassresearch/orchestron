import type { ScoreTrackState } from "../types";
import { noteLaneOwnerId } from "../lib/clipArranger/instrumentLanes";
import { nextAvailablePerformanceChannel } from "./appStoreModel";
import { defaultScoreTrack, validateScoreTracks } from "../lib/scoreSequencer";
import { nextPerformanceDeviceName } from "../lib/performanceDeviceNames";
import { sequencerEditAccess } from "./sequencerEdits";
import { useAppStore } from "./useAppStore";

export function updateScoreTrack(id: string, update: (track: ScoreTrackState) => ScoreTrackState) {
  const access = sequencerEditAccess(useAppStore.setState, useAppStore.getState);
  const state = access.get();
  const scoreTracks = state.sequencer.scoreTracks.map(t => {
    if (t.id !== id) return t;
    const next = update(t);
    const pad = next.pads[next.activePad];
    const midiChannel = next.midiChannel !== t.midiChannel && noteLaneOwnerId(id, state.sequencer, state.sequencerInstruments)
      ? t.midiChannel : next.midiChannel;
    return { ...next, midiChannel, lengthBeats: pad.lengthBeats, stepCount: pad.lengthBeats * next.timing.stepsPerBeat,
      scaleRoot: pad.scaleRoot, scaleType: pad.scaleType, mode: pad.mode };
  });
  validateScoreTracks(scoreTracks);
  access.set({ sequencer: { ...state.sequencer, scoreTracks } });
}

export function copyScorePad(id: string, source: number, target: number) {
  if (source === target) return;
  updateScoreTrack(id, track => {
    const pad = track.pads[source];
    if (!pad || !track.pads[target]) return track;
    const copy = structuredClone(pad);
    const ids = new Map(copy.notes.map(n => [n.id, crypto.randomUUID()]));
    for (const n of copy.notes) n.id = ids.get(n.id)!;
    if (copy.vocals) {
      const v = copy.vocals;
      for (const w of v.words) for (const s of w.syllables) s.noteIds = s.noteIds.map(id => ids.get(id)!);
      if (v.silentNoteIds) v.silentNoteIds = v.silentNoteIds.map(id => ids.get(id)!);
      for (const row of v.expression ?? []) row.noteId = ids.get(row.noteId)!;
      for (const choice of v.compatibilityChoices ?? []) if (choice.control !== "phones") choice.targetId = ids.get(choice.targetId)!;
    }
    return { ...track, pads: track.pads.map((previous, index) => index === target ? copy : previous) };
  });
}

export function addScoreTrack(prefix: string) {
  const access = sequencerEditAccess(useAppStore.setState, useAppStore.getState);
  const state = access.get();
  const track = defaultScoreTrack(state.sequencer.scoreTracks.length + 1, state.sequencer.timing);
  track.midiChannel = nextAvailablePerformanceChannel(state.sequencer);
  track.name = nextPerformanceDeviceName(state.sequencer, prefix, state.sequencer.scoreTracks.length + 1);
  const scoreTracks = [...state.sequencer.scoreTracks, track];
  validateScoreTracks(scoreTracks);
  access.set({ sequencer: { ...state.sequencer, scoreTracks } });
}

export function removeScoreTrack(id: string) {
  const access = sequencerEditAccess(useAppStore.setState, useAppStore.getState);
  const state = access.get();
  access.set({ sequencer: { ...state.sequencer, scoreTracks: state.sequencer.scoreTracks.filter(t => t.id !== id) } });
}

export function selectScorePad(id: string, pad: number) {
  const state = useAppStore.getState();
  useAppStore.setState({ sequencerEditingPads: { ...state.sequencerEditingPads, [id]: pad } });
}
