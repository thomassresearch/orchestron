import { sampleCopy } from "../lib/sampleCopy";
import { bindArpRoutes } from "../lib/clipArranger/rackLaneRouting";
import { alignInstrumentLaneChannels } from "../lib/clipArranger/instrumentLanes";
import { emptyClipHistory, recordClipEdit } from "../lib/clipArranger/history";
import { arrangementTimings } from "../lib/clipArranger/migration";
import { normalizePianoRollChordSize } from "../lib/pianoRollChord";
import { validateArrangementEdit } from "../lib/arrangementEditing";
import { normalizeControllerTargetChannels } from "../lib/midiControllerChannels";
import { mergedSequencerState, playbackValues } from "../lib/mergedSequencerState";
import { nextPerformanceDeviceName } from "../lib/performanceDeviceNames";
import type { StoreApi } from "zustand";

import { insertPadLoopItem, removePadLoopItemsFromContainer } from "../lib/padLoopPattern";
import {
  MAX_SEQUENCERS_PER_TYPE,
  clampControllerCurvePosition,
  clampControllerCurveValue,
  normalizeSequencerBeatRate,
  clampSequencerMeterDenominator,
  clampSequencerMeterNumerator,
  clampSequencerStepsPerBeat,
  linkedModeForScaleType,
  linkedScaleTypeForMode,
  normalizeControllerCurveKeypoints,
  normalizeSequencerMode,
  normalizeSequencerScaleRoot,
  normalizeSequencerScaleType
} from "../lib/sequencer";
import type { ArpeggiatorPresetState } from "../types";
import type { AppStore } from "./appStoreTypes";
import {
  MAX_ARPEGGIATORS,
  MAX_MIDI_CONTROLLERS,
  arpeggiatorTargetChannelAvoidingInputs,
  clampInt,
  cloneControllerSequencerPad,
  normalizeGateSteps,
  defaultArpeggiator,
  defaultArpeggiatorTargetChannel,
  defaultControllerSequencer,
  defaultControllerSequencerKeypoints,
  defaultMidiController,
  defaultPianoRoll,
  fallbackControllerSequencerPadStateForSequencer,
  nextAvailableArpeggiatorInputChannel,
  nextAvailableControllerNumber,
  nextAvailableControllerSequencerNumber,
  nextAvailablePerformanceChannel,
  normalizeArpeggiatorPresets,
  normalizeArpeggiatorSettings,
  normalizeArpeggiatorState,
  normalizeControllerNumber,
  normalizeControllerSequencerLengthBeats,
  normalizeControllerValue,
  normalizeControllerSteps,
  normalizePadIndex,
  normalizePadLoopPatternForState,
  normalizeStepNote,
  normalizeStepVelocity,
  normalizeTransportStepCount,
  performanceDeviceCount,
  resolvedControllerPadStepCount,
  sequencerRuntimeStateFromSequencer,
  updateControllerSequencerTimingState
} from "./appStoreModel";

type AppStoreSet = StoreApi<AppStore>["setState"];
type AppStoreGet = StoreApi<AppStore>["getState"];

export type PerformanceControlStoreActions = Pick<
  AppStore,
  | "addPianoRoll"
  | "removePianoRoll"
  | "setPianoRollEnabled"
  | "setPianoRollMidiChannel"
  | "setPianoRollVelocity"
  | "setPianoRollAutoChordEnabled"
  | "setPianoRollAutoChordSize"
  | "setPianoRollScale"
  | "setPianoRollMode"
  | "addMidiController"
  | "removeMidiController"
  | "setMidiControllerEnabled"
  | "setMidiControllerNumber"
  | "setMidiControllerTargetChannels"
  | "setMidiControllerValue"
  | "addControllerSequencer"
  | "removeControllerSequencer"
  | "setControllerSequencerEnabled"
  | "setControllerSequencerNumber"
  | "setControllerSequencerMode"
  | "setControllerSequencerResetValue"
  | "setControllerSequencerGatePercent"
  | "setControllerSequencerStep"
  | "setControllerSequencerTargetChannels"
  | "setControllerSequencerActivePad"
  | "setControllerSequencerQueuedPad"
  | "copyControllerSequencerPad"
  | "clearControllerSequencerSteps"
  | "setControllerSequencerPadLoopEnabled"
  | "setControllerSequencerPadLoopRepeat"
  | "setControllerSequencerPadLoopPattern"
  | "addControllerSequencerPadLoopStep"
  | "removeControllerSequencerPadLoopStep"
  | "setControllerSequencerMeterNumerator"
  | "setControllerSequencerMeterDenominator"
  | "setControllerSequencerStepsPerBeat"
  | "setControllerSequencerBeatRate"
  | "setControllerSequencerStepCount"
  | "addControllerSequencerKeypoint"
  | "setControllerSequencerKeypoint"
  | "setControllerSequencerKeypointValue"
  | "removeControllerSequencerKeypoint"
  | "syncControllerSequencerRuntime"
  | "addArpeggiator"
  | "removeArpeggiator"
  | "setArpeggiatorEnabled"
  | "updateArpeggiator"
  | "applyArpeggiatorPreset"
  | "saveArpeggiatorPreset"
  | "syncArpeggiatorRuntime"
>;

