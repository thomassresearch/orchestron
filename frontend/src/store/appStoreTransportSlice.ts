import { playbackValues } from "../lib/mergedSequencerState";
import type { StoreApi } from "zustand";

import { arrangerStepQuantum, normalizeArrangerLoopSelection } from "../lib/arrangerTransport";
import {
  clampSequencerMeterDenominator,
  clampSequencerMeterNumerator,
  clampSequencerStepsPerBeat,
  clampSequencerTempoBpm,
  sequencerTransportSubunitsPerStep
} from "../lib/sequencer";
import {
  sequencerRuntimeAtAbsoluteStep,
  sequencerRuntimeAtPlayhead,
  arrangerTransportRuntime,
  syncSequencerTransportRuntimeState
} from "../lib/sequencerRuntimeState";
import type { SequencerTrackPlaybackState, SequencerTrackState, ScoreTrackState, DrummerSequencerTrackState } from "../types";
import type { AppStore, TrackPlaybackUpdate } from "./appStoreTypes";
import {
  normalizePadIndex,
  normalizeTransportStepCount,
  sequencerRuntimeStateFromSequencer,
  syncSequencerTimingState
} from "./appStoreModel";

type AppStoreSet = StoreApi<AppStore>["setState"];
type AppStoreGet = StoreApi<AppStore>["getState"];

export type TransportStoreActions = Pick<
  AppStore,
  | "setSequencerBpm"
  | "setSequencerMeterNumerator"
  | "setSequencerMeterDenominator"
  | "setSequencerStepsPerBeat"
  | "setSequencerArrangerLoopSelection"
  | "setSequencerArrangerSongLoopEnabled"
  | "setSequencerPlaying"
  | "setSequencerPlayhead"
  | "setSequencerTransportAbsoluteStep"
  | "syncSequencerTransportRuntime"
  | "syncSequencerRuntime"
>;

// Transport owns the overlay. The editor and playbackTrack project content
// from authored pads, so an acknowledgement never needs a copy of the steps.
function playbackOverlay(
  tracks: (SequencerTrackState | ScoreTrackState | DrummerSequencerTrackState)[],
  updates: TrackPlaybackUpdate[] | undefined,
  previous: Record<string, SequencerTrackPlaybackState>,
  localSteps: Record<string, number | null>,
  playing: boolean
) {
  const byId = new Map(updates?.map(update => [update.trackId, update]));
  const positions: Record<string, number | null> = {};
  const states: Record<string, SequencerTrackPlaybackState> = {};
  for (const track of tracks) {
    const { id } = track;
    const update = byId.get(id);
    const next = { ...playbackValues(track), ...previous[id] };
    if (update) {
      if (update.activePad !== undefined) next.activePad = normalizePadIndex(update.activePad);
      if (update.queuedPad !== undefined) next.queuedPad = update.queuedPad === null ? null : normalizePadIndex(update.queuedPad);
      if (update.padLoopPosition !== undefined) next.padLoopPosition = update.padLoopPosition === null
        ? null : Math.max(0, Math.round(update.padLoopPosition));
      if (update.enabled !== undefined) next.enabled = update.enabled;
      if (update.queuedEnabled !== undefined) next.queuedEnabled = update.queuedEnabled;
      if (update.runtimePadStartSubunit !== undefined) next.runtimePadStartSubunit = update.runtimePadStartSubunit === null
        ? null : Math.floor(update.runtimePadStartSubunit);
    } else if (!playing) {
      next.queuedPad = next.padLoopPosition = next.queuedEnabled = null;
    }
    states[id] = next;
    if (playing && update?.localStep !== undefined) {
      const pad = track.pads[next.activePad ?? track.activePad] ?? track.pads[0];
      const count = normalizeTransportStepCount(update.stepCount ?? pad?.stepCount ?? track.stepCount);
      positions[id] = Math.max(0, Math.round(update.localStep)) % count;
    } else positions[id] = playing ? localSteps[id] ?? null : null;
  }
  return { states, positions };
}

