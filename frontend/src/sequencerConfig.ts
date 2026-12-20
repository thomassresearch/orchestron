import { instrumentPlaybackState } from "./lib/clipArranger/instrumentLanes";
import { withPadAudition, clipRuntimeView, attachClipSchedules, type LivePreviews } from "./lib/clipArranger/runtime";
import { scoreTrackConfig } from "./lib/scoreSequencer";
import { prepareSingerPlayback } from "./lib/singerReadiness";
import { normalizeControllerTargetChannels } from "./lib/midiControllerChannels";
import { compileArrangerTransportSequence } from "./lib/arrangerTransport";
import { buildSequencerStepChordMidiNotes } from "./lib/sequencer";
import {
  MAX_BACKEND_SEQUENCER_NOTE_TRACKS,
  buildSequencerPlaybackRange,
  buildBackendArpeggiatorConfigs,
  buildDrummerRowTrackConfigs,
  enabledForSequencerConfigExport,
  normalizeMidiVelocity,
  transportStepCountFromPerformanceSequencers,
} from "./appOrchestration";
import type { SequencerState, SequencerInstrumentBinding, SessionSequencerConfigRequest } from "./types";

// All musical inputs are explicit so private previews never inherit editor or performance state.
export function compileSequencerConfig(
  compilation: SequencerState,
  bindings: SequencerInstrumentBinding[],
  mode: "runtime" | "export",
  arrangerActive: boolean,
  tooMany: (count: number, max: number) => string,
  previews?: LivePreviews,
  pad: Parameters<typeof withPadAudition>[1] = null,
  singer?: Parameters<typeof prepareSingerPlayback>[2],
): SessionSequencerConfigRequest {
  const resolvedState = withPadAudition(instrumentPlaybackState(clipRuntimeView(compilation, previews), bindings), pad);
  const transportStepCount = transportStepCountFromPerformanceSequencers(
    resolvedState.timing,
    resolvedState.tracks,
    resolvedState.drummerTracks,
    resolvedState.controllerSequencers,
  );
  const playbackRange = buildSequencerPlaybackRange(resolvedState, mode, arrangerActive);
  const exportMode = mode === "export";
  const useRuntimeQueues = !exportMode;
  const melodicTracks = resolvedState.tracks.map((track) => {
    const trackVelocity = 127;
    const transportSequence = compileArrangerTransportSequence(track.padLoopPattern, track.activePad);
    const enabled = enabledForSequencerConfigExport(track, exportMode);
    return {
      track_id: track.id,
      midi_channel: track.midiChannel,
      timing: {
        tempo_bpm: track.timing.tempoBPM,
        meter_numerator: track.timing.meterNumerator,
        meter_denominator: track.timing.meterDenominator,
        steps_per_beat: track.timing.stepsPerBeat,
        beat_rate_numerator: track.timing.beatRateNumerator,
        beat_unit: "meter" as const,
        beat_rate_denominator: track.timing.beatRateDenominator,
      },
      scale_root: track.scaleRoot,
      scale_type: track.scaleType,
      mode: track.mode,
      length_beats: track.lengthBeats,
      velocity: trackVelocity,
      gate_ratio: 0.8,
      sync_to_track_id: track.syncToTrackId,
      active_pad: track.activePad,
      queued_pad: useRuntimeQueues ? track.queuedPad : null,
      pad_loop_enabled: track.padLoopEnabled,
      pad_loop_repeat: track.padLoopRepeat,
      pad_loop_sequence: transportSequence,
      enabled,
      queued_enabled: useRuntimeQueues ? track.queuedEnabled : null,
      pads: track.pads.map((pad, padIndex) => ({
        pad_index: padIndex,
        length_beats: pad.lengthBeats,
        scale_root: pad.scaleRoot,
        scale_type: pad.scaleType,
        mode: pad.mode,
        steps: pad.steps.map((step) => {
          const notes = buildSequencerStepChordMidiNotes(step.note, step.chord, pad.scaleRoot, pad.mode);
          return {
            note: notes.length === 0 ? null : notes.length === 1 ? notes[0] : notes,
            hold: step.hold,
            timing_offset_percent: step.timingOffsetPercent ?? 0,
            strum_direction: step.strumDirection ?? "off",
            strum_spread_percent: step.strumSpreadPercent ?? 0,
            velocity: normalizeMidiVelocity(step.velocity),
          };
        }),
      })),
    };
  });
  const drummerRowTracks = resolvedState.drummerTracks.flatMap((drummerTrack) =>
    buildDrummerRowTrackConfigs(drummerTrack, useRuntimeQueues, exportMode),
  );
  const controllerTracks = resolvedState.controllerSequencers.map((controllerSequencer) => {
    const transportSequence = compileArrangerTransportSequence(
      controllerSequencer.padLoopPattern,
      controllerSequencer.activePad,
    );
    const enabled =
      !controllerSequencer.automationSuspended && enabledForSequencerConfigExport(controllerSequencer, exportMode);
    return {
      track_id: controllerSequencer.id,
      controller_number: controllerSequencer.controllerNumber,
      ...(controllerSequencer.automationTarget
        ? {
            automation_target: {
              instrument_id: controllerSequencer.automationTarget.instrumentId,
              controller_node_ids: controllerSequencer.automationTarget.controllerNodeIds,
            },
          }
        : {}),
      controller_mode: controllerSequencer.controllerMode,
      ...(controllerSequencer.noStartupReset ? { no_startup_reset: true } : {}),
      reset_value: controllerSequencer.resetValue,
      gate_percent: controllerSequencer.gatePercent,
      target_channels: normalizeControllerTargetChannels(controllerSequencer.targetChannels),
      timing: {
        tempo_bpm: controllerSequencer.timing.tempoBPM,
        meter_numerator: controllerSequencer.timing.meterNumerator,
        meter_denominator: controllerSequencer.timing.meterDenominator,
        steps_per_beat: controllerSequencer.timing.stepsPerBeat,
        beat_rate_numerator: controllerSequencer.timing.beatRateNumerator,
        beat_unit: "meter" as const,
        beat_rate_denominator: controllerSequencer.timing.beatRateDenominator,
      },
      length_beats: controllerSequencer.lengthBeats,
      active_pad: controllerSequencer.activePad,
      queued_pad: useRuntimeQueues ? controllerSequencer.queuedPad : null,
      pad_loop_enabled: controllerSequencer.padLoopEnabled,
      pad_loop_repeat: controllerSequencer.padLoopRepeat,
      pad_loop_sequence: transportSequence,
      enabled,
      pads: controllerSequencer.pads.map((pad, padIndex) => ({
        pad_index: padIndex,
        length_beats: pad.lengthBeats,
        ...(pad.curveDurationTicks !== undefined ? { curve_duration_ticks: pad.curveDurationTicks } : {}),
        steps: pad.steps,
        gate_steps: pad.gateSteps,
        keypoints: pad.keypoints.map((keypoint) => ({
          position: keypoint.position,
          value: keypoint.value,
        })),
      })),
    };
  });
  const transportTracks: SessionSequencerConfigRequest["tracks"] =
    melodicTracks.length + drummerRowTracks.length > 0 || controllerTracks.length > 0
      ? [...melodicTracks, ...drummerRowTracks]
      : [
          {
            track_id: "__transport__",
            midi_channel: 1,
            timing: {
              tempo_bpm: resolvedState.timing.tempoBPM,
              meter_numerator: resolvedState.timing.meterNumerator,
              meter_denominator: resolvedState.timing.meterDenominator,
              steps_per_beat: 8,
              beat_unit: "meter",
              beat_rate_numerator: 1,
              beat_rate_denominator: 1,
            },
            scale_root: "C",
            scale_type: "neutral",
            mode: "ionian",
            length_beats: 4,
            velocity: 1,
            gate_ratio: 0.8,
            sync_to_track_id: null,
            active_pad: 0,
            queued_pad: null,
            pad_loop_enabled: true,
            pad_loop_repeat: true,
            pad_loop_sequence: [0],
            enabled: false,
            queued_enabled: null,
            pads: [
              {
                pad_index: 0,
                length_beats: 4,
                steps: Array.from({ length: transportStepCount }, () => ({ note: null, hold: false, velocity: 1 })),
              },
            ],
          },
        ];
  if (transportTracks.length > MAX_BACKEND_SEQUENCER_NOTE_TRACKS) {
    throw new Error(tooMany(transportTracks.length, MAX_BACKEND_SEQUENCER_NOTE_TRACKS));
  }
  const config: SessionSequencerConfigRequest = attachClipSchedules(
    resolvedState,
    {
      timing: {
        tempo_bpm: resolvedState.timing.tempoBPM,
        meter_numerator: resolvedState.timing.meterNumerator,
        meter_denominator: resolvedState.timing.meterDenominator,
        steps_per_beat: 8,
        beat_unit: "meter",
        beat_rate_numerator: 1,
        beat_rate_denominator: 1,
      },
      step_count: transportStepCount,
      ...playbackRange,
      tracks: transportTracks,
      ...(resolvedState.singerTakes ? { singer_takes: structuredClone(resolvedState.singerTakes) } : {}),
      score_tracks: resolvedState.scoreTracks.map((t) => {
        const lane = resolvedState.clipArrangement?.lanes.find(l => l.id === t.id);
        return scoreTrackConfig(t, exportMode, lane?.definitions.filter(d => d.kind === "pattern").map(d => d.name));
      }),
      controller_tracks: controllerTracks,
      arpeggiators: buildBackendArpeggiatorConfigs(compilation, previews, bindings).map((arp, index) => ({
        ...arp,
        enabled:
          exportMode && arp.playback_mode === "arranger"
            ? resolvedState.arpeggiators[index].padLoopEnabled
            : arp.enabled,
      })),
    },
    bindings,
  );
  if (!exportMode && singer) prepareSingerPlayback(resolvedState, bindings, singer, config, previews);
  return config;
}
