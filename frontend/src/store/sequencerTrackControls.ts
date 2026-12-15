import type { StoreApi } from "zustand";
import { validateArrangementEdit } from "../lib/arrangementEditing";
import { noteLaneOwnerId } from "../lib/clipArranger/instrumentLanes";
import { insertPadLoopItem, removePadLoopItemsFromContainer } from "../lib/padLoopPattern";
import {
  clampSequencerChannel, clampSequencerMeterDenominator, clampSequencerMeterNumerator, clampSequencerStepsPerBeat,
  normalizeSequencerBeatRate
} from "../lib/sequencer";
import type {
  DrummerSequencerTrackState, PadLoopPatternState, SequencerState, SequencerTimingConfig, SequencerTrackState
} from "../types";
import { normalizePadIndex, normalizePadLoopPatternForState, transportStepCountForPerformanceTracks } from "./appStoreModel";
import type { AppStore } from "./appStoreTypes";

/** Share the local clock, queue and legacy arrangement rules. Each device owns its pad contents. */
export function trackControls<T extends SequencerTrackState | DrummerSequencerTrackState>(
  set: StoreApi<AppStore>["setState"],
  get: StoreApi<AppStore>["getState"],
  read: (state: SequencerState) => T[],
  write: (state: SequencerState, tracks: T[]) => SequencerState,
  updateTiming: (track: T, update: Partial<SequencerTimingConfig>) => T
) {
  function edit(id: string, transform: (track: T) => T, updateLength = false) {
    const { sequencer } = get();
    const tracks = read(sequencer);
    const index = tracks.findIndex(track => track.id === id);
    if (index < 0) return;
    const next = transform(tracks[index]);
    if (next === tracks[index]) return;
    const changed = tracks.slice();
    changed[index] = next;
    const state = write(sequencer, changed);
    if (updateLength) state.stepCount = transportStepCountForPerformanceTracks(state.tracks, state.drummerTracks, state.timing);
    set({ sequencer: state });
  }

  function timing(id: string, update: Partial<SequencerTimingConfig>) {
    edit(id, track => updateTiming(track, update));
  }

  function withPattern(track: T, pattern: PadLoopPatternState): T {
    validateArrangementEdit(track.padLoopPattern, pattern);
    const next = normalizePadLoopPatternForState(pattern);
    const padLoopEnabled = next.padLoopPattern.rootSequence.length > 0 &&
      (track.padLoopEnabled || track.padLoopPattern.rootSequence.length === 0);
    return { ...track, ...next, padLoopEnabled };
  }

  return {
    edit,
    enabled(id: string, enabled: boolean, queueOnCycle?: boolean) {
      const queue = get().sequencerRuntime.isPlaying && queueOnCycle !== false;
      edit(id, track => queue
        ? { ...track, queuedEnabled: track.enabled === enabled ? null : enabled }
        : { ...track, enabled, queuedEnabled: null }, true);
    },
    channel(id: string, channel: number) {
      const { sequencer, sequencerInstruments } = get();
      if (noteLaneOwnerId(id, sequencer, sequencerInstruments)) return;
      edit(id, track => ({ ...track, midiChannel: clampSequencerChannel(channel) }));
    },
    numerator: (id: string, value: number) => timing(id, { meterNumerator: clampSequencerMeterNumerator(value) }),
    denominator: (id: string, value: number) => timing(id, { meterDenominator: clampSequencerMeterDenominator(value) }),
    grid: (id: string, value: number) => timing(id, { stepsPerBeat: clampSequencerStepsPerBeat(value) }),
    beatRate(id: string, numerator: number, denominator: number) {
      const rate = normalizeSequencerBeatRate(numerator, denominator);
      timing(id, { beatRateNumerator: rate.numerator, beatRateDenominator: rate.denominator });
    },
    queue(id: string, pad: number | null) {
      edit(id, track => ({ ...track, queuedPad: pad === null ? null : normalizePadIndex(pad) }));
    },
    loop(id: string, enabled: boolean) {
      edit(id, track => ({ ...track, padLoopEnabled: enabled === true && track.padLoopPattern.rootSequence.length > 0 }));
    },
    repeat(id: string, repeat: boolean) {
      edit(id, track => ({ ...track, padLoopRepeat: repeat !== false }));
    },
    pattern(id: string, pattern: PadLoopPatternState) {
      edit(id, track => withPattern(track, pattern));
    },
    append(id: string, padIndex: number) {
      edit(id, track => {
        const pattern = track.padLoopPattern;
        if (track.padLoopSequence.length >= 256 || pattern.rootSequence.length >= 256) return track;
        return withPattern(track, insertPadLoopItem(pattern, { kind: "root" }, pattern.rootSequence.length,
          { type: "pad", padIndex: normalizePadIndex(padIndex) }));
      });
    },
    remove(id: string, index: number) {
      if (!Number.isInteger(index) || index < 0) return;
      edit(id, track => index >= track.padLoopPattern.rootSequence.length ? track :
        withPattern(track, removePadLoopItemsFromContainer(track.padLoopPattern, { kind: "root" }, [index])));
    }
  };
}