export function createTransportStoreActions(
  set: AppStoreSet,
  get: AppStoreGet,
): TransportStoreActions {
  return {
    setSequencerBpm: (bpm) => {
      const sequencer = get().sequencer;
      const nextSequencer = syncSequencerTimingState(sequencer, {
        ...sequencer.timing,
        tempoBPM: clampSequencerTempoBpm(bpm)
      });
      set({
        sequencer: nextSequencer,
        sequencerRuntime: sequencerRuntimeStateFromSequencer(nextSequencer)
      });
    },

    setSequencerMeterNumerator: (numerator) => {
      const sequencer = get().sequencer;
      const timing = {
        ...sequencer.timing,
        meterNumerator: clampSequencerMeterNumerator(numerator)
      };
      const nextSequencer = syncSequencerTimingState(sequencer, timing);
      set({
        sequencer: nextSequencer,
        sequencerRuntime: sequencerRuntimeStateFromSequencer(nextSequencer)
      });
    },

    setSequencerMeterDenominator: (denominator) => {
      const sequencer = get().sequencer;
      const timing = {
        ...sequencer.timing,
        meterDenominator: clampSequencerMeterDenominator(denominator)
      };
      const nextSequencer = syncSequencerTimingState(sequencer, timing);
      set({
        sequencer: nextSequencer,
        sequencerRuntime: sequencerRuntimeStateFromSequencer(nextSequencer)
      });
    },

    setSequencerStepsPerBeat: (stepsPerBeat) => {
      const sequencer = get().sequencer;
      const timing = {
        ...sequencer.timing,
        stepsPerBeat: clampSequencerStepsPerBeat(stepsPerBeat)
      };
      const nextSequencer = syncSequencerTimingState(sequencer, timing);
      set({
        sequencer: nextSequencer,
        sequencerRuntime: sequencerRuntimeStateFromSequencer(nextSequencer)
      });
    },

    setSequencerArrangerSongLoopEnabled: (enabled) => {
      set({ sequencer: { ...get().sequencer, arrangerSongLoopEnabled: enabled } });
    },

    setSequencerArrangerLoopSelection: (selection) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          arrangerLoopSelection: normalizeArrangerLoopSelection(
            selection,
            Number.MAX_SAFE_INTEGER,
            arrangerStepQuantum(sequencer)
          )
        }
      });
    },

    setSequencerPlaying: (isPlaying) => {
      const { sequencer, sequencerRuntime } = get();
      function positions(devices: { id: string }[], previous: Record<string, number | null>) {
        return Object.fromEntries(devices.map(({ id }) => [id, isPlaying ? previous[id] ?? null : null]));
      }
      set({
        sequencerRuntime: {
          ...sequencerRuntime,
          isPlaying: isPlaying === true,
          ...(isPlaying ? {} : { arrangerActive: false }),
          trackLocalStepById: positions([...sequencer.tracks, ...sequencer.scoreTracks], sequencerRuntime.trackLocalStepById),
          drummerTrackLocalStepById: positions(sequencer.drummerTracks, sequencerRuntime.drummerTrackLocalStepById),
          controllerRuntimePadStartSubunitById: positions(sequencer.controllerSequencers, sequencerRuntime.controllerRuntimePadStartSubunitById)
        }
      });
    },

    setSequencerPlayhead: (playhead) => {
      set({
        sequencerRuntime: sequencerRuntimeAtPlayhead(get().sequencerRuntime, playhead)
      });
    },

    setSequencerTransportAbsoluteStep: (absoluteStep) => {
      set({
        sequencerRuntime: sequencerRuntimeAtAbsoluteStep(get().sequencerRuntime, absoluteStep)
      });
    },

    syncSequencerTransportRuntime: (payload) => {
      set({
        sequencerRuntime: syncSequencerTransportRuntimeState(get().sequencerRuntime, payload)
      });
    },

    syncSequencerRuntime: ({ isPlaying, arrangerActive, independentSources, arrangementRunning, arrangementPlaybackSubunit, transportStepCount, playhead, cycle, transportSubunit, tracks, drummerTracks }) => {
      const { sequencer, sequencerRuntime } = get();
      const nextIsPlaying = isPlaying === true;
      const boundedStepCount = normalizeTransportStepCount(transportStepCount ?? sequencerRuntime.stepCount);
      const normalizedPlayhead =
        playhead === undefined
          ? sequencerRuntime.playhead
          : ((Math.round(playhead) % boundedStepCount) + boundedStepCount) % boundedStepCount;
      const normalizedCycle = cycle === undefined ? sequencerRuntime.cycle : Math.max(0, Math.round(cycle));
      const nextTransportSubunit =
        transportSubunit === undefined
          ? normalizedCycle * boundedStepCount * sequencerTransportSubunitsPerStep() +
            normalizedPlayhead * sequencerTransportSubunitsPerStep()
          : Math.max(0, Math.floor(transportSubunit));
      const notes = playbackOverlay([...sequencer.tracks, ...sequencer.scoreTracks], tracks,
        sequencerRuntime.trackStateById, sequencerRuntime.trackLocalStepById, nextIsPlaying);
      const drums = playbackOverlay(sequencer.drummerTracks, drummerTracks,
        sequencerRuntime.drummerStateById, sequencerRuntime.drummerTrackLocalStepById, nextIsPlaying);
      const controllerStateById: Record<string, SequencerTrackPlaybackState> = {};
      const controllerRuntimePadStartSubunitById: Record<string, number | null> = {};
      for (const controller of sequencer.controllerSequencers) {
        const { id } = controller;
        const next = { ...playbackValues(controller), ...sequencerRuntime.controllerStateById[id] };
        if (!nextIsPlaying) next.queuedPad = next.padLoopPosition = null;
        const start = nextIsPlaying ? sequencerRuntime.controllerRuntimePadStartSubunitById[id] ?? null : null;
        controllerRuntimePadStartSubunitById[id] = start;
        controllerStateById[id] = { ...next, runtimePadStartSubunit: start };
      }

      set({
        sequencerRuntime: {
          ...sequencerRuntime,
          ...arrangerTransportRuntime(sequencerRuntime, nextIsPlaying, nextTransportSubunit, arrangerActive,
            { independentSources, arrangementRunning, arrangementPlaybackSubunit }),
          isPlaying: nextIsPlaying,
          stepCount: boundedStepCount,
          cycle: normalizedCycle,
          playhead: normalizedPlayhead,
          transportSubunit: nextTransportSubunit,
          trackLocalStepById: notes.positions,
          drummerTrackLocalStepById: drums.positions,
          controllerRuntimePadStartSubunitById,
          trackStateById: notes.states,
          drummerStateById: drums.states,
          controllerStateById
        }
      });
    },
  };
}