export function createPerformanceControlStoreActions(
  set: AppStoreSet,
  get: AppStoreGet,
): PerformanceControlStoreActions {
  return {
    addPianoRoll: () => {
      const sequencer = get().sequencer;
      if (sequencer.pianoRolls.length >= 8) {
        set({ error: "A maximum of 8 piano rolls is supported." });
        return;
      }

      const nextIndex = sequencer.pianoRolls.length + 1;
      const roll = defaultPianoRoll(nextIndex, nextAvailablePerformanceChannel(sequencer));
      roll.id = crypto.randomUUID();
      roll.name = nextPerformanceDeviceName(sequencer, "Piano Roll", nextIndex);

      set({
        sequencer: {
          ...sequencer,
          pianoRolls: [...sequencer.pianoRolls, roll]
        },
        error: null
      });
    },

    removePianoRoll: (rollId) => {
      const sequencer = get().sequencer;
      if (!sequencer.pianoRolls.some((roll) => roll.id === rollId)) {
        return;
      }
      if (performanceDeviceCount(sequencer) <= 1) {
        set({ error: "At least one performance device is required." });
        return;
      }

      set({
        sequencer: {
          ...sequencer,
          pianoRolls: sequencer.pianoRolls.filter((roll) => roll.id !== rollId)
        },
        error: null
      });
    },

    setPianoRollEnabled: (rollId, enabled) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          pianoRolls: sequencer.pianoRolls.map((roll) =>
            roll.id === rollId ? { ...roll, enabled } : roll
          )
        }
      });
    },

    setPianoRollMidiChannel: (rollId, channel) => {
      const normalizedChannel = clampInt(channel, 1, 16);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          pianoRolls: sequencer.pianoRolls.map((roll) =>
            roll.id === rollId ? { ...roll, midiChannel: normalizedChannel } : roll
          )
        }
      });
    },

    setPianoRollVelocity: (rollId, velocity) => {
      const normalizedVelocity = clampInt(velocity, 0, 127);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          pianoRolls: sequencer.pianoRolls.map((roll) =>
            roll.id === rollId ? { ...roll, velocity: normalizedVelocity } : roll
          )
        }
      });
    },

    setPianoRollAutoChordEnabled: (rollId, enabled) => {
      set(state => ({ sequencer: { ...state.sequencer,
        pianoRolls: state.sequencer.pianoRolls.map(roll =>
          roll.id === rollId ? { ...roll, autoChordEnabled: enabled } : roll)
      } }));
    },

    setPianoRollAutoChordSize: (rollId, size) => {
      set(state => ({ sequencer: { ...state.sequencer,
        pianoRolls: state.sequencer.pianoRolls.map(roll =>
          roll.id === rollId ? { ...roll, autoChordSize: normalizePianoRollChordSize(size) } : roll)
      } }));
    },

    setPianoRollScale: (rollId, scaleRoot, scaleType) => {
      const normalizedRoot = normalizeSequencerScaleRoot(scaleRoot);
      const normalizedType = normalizeSequencerScaleType(scaleType);
      const nextMode = linkedModeForScaleType(normalizedType);
      const sequencer = get().sequencer;

      set({
        sequencer: {
          ...sequencer,
          pianoRolls: sequencer.pianoRolls.map((roll) =>
            roll.id === rollId
              ? {
                  ...roll,
                  scaleRoot: normalizedRoot,
                  scaleType: normalizedType,
                  mode: nextMode ?? roll.mode
                }
              : roll
          )
        }
      });
    },

    setPianoRollMode: (rollId, mode) => {
      const normalizedMode = normalizeSequencerMode(mode);
      const normalizedScaleType = linkedScaleTypeForMode(normalizedMode);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          pianoRolls: sequencer.pianoRolls.map((roll) =>
            roll.id === rollId
              ? {
                  ...roll,
                  mode: normalizedMode,
                  scaleType: normalizedScaleType
                }
              : roll
          )
        }
      });
    },

    addMidiController: () => {
      const sequencer = get().sequencer;
      if (sequencer.midiControllers.length >= MAX_MIDI_CONTROLLERS) {
        set({ error: `A maximum of ${MAX_MIDI_CONTROLLERS} MIDI controllers is supported.` });
        return;
      }

      const nextIndex = sequencer.midiControllers.length + 1;
      const controller = defaultMidiController(nextIndex);
      controller.id = crypto.randomUUID();
      controller.name = nextPerformanceDeviceName(sequencer, "Controller", nextIndex);
      controller.controllerNumber = nextAvailableControllerNumber(sequencer.midiControllers);

      set({
        sequencer: {
          ...sequencer,
          midiControllers: [...sequencer.midiControllers, controller]
        },
        error: null
      });
    },

    removeMidiController: (controllerId) => {
      const sequencer = get().sequencer;
      if (!sequencer.midiControllers.some((controller) => controller.id === controllerId)) {
        return;
      }
      if (performanceDeviceCount(sequencer) <= 1) {
        set({ error: "At least one performance device is required." });
        return;
      }
      set({
        sequencer: {
          ...sequencer,
          midiControllers: sequencer.midiControllers.filter((controller) => controller.id !== controllerId)
        },
        error: null
      });
    },

    setMidiControllerEnabled: (controllerId, enabled) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          midiControllers: sequencer.midiControllers.map((controller) =>
            controller.id === controllerId ? { ...controller, enabled } : controller
          )
        }
      });
    },

    setMidiControllerTargetChannels: (id, channels) => {
      if (channels.length === 0) return;
      const targetChannels = normalizeControllerTargetChannels(channels);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          midiControllers: sequencer.midiControllers.map((controller) =>
            controller.id === id ? { ...controller, targetChannels } : controller
          )
        }
      });
    },

    setMidiControllerNumber: (controllerId, controllerNumber) => {
      const normalizedNumber = normalizeControllerNumber(controllerNumber);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          midiControllers: sequencer.midiControllers.map((controller) =>
            controller.id === controllerId ? { ...controller, controllerNumber: normalizedNumber } : controller
          )
        }
      });
    },

    setMidiControllerValue: (controllerId, value) => {
      const normalizedValue = normalizeControllerValue(value);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          midiControllers: sequencer.midiControllers.map((controller) =>
            controller.id === controllerId ? { ...controller, value: normalizedValue } : controller
          )
        }
      });
    },

    addControllerSequencer: () => {
      const sequencer = get().sequencer;
      if (sequencer.controllerSequencers.filter(t => !t.automationTarget).length >= MAX_SEQUENCERS_PER_TYPE) {
        set({ error: `A maximum of ${MAX_SEQUENCERS_PER_TYPE} controller sequencers is supported.` });
        return;
      }

      const nextIndex = sequencer.controllerSequencers.length + 1;
      const controllerSequencer = defaultControllerSequencer(nextIndex);
      controllerSequencer.id = crypto.randomUUID();
      controllerSequencer.name = nextPerformanceDeviceName(sequencer, "Controller Sequencer", nextIndex);
      controllerSequencer.controllerNumber = nextAvailableControllerSequencerNumber(sequencer.controllerSequencers);

      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: [...sequencer.controllerSequencers, controllerSequencer]
        },
        error: null
      });
    },

    removeControllerSequencer: (controllerSequencerId) => {
      const sequencer = get().sequencer;
      if (!sequencer.controllerSequencers.some((controllerSequencer) => controllerSequencer.id === controllerSequencerId)) {
        return;
      }
      if (performanceDeviceCount(sequencer) <= 1) {
        set({ error: "At least one performance device is required." });
        return;
      }
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.filter(
            (controllerSequencer) => controllerSequencer.id !== controllerSequencerId
          )
        },
        error: null
      });
    },

    setControllerSequencerEnabled: (controllerSequencerId, enabled) => {
      const sequencer = get().sequencer;
      const runtimeState = get().sequencerRuntime;
      const controllerRuntime = runtimeState.controllerRuntimePadStartSubunitById;
      const nextEnabled = enabled === true;
      const currentController =
        sequencer.controllerSequencers.find((controllerSequencer) => controllerSequencer.id === controllerSequencerId) ??
        null;
      const runtimeResetRequired = currentController ? nextEnabled !== currentController.enabled : false;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            return {
              ...controllerSequencer,
              enabled: nextEnabled,
              queuedPad: !nextEnabled ? null : runtimeResetRequired ? null : controllerSequencer.queuedPad,
              padLoopPosition:
                !nextEnabled || runtimeResetRequired ? null : controllerSequencer.padLoopPosition
            };
          })
        },
        sequencerRuntime: {
          ...runtimeState,
          controllerRuntimePadStartSubunitById: {
            ...controllerRuntime,
            [controllerSequencerId]:
              !nextEnabled || runtimeResetRequired ? null : (controllerRuntime[controllerSequencerId] ?? null)
          }
        }
      });
    },

    setControllerSequencerTargetChannels: (id, channels) => {
      if (get().sequencer.controllerSequencers.find(t => t.id === id)?.automationTarget ||
          get().sequencer.clipArrangement?.lanes.some(l => l.id === id && l.instrumentId)) return;
      if (channels.length === 0) return;
      const targetChannels = normalizeControllerTargetChannels(channels);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controller) =>
            controller.id === id ? { ...controller, targetChannels } : controller
          )
        }
      });
    },

    setControllerSequencerMode: (id, controllerMode) => {
      if (controllerMode !== "curve" && controllerMode !== "step" && controllerMode !== "gate") return;
      set({ sequencer: { ...get().sequencer, controllerSequencers: get().sequencer.controllerSequencers.map(track =>
        track.id === id ? { ...track, controllerMode, ...(controllerMode === "gate" ? { gatePercent: track.gatePercent ?? 50 } : {}) } : track) } });
    },
    setControllerSequencerGatePercent: (id, gatePercent) => {
      if (!Number.isInteger(gatePercent) || gatePercent < 1 || gatePercent > 99) return;
      set({ sequencer: { ...get().sequencer, controllerSequencers: get().sequencer.controllerSequencers.map(track =>
        track.id === id ? { ...track, gatePercent } : track) } });
    },
    setControllerSequencerResetValue: (id, resetValue) => {
      if (!Number.isInteger(resetValue) || resetValue < 0 || resetValue > 127) return;
      set({ sequencer: { ...get().sequencer, controllerSequencers: get().sequencer.controllerSequencers.map(track =>
        track.id === id ? { ...track, resetValue } : track) } });
    },
    setControllerSequencerStep: (id, step, value) => {
      if (!Number.isInteger(step) || step < 0 || step >= 128 ||
          (value !== null && value !== "hold" && (!Number.isInteger(value) || value < 0 || value > 127))) return;
      set({ sequencer: { ...get().sequencer, controllerSequencers: get().sequencer.controllerSequencers.map(track => {
        if (track.id !== id || step >= track.stepCount) return track;
        return { ...track, pads: track.pads.map((pad, index) => {
          if (index !== track.activePad) return pad;
          if (track.controllerMode === "gate") {
            const gateSteps = normalizeGateSteps(pad.gateSteps);
            gateSteps[step] = value;
            return { ...pad, gateSteps };
          }
          if (value === "hold") return pad;
          const steps = normalizeControllerSteps(pad.steps);
          steps[step] = value;
          return { ...pad, steps };
        }) };
      }) } });
    },

    setControllerSequencerNumber: (controllerSequencerId, controllerNumber) => {
      if (get().sequencer.controllerSequencers.find(t => t.id === controllerSequencerId)?.automationTarget) return;
      const normalizedNumber = normalizeControllerNumber(controllerNumber);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? { ...controllerSequencer, controllerNumber: normalizedNumber }
              : controllerSequencer
          )
        }
      });
    },

    setControllerSequencerActivePad: (controllerSequencerId, padIndex) => {
      const sequencer = get().sequencer;
      const isPlaying = get().sequencerRuntime.isPlaying;
      const normalizedPad = normalizePadIndex(padIndex);
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            const selectedPad =
              controllerSequencer.pads[normalizedPad] ??
              controllerSequencer.pads[0] ??
              fallbackControllerSequencerPadStateForSequencer(controllerSequencer);
            return {
              ...controllerSequencer,
              activePad: normalizedPad,
              queuedPad: isPlaying && controllerSequencer.enabled ? controllerSequencer.queuedPad : null,
              lengthBeats: normalizeControllerSequencerLengthBeats(selectedPad.lengthBeats),
              stepCount: normalizeTransportStepCount(selectedPad.stepCount),
              keypoints: normalizeControllerCurveKeypoints(selectedPad.keypoints)
            };
          })
        }
      });
    },

    setControllerSequencerQueuedPad: (controllerSequencerId, padIndex) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? {
                  ...controllerSequencer,
                  queuedPad: padIndex === null ? null : normalizePadIndex(padIndex)
                }
              : controllerSequencer
          )
        }
      });
    },

    copyControllerSequencerPad: (controllerSequencerId, sourcePadIndex, targetPadIndex) => {
      const normalizedSourcePad = normalizePadIndex(sourcePadIndex);
      const normalizedTargetPad = normalizePadIndex(targetPadIndex);
      if (normalizedSourcePad === normalizedTargetPad) {
        return;
      }
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            const pads = controllerSequencer.pads.map((pad) => cloneControllerSequencerPad(pad));
            const fallbackPad = fallbackControllerSequencerPadStateForSequencer(controllerSequencer);
            const sourcePad = pads[normalizedSourcePad] ?? fallbackPad;
            const copiedPad = cloneControllerSequencerPad(sourcePad);
            pads[normalizedTargetPad] = copiedPad;

            if (normalizePadIndex(controllerSequencer.activePad) !== normalizedTargetPad) {
              return {
                ...controllerSequencer,
                pads
              };
            }

            return {
              ...controllerSequencer,
              pads,
              lengthBeats: copiedPad.lengthBeats,
              stepCount: copiedPad.stepCount,
              keypoints: normalizeControllerCurveKeypoints(copiedPad.keypoints)
            };
          })
        }
      });
    },

    clearControllerSequencerSteps: (controllerSequencerId) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            const activePad = normalizePadIndex(controllerSequencer.activePad);
            const pads = controllerSequencer.pads.map((pad) => cloneControllerSequencerPad(pad));
            const sourcePad = pads[activePad] ?? fallbackControllerSequencerPadStateForSequencer(controllerSequencer);
            if (controllerSequencer.controllerMode === "gate") {
              pads[activePad] = { ...sourcePad, gateSteps: normalizeGateSteps(undefined) };
              return { ...controllerSequencer, pads };
            }
            if (controllerSequencer.controllerMode === "step") {
              pads[activePad] = { ...sourcePad, steps: normalizeControllerSteps(undefined) };
              return { ...controllerSequencer, pads };
            }
            const nextKeypoints = defaultControllerSequencerKeypoints();
            pads[activePad] = {
              ...sourcePad,
              keypoints: nextKeypoints
            };
            return {
              ...controllerSequencer,
              pads,
              keypoints: nextKeypoints
            };
          })
        }
      });
    },

    setControllerSequencerPadLoopEnabled: (controllerSequencerId, enabled) => {
      const sequencer = get().sequencer;
      const isPlaying = get().sequencerRuntime.isPlaying;
      const nextEnabled = enabled === true;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? {
                  ...controllerSequencer,
                  padLoopEnabled: nextEnabled && controllerSequencer.padLoopPattern.rootSequence.length > 0,
                  padLoopPosition:
                    nextEnabled && isPlaying ? controllerSequencer.padLoopPosition : null
                }
              : controllerSequencer
          )
        }
      });
    },

    setControllerSequencerPadLoopRepeat: (controllerSequencerId, repeat) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? {
                  ...controllerSequencer,
                  padLoopRepeat: repeat !== false
                }
              : controllerSequencer
          )
        }
      });
    },

    setControllerSequencerPadLoopPattern: (controllerSequencerId, pattern) => {
      const sequencer = get().sequencer;
      const previousPattern = sequencer.controllerSequencers.find(item => item.id === controllerSequencerId)?.padLoopPattern;
      if (previousPattern) validateArrangementEdit(previousPattern, pattern);
      const normalizedPattern = normalizePadLoopPatternForState(pattern);
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? {
                  ...controllerSequencer,
                  padLoopPattern: normalizedPattern.padLoopPattern,
                  padLoopEnabled: normalizedPattern.padLoopPattern.rootSequence.length > 0 && (controllerSequencer.padLoopEnabled || controllerSequencer.padLoopPattern.rootSequence.length === 0),
                  padLoopSequence: normalizedPattern.padLoopSequence
                }
              : controllerSequencer
          )
        }
      });
    },

    addControllerSequencerPadLoopStep: (controllerSequencerId, padIndex) => {
      const normalizedPad = normalizePadIndex(padIndex);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            if (controllerSequencer.padLoopSequence.length >= 256) {
              return controllerSequencer;
            }
            const nextPattern = insertPadLoopItem(
              controllerSequencer.padLoopPattern,
              { kind: "root" },
              controllerSequencer.padLoopPattern.rootSequence.length,
              { type: "pad", padIndex: normalizedPad }
            );
            const normalizedPattern = normalizePadLoopPatternForState(nextPattern);
            return {
              ...controllerSequencer,
              padLoopPattern: normalizedPattern.padLoopPattern,
              padLoopEnabled: normalizedPattern.padLoopPattern.rootSequence.length > 0 && (controllerSequencer.padLoopEnabled || controllerSequencer.padLoopPattern.rootSequence.length === 0),
              padLoopSequence: normalizedPattern.padLoopSequence
            };
          })
        }
      });
    },

    removeControllerSequencerPadLoopStep: (controllerSequencerId, sequenceIndex) => {
      if (!Number.isFinite(sequenceIndex)) {
        return;
      }
      const normalizedSequenceIndex = Math.max(0, Math.round(sequenceIndex));
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            if (
              normalizedSequenceIndex < 0 ||
              normalizedSequenceIndex >= controllerSequencer.padLoopPattern.rootSequence.length
            ) {
              return controllerSequencer;
            }
            const nextPattern = removePadLoopItemsFromContainer(
              controllerSequencer.padLoopPattern,
              { kind: "root" },
              [normalizedSequenceIndex]
            );
            const normalizedPattern = normalizePadLoopPatternForState(nextPattern);
            return {
              ...controllerSequencer,
              padLoopPattern: normalizedPattern.padLoopPattern,
              padLoopEnabled: normalizedPattern.padLoopPattern.rootSequence.length > 0 && (controllerSequencer.padLoopEnabled || controllerSequencer.padLoopPattern.rootSequence.length === 0),
              padLoopSequence: normalizedPattern.padLoopSequence
            };
          })
        }
      });
    },

    setControllerSequencerMeterNumerator: (controllerSequencerId, numerator) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? updateControllerSequencerTimingState(controllerSequencer, {
                  meterNumerator: clampSequencerMeterNumerator(numerator)
                })
              : controllerSequencer
          )
        }
      });
    },

    setControllerSequencerMeterDenominator: (controllerSequencerId, denominator) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? updateControllerSequencerTimingState(controllerSequencer, {
                  meterDenominator: clampSequencerMeterDenominator(denominator)
                })
              : controllerSequencer
          )
        }
      });
    },

    setControllerSequencerStepsPerBeat: (controllerSequencerId, stepsPerBeat) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? updateControllerSequencerTimingState(controllerSequencer, {
                  stepsPerBeat: clampSequencerStepsPerBeat(stepsPerBeat)
                })
              : controllerSequencer
          )
        }
      });
    },

    setControllerSequencerBeatRate: (controllerSequencerId, numerator, denominator) => {
      const sequencer = get().sequencer;
      const beatRate = normalizeSequencerBeatRate(numerator, denominator);
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? updateControllerSequencerTimingState(controllerSequencer, {
                  beatRateNumerator: beatRate.numerator,
                  beatRateDenominator: beatRate.denominator
                })
              : controllerSequencer
          )
        }
      });
    },

    setControllerSequencerStepCount: (controllerSequencerId, stepCount) => {
      const sequencer = get().sequencer;
      const normalizedLengthBeats = normalizeControllerSequencerLengthBeats(stepCount);
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            if (normalizedLengthBeats * controllerSequencer.timing.stepsPerBeat > 128) return controllerSequencer;
            const normalizedStepCount = resolvedControllerPadStepCount(
              normalizedLengthBeats,
              controllerSequencer.timing
            );
            const activePad = normalizePadIndex(controllerSequencer.activePad);
            const pads = controllerSequencer.pads.map((pad, index) =>
              index === activePad
                ? { ...pad, lengthBeats: normalizedLengthBeats, stepCount: normalizedStepCount }
                : cloneControllerSequencerPad(pad)
            );
            return {
              ...controllerSequencer,
              lengthBeats: normalizedLengthBeats,
              stepCount: normalizedStepCount,
              pads
            };
          })
        }
      });
    },

    addControllerSequencerKeypoint: (controllerSequencerId, position, value) => {
      const bound = get().sequencer.controllerSequencers.find(t => t.id === controllerSequencerId);
      if (bound?.automationTarget && bound.keypoints.length >= 10) return;
      const normalizedPosition = clampControllerCurvePosition(position);
      const normalizedValue = clampControllerCurveValue(value);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            const activePad = normalizePadIndex(controllerSequencer.activePad);
            const pads = controllerSequencer.pads.map((pad) => cloneControllerSequencerPad(pad));
            const sourcePad = pads[activePad] ?? fallbackControllerSequencerPadStateForSequencer(controllerSequencer);
            const nextKeypoints = normalizeControllerCurveKeypoints([
              ...sourcePad.keypoints,
              {
                id: crypto.randomUUID(),
                position: normalizedPosition,
                value: normalizedValue
              }
            ]);
            pads[activePad] = {
              ...sourcePad,
              keypoints: nextKeypoints
            };
            return {
              ...controllerSequencer,
              pads,
              keypoints: nextKeypoints
            };
          })
        }
      });
    },

    setControllerSequencerKeypoint: (controllerSequencerId, keypointId, position, value) => {
      const normalizedPosition = clampControllerCurvePosition(position);
      const normalizedValue = clampControllerCurveValue(value);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            const activePad = normalizePadIndex(controllerSequencer.activePad);
            const pads = controllerSequencer.pads.map((pad) => cloneControllerSequencerPad(pad));
            const sourcePad = pads[activePad] ?? fallbackControllerSequencerPadStateForSequencer(controllerSequencer);

            const nextKeypoints = sourcePad.keypoints.map((keypoint) => {
              if (keypoint.id !== keypointId) {
                return keypoint;
              }

              const isStart = keypoint.position <= 1e-6;
              const isEnd = keypoint.position >= 1 - 1e-6;
              return {
                ...keypoint,
                position: isStart ? 0 : isEnd ? 1 : normalizedPosition,
                value: normalizedValue
              };
            });

            const normalizedKeypoints = normalizeControllerCurveKeypoints(nextKeypoints);
            pads[activePad] = {
              ...sourcePad,
              keypoints: normalizedKeypoints
            };

            return {
              ...controllerSequencer,
              pads,
              keypoints: normalizedKeypoints
            };
          })
        }
      });
    },

    setControllerSequencerKeypointValue: (controllerSequencerId, keypointId, value) => {
      const normalizedValue = clampControllerCurveValue(value);
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) => {
            if (controllerSequencer.id !== controllerSequencerId) {
              return controllerSequencer;
            }
            const activePad = normalizePadIndex(controllerSequencer.activePad);
            const pads = controllerSequencer.pads.map((pad) => cloneControllerSequencerPad(pad));
            const sourcePad = pads[activePad] ?? fallbackControllerSequencerPadStateForSequencer(controllerSequencer);
            const nextKeypoints = sourcePad.keypoints.map((keypoint) => {
              if (keypoint.id === keypointId) {
                return { ...keypoint, value: normalizedValue };
              }
              return keypoint;
            });
            const normalizedKeypoints = normalizeControllerCurveKeypoints(nextKeypoints);
            pads[activePad] = {
              ...sourcePad,
              keypoints: normalizedKeypoints
            };
            return {
              ...controllerSequencer,
              pads,
              keypoints: normalizedKeypoints
            };
          })
        }
      });
    },

    removeControllerSequencerKeypoint: (controllerSequencerId, keypointId) => {
      const sequencer = get().sequencer;
      set({
        sequencer: {
          ...sequencer,
          controllerSequencers: sequencer.controllerSequencers.map((controllerSequencer) =>
            controllerSequencer.id === controllerSequencerId
              ? {
                  ...(() => {
                    const activePad = normalizePadIndex(controllerSequencer.activePad);
                    const pads = controllerSequencer.pads.map((pad) => cloneControllerSequencerPad(pad));
                    const sourcePad = pads[activePad] ?? fallbackControllerSequencerPadStateForSequencer(controllerSequencer);
                    const normalizedKeypoints = normalizeControllerCurveKeypoints(
                      sourcePad.keypoints.filter((keypoint) => {
                        const isBorder =
                          keypoint.position <= 1e-6 || keypoint.position >= 1 - 1e-6;
                        if (isBorder) {
                          return true;
                        }
                        return keypoint.id !== keypointId;
                      })
                    );
                    pads[activePad] = {
                      ...sourcePad,
                      keypoints: normalizedKeypoints
                    };
                    return {
                      ...controllerSequencer,
                      pads,
                      keypoints: normalizedKeypoints
                    };
                  })()
                }
              : controllerSequencer
          )
        }
      });
    },

    syncControllerSequencerRuntime: (updates) => {
      const sequencer = mergedSequencerState(get().sequencer, get().sequencerRuntime);
      const sequencerRuntime = get().sequencerRuntime;
      const byId = new Map(updates.map((update) => [update.controllerSequencerId, update]));
      if (byId.size === 0) {
        return;
      }
      const nextControllerRuntimePadStartSubunitById = { ...sequencerRuntime.controllerRuntimePadStartSubunitById };
      let runtimeChanged = false;
      let controllerSequencersChanged = false;
      const nextControllerSequencers = sequencer.controllerSequencers.map((controllerSequencer) => {
        const update = byId.get(controllerSequencer.id);
        if (!update) {
          return controllerSequencer;
        }

        const nextActivePad =
          update.activePad === undefined ? controllerSequencer.activePad : normalizePadIndex(update.activePad);
        const nextQueuedPad =
          update.queuedPad === undefined
            ? controllerSequencer.queuedPad
            : update.queuedPad === null
              ? null
              : normalizePadIndex(update.queuedPad);
        const nextPadLoopPosition =
          update.padLoopPosition === undefined
            ? controllerSequencer.padLoopPosition
            : update.padLoopPosition === null
              ? null
              : Math.max(0, Math.round(update.padLoopPosition));
        const nextEnabled = update.enabled === undefined ? controllerSequencer.enabled : update.enabled === true;
        const activePadChanged = nextActivePad !== controllerSequencer.activePad;
        const selectedPad =
          controllerSequencer.pads[nextActivePad] ??
          controllerSequencer.pads[0] ??
          fallbackControllerSequencerPadStateForSequencer(controllerSequencer);
        const nextLengthBeats = normalizeControllerSequencerLengthBeats(selectedPad.lengthBeats);
        const nextStepCount = normalizeTransportStepCount(selectedPad.stepCount);
        const nextKeypoints = normalizeControllerCurveKeypoints(selectedPad.keypoints);

        const runtimeCandidate =
          update.runtimePadStartSubunit === undefined
            ? sequencerRuntime.controllerRuntimePadStartSubunitById[controllerSequencer.id] ?? null
            : update.runtimePadStartSubunit;
        const normalizedRuntimePadStartSubunit =
          typeof runtimeCandidate === "number" && Number.isFinite(runtimeCandidate)
            ? Math.floor(runtimeCandidate)
            : null;
        const nextRuntimePadStartSubunit = nextEnabled ? normalizedRuntimePadStartSubunit : null;
        if (
          (nextControllerRuntimePadStartSubunitById[controllerSequencer.id] ?? null) !==
          nextRuntimePadStartSubunit
        ) {
          nextControllerRuntimePadStartSubunitById[controllerSequencer.id] = nextRuntimePadStartSubunit;
          runtimeChanged = true;
        }

        if (
          !activePadChanged &&
          nextQueuedPad === controllerSequencer.queuedPad &&
          nextPadLoopPosition === controllerSequencer.padLoopPosition &&
          nextEnabled === controllerSequencer.enabled &&
          nextLengthBeats === controllerSequencer.lengthBeats &&
          nextStepCount === controllerSequencer.stepCount
        ) {
          return controllerSequencer;
        }

        controllerSequencersChanged = true;
        return {
          ...controllerSequencer,
          activePad: nextActivePad,
          queuedPad: nextEnabled ? nextQueuedPad : null,
          padLoopPosition: nextEnabled ? nextPadLoopPosition : null,
          enabled: nextEnabled,
          lengthBeats: nextLengthBeats,
          stepCount: nextStepCount,
          keypoints: activePadChanged ? nextKeypoints : controllerSequencer.keypoints
        };
      });

      if (!controllerSequencersChanged && !runtimeChanged) {
        return;
      }

      set({
        sequencerRuntime: {
          ...sequencerRuntime,
          controllerRuntimePadStartSubunitById: nextControllerRuntimePadStartSubunitById,
          controllerStateById: Object.fromEntries(nextControllerSequencers.map(t => [t.id, playbackValues(t)]))
        }
      });
    },

    addArpeggiator: () => {
      if (get().activeSessionState === "running") return;
      const sequencer = get().sequencer;
      const instruments = get().sequencerInstruments;
      if (sequencer.arpeggiators.length >= MAX_ARPEGGIATORS) {
        set({ error: "A maximum of 8 arpeggiators is supported." });
        return;
      }

      const nextIndex = sequencer.arpeggiators.length + 1;
      const inputChannel = nextAvailableArpeggiatorInputChannel(sequencer, instruments);
      if (!inputChannel) { set({ error: sampleCopy(get().guiLanguage).noChannel }); return; }
      const targetChannel = arpeggiatorTargetChannelAvoidingInputs(
        defaultArpeggiatorTargetChannel(instruments),
        new Set([...sequencer.arpeggiators.map((arpeggiator) => clampInt(arpeggiator.inputChannel, 1, 16)), inputChannel]),
        instruments
      );
      const arpeggiator = defaultArpeggiator(nextIndex, inputChannel, targetChannel);
      arpeggiator.id = crypto.randomUUID();
      arpeggiator.name = nextPerformanceDeviceName(sequencer, "Arpeggiator", nextIndex);

      const nextSequencer = {
        ...sequencer,
        arpeggiators: [...sequencer.arpeggiators, arpeggiator]
      };

      set({
        sequencer: nextSequencer,
        sequencerRuntime: sequencerRuntimeStateFromSequencer(nextSequencer),
        error: null
      });
    },

    removeArpeggiator: (arpeggiatorId) => {
      if (get().activeSessionState === "running" || get().sequencer.clipArrangement?.lanes.some(l => l.id === arpeggiatorId)) return;
      const sequencer = get().sequencer;
      if (!sequencer.arpeggiators.some((arpeggiator) => arpeggiator.id === arpeggiatorId)) {
        return;
      }
      if (performanceDeviceCount(sequencer) <= 1) {
        set({ error: "At least one performance device is required." });
        return;
      }
      const nextSequencer = {
        ...sequencer,
        arpeggiators: sequencer.arpeggiators.filter((arpeggiator) => arpeggiator.id !== arpeggiatorId)
      };
      set({
        sequencer: nextSequencer,
        sequencerRuntime: sequencerRuntimeStateFromSequencer(nextSequencer),
        error: null
      });
    },

    setArpeggiatorEnabled: (arpeggiatorId, enabled) => {
      const sequencer = get().sequencer;
      const nextSequencer = {
        ...sequencer,
        arpeggiators: sequencer.arpeggiators.map((arpeggiator) =>
          arpeggiator.id === arpeggiatorId ? { ...arpeggiator, enabled: enabled === true } : arpeggiator
        )
      };
      set({
        sequencer: nextSequencer,
        sequencerRuntime: {
          ...get().sequencerRuntime,
          arpeggiatorStatusById: sequencerRuntimeStateFromSequencer(nextSequencer).arpeggiatorStatusById
        },
        error: null
      });
    },

    updateArpeggiator: (arpeggiatorId, update) => {
      const routing = update.inputChannel !== undefined || update.targetChannel !== undefined;
      if (routing && get().activeSessionState === "running") return;
      const sequencer = routing ? bindArpRoutes(get().sequencer, get().sequencerInstruments) : get().sequencer;
      const instruments = get().sequencerInstruments;
      const existing = sequencer.arpeggiators.find((arpeggiator) => arpeggiator.id === arpeggiatorId);
      if (!existing) {
        return;
      }

      const otherArpeggiatorInputChannels = new Set(
        sequencer.arpeggiators
          .filter((arpeggiator) => arpeggiator.id !== arpeggiatorId)
          .map((arpeggiator) => clampInt(arpeggiator.inputChannel, 1, 16))
      );
      const unavailableInputChannels = new Set(otherArpeggiatorInputChannels);
      for (const instrument of instruments) {
        if (instrument.midiChannel <= 0) {
          continue;
        }
        const channel = clampInt(instrument.midiChannel, 1, 16);
        if (channel !== existing.inputChannel) {
          unavailableInputChannels.add(channel);
        }
      }
      const requestedInput =
        typeof update.inputChannel === "number" ? clampInt(update.inputChannel, 1, 16) : existing.inputChannel;
      if (update.padLoopPattern) validateArrangementEdit(existing.padLoopPattern, update.padLoopPattern);
      if (routing && requestedInput !== existing.inputChannel && unavailableInputChannels.has(requestedInput)) return;
      const nextInputChannel = requestedInput;
      const arpeggiatorInputChannels = new Set([...otherArpeggiatorInputChannels, nextInputChannel]);
      const requestedTarget =
        typeof update.targetChannel === "number" ? clampInt(update.targetChannel, 1, 16) : existing.targetChannel;
      if (routing && (arpeggiatorInputChannels.has(requestedTarget) && update.targetChannel !== undefined ||
          update.targetChannel !== undefined && !instruments.some(b => b.midiChannel === requestedTarget))) return;
      const nextTargetChannel = requestedTarget;
      const model = sequencer.clipArrangement;
      const lane = model?.lanes.find(l => l.id === arpeggiatorId);
      const target = instruments.find(b => b.midiChannel === requestedTarget);
      const nextModel = model && lane && update.targetChannel !== undefined && target && lane.targetInstrumentId !== target.id
        ? { ...model, version: model.version < 11 ? 11 as const : model.version, revision: model.revision + 1,
          lanes: model.lanes.map(l => l === lane ? { ...l, targetInstrumentId: target.id } : l) } : undefined;

      const nextSequencer = {
        ...sequencer,
        ...(model && nextModel && { clipArrangement: nextModel, clipHistory: recordClipEdit(sequencer.clipHistory ?? emptyClipHistory(),
          model, nextModel, "Change ARP target", arrangementTimings(sequencer)) }),
        arpeggiators: sequencer.arpeggiators.map((arpeggiator, index) => {
          if (arpeggiator.id !== arpeggiatorId) {
            return arpeggiator;
          }
          if (routing && Object.keys(update).every(key => key === "inputChannel" || key === "targetChannel"))
            return { ...arpeggiator, inputChannel: nextInputChannel, targetChannel: nextTargetChannel };
          return {
            ...normalizeArpeggiatorState(
              {
                ...arpeggiator,
                ...update,
                padLoopEnabled: update.padLoopPattern ? update.padLoopPattern.rootSequence.length > 0 && (arpeggiator.padLoopEnabled || !arpeggiator.padLoopPattern.rootSequence.length) : update.padLoopEnabled ?? arpeggiator.padLoopEnabled,
                pads: update.pads ?? arpeggiator.pads.map((pad, padIndex) => padIndex === arpeggiator.activePad
                  ? normalizeArpeggiatorSettings({ ...pad, ...update }) : pad),
                id: arpeggiator.id,
                inputChannel: nextInputChannel,
                targetChannel: nextTargetChannel
              },
              index + 1
            ),
            heldNotes: arpeggiator.heldNotes,
            activeNote: arpeggiator.activeNote,
            stepIndex: arpeggiator.stepIndex,
            lastVelocity: arpeggiator.lastVelocity
          };
        })
      };

      set({
        sequencer: routing ? alignInstrumentLaneChannels(nextSequencer, instruments) : nextSequencer,
        error: null
      });
    },

    applyArpeggiatorPreset: (arpeggiatorId, presetId, padIndex) => {
      const sequencer = get().sequencer;
      const preset = sequencer.arpeggiatorPresets.find((entry) => entry.id === presetId);
      if (!preset) {
        return;
      }
      const settings = normalizeArpeggiatorSettings(preset.settings);
      set({
        sequencer: {
          ...sequencer,
          arpeggiators: sequencer.arpeggiators.map((arpeggiator) =>
            arpeggiator.id === arpeggiatorId
              ? {
                  ...arpeggiator,
                  ...settings,
                  pads: arpeggiator.pads.map((pad, i) => i === (padIndex ?? arpeggiator.activePad) ? settings : pad),
                  padPresetIds: arpeggiator.padPresetIds.map((id, i) => i === (padIndex ?? arpeggiator.activePad) ? preset.id : id),
                  presetId: preset.id
                }
              : arpeggiator
          )
        },
        error: null
      });
    },

    saveArpeggiatorPreset: (arpeggiatorId, presetName, padIndex, update = false) => {
      const sequencer = get().sequencer;
      const arpeggiator = sequencer.arpeggiators.find((entry) => entry.id === arpeggiatorId);
      const name = presetName.trim();
      if (!arpeggiator || name.length === 0) {
        return;
      }
      const selectedPad = padIndex ?? arpeggiator.activePad;
      const existingPreset = update ? sequencer.arpeggiatorPresets.find(p => p.id === arpeggiator.padPresetIds[selectedPad] && !p.builtin) : undefined;
      const preset: ArpeggiatorPresetState = {
        id: existingPreset?.id ?? crypto.randomUUID(),
        name,
        builtin: false,
        settings: normalizeArpeggiatorSettings(arpeggiator.pads[selectedPad])
      };
      set({
        sequencer: {
          ...sequencer,
          arpeggiators: sequencer.arpeggiators.map((entry) =>
            entry.id === arpeggiatorId ? { ...entry, presetId: preset.id,
              padPresetIds: entry.padPresetIds.map((id, i) => i === selectedPad ? preset.id : id) } : entry
          ),
          arpeggiatorPresets: normalizeArpeggiatorPresets([...sequencer.arpeggiatorPresets.filter(p => p.id !== preset.id), preset])
        },
        error: null
      });
    },

    syncArpeggiatorRuntime: (updates) => {
      const sequencer = get().sequencer;
      const sequencerRuntime = get().sequencerRuntime;
      if (updates.length === 0) {
        return;
      }

      const byId = new Map(updates.map((update) => [update.arpeggiatorId, update]));
      const nextStatusById = { ...sequencerRuntime.arpeggiatorStatusById };
      for (const arpeggiator of sequencer.arpeggiators) {
        const update = byId.get(arpeggiator.id);
        if (!update) {
          continue;
        }

        const nextHeldNotes =
          update.heldNotes === undefined
            ? arpeggiator.heldNotes
            : update.heldNotes.map((value) => normalizeStepNote(value)).filter((value): value is number => value !== null);
        const nextActiveNote = update.activeNote === undefined ? arpeggiator.activeNote : normalizeStepNote(update.activeNote);
        const nextStepIndex =
          update.stepIndex === undefined ? arpeggiator.stepIndex : Math.max(0, Math.round(update.stepIndex));
        const nextLastVelocity =
          update.lastVelocity === undefined
            ? arpeggiator.lastVelocity
            : update.lastVelocity === null
              ? null
              : normalizeStepVelocity(update.lastVelocity);
        nextStatusById[arpeggiator.id] = {
          status: update.status ?? nextStatusById[arpeggiator.id]?.status,
          heldNotes: nextHeldNotes,
          activeNote: nextActiveNote,
          stepIndex: nextStepIndex,
          lastVelocity: nextLastVelocity
        };
      }

      set({
        sequencerRuntime: {
          ...sequencerRuntime,
          arpeggiatorStatusById: nextStatusById
        }
      });
    },

  };
}
