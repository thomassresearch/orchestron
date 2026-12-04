import { MIDI_CHANNELS } from "./lib/midiControllerChannels";
import { arpTarget } from "./lib/clipArranger/instrumentLanes";
import { clipAuditionSchedule, clipRuntimeView, runtimeSchedule, type LivePreviews } from "./lib/clipArranger/runtime";
import { expandControlFlowDeletion } from "./lib/controlFlow";
import { deleteAudioGraphItems, resolveStereoMembers } from "./lib/audioBlocks";
import { readInputFormulaMap } from "./lib/graphFormula";
import { audioCopy } from "./lib/audioCopy";
import { stereoCopy } from "./lib/stereoCopy";
import type { EditorSelection } from "./components/ReteNodeEditor";
import {
  arrangerPlaybackBounds,
  compileArrangerTransportSequence
} from "./lib/arrangerTransport";
import type { AppCopy } from "./lib/appUiCopy";
import { sequencerTransportStepsPerBeat, sequencerTransportSubunitsPerStep } from "./lib/sequencer";
import { drummerRowRuntimeTrackId } from "./lib/sequencerRuntime";
import type {
  SequencerInstrumentBinding,
  ArpeggiatorPadState,
  SessionArpeggiatorPadConfig,
  Connection,
  GuiLanguage,
  DrummerSequencerTrackState,
  OpcodeSpec,
  PatchGraph,
  SequencerState,
  SessionArpeggiatorConfigRequest,
  SessionSequencerConfigRequest
} from "./types";

export function connectionKey(connection: Connection): string {
  return `${connection.from_node_id}|${connection.from_port_id}|${connection.to_node_id}|${connection.to_port_id}`;
}

export function pianoRollNoteKey(rollId: string, note: number, channel: number): string {
  return `${rollId}:${channel}:${note}`;
}

export function normalizeMidiChannel(channel: number): number {
  return Math.max(1, Math.min(16, Math.round(channel)));
}

export function normalizeMidiVelocity(velocity: number): number {
  return Math.max(0, Math.min(127, Math.round(velocity)));
}

export function DeferredPageFallback() {
  return (
    <section
      className="min-h-[480px] rounded-2xl border border-slate-700/70 bg-slate-900/70"
      aria-busy="true"
      aria-live="polite"
    />
  );
}

export function DeferredModalFallback() {
  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-950/70 p-4" aria-busy="true" />
  );
}

export function buildBackendArpeggiatorPad(pad: ArpeggiatorPadState): SessionArpeggiatorPadConfig {
  return {
    rate: pad.rate, gate_ratio: pad.gateRatio, swing: pad.swing, octaves: pad.octaves,
    pattern: pad.pattern, velocity_mode: pad.velocityMode, fixed_velocity: pad.fixedVelocity,
    accent_cycle: [], probability: pad.probability, repeats: pad.repeats,
    humanize_ms: pad.humanizeMs, humanize_velocity: pad.humanizeVelocity, transpose: pad.transpose,
    scale_quantize: pad.scaleMode !== "off", scale_root: pad.scaleRoot, scale_type: pad.scaleType, mode: pad.mode,
    length_beats: pad.lengthBeats, octave_traversal: pad.octaveTraversal, scale_mode: pad.scaleMode,
    rotation: pad.rotation, advance_rests: pad.advanceRests, random_seed: pad.randomSeed, random_mode: pad.randomMode,
    steps: pad.steps.map(step => ({ kind: step.kind, note_position: step.notePosition, velocity: step.velocity,
      gate_ratio: step.gateRatio, probability: step.probability, ratchets: step.ratchets }))
  };
}

export function buildBackendArpeggiatorConfigs(authored: SequencerState, previews?: LivePreviews, bindings?: SequencerInstrumentBinding[]): SessionArpeggiatorConfigRequest["arpeggiators"] {
  const state = clipRuntimeView(authored, previews);
  const inputs = new Set(state.arpeggiators.map(a => a.inputChannel));
  return state.arpeggiators.map(arp => {
    const lane = state.clipArrangement?.lanes.find(l => l.id === arp.id);
    const target = lane && bindings ? arpTarget(lane, arp, bindings)?.midiChannel : arp.targetChannel;
    // Keep consuming the reserved input when a target goes missing, even if its channel is reused.
    const suspended = !target || inputs.has(target) || bindings?.some(b => b.midiChannel === arp.inputChannel);
    const output = target && !inputs.has(target) ? target : MIDI_CHANNELS.find(ch => !inputs.has(ch))!;
    return {
      ...(state.livePreviewSlots?.[arp.id] !== undefined ? { live_preview_pad: state.livePreviewSlots[arp.id] } : {}),
      ...(clipAuditionSchedule(state, arp.id) ? { audition_schedule: clipAuditionSchedule(state, arp.id) } : {}),
      ...(state.clipArrangement?.lanes.find(l => l.id === arp.id) ? { clip_schedule: runtimeSchedule(state, state.clipArrangement.lanes.find(l => l.id === arp.id)!) } : {}),
      ...buildBackendArpeggiatorPad(arp.pads[arp.activePad]),
      arpeggiator_id: arp.id, enabled: arp.enabled, input_channel: arp.inputChannel, target_channel: output,
      latch: false, restart_mode: arp.restartMode, playback_mode: arp.playbackMode, processing_mode: suspended ? "mute" : arp.processingMode,
      hold_mode: arp.holdMode, launch_quantize: arp.launchQuantize, active_pad: arp.activePad,
      pad_loop_enabled: arp.padLoopEnabled, pad_loop_repeat: arp.padLoopRepeat,
      pad_loop_sequence: compileArrangerTransportSequence(arp.padLoopPattern, arp.activePad),
      pads: arp.pads.map(buildBackendArpeggiatorPad)
    };
  });
}

export type DeleteSelectionDialogState = {
  groupIds: string[];
  nodeIds: string[];
  connectionKeys: string[];
  itemLabels: string[];
};

export type DeletePatchDialogState = {
  patchId: string;
  patchName: string;
  nodeCount: number;
  connectionCount: number;
};

export function sanitizeFileBaseName(value: string, fallback: string, extensionPatterns: RegExp[]): string {
  let normalizedValue = value.trim();
  for (const pattern of extensionPatterns) {
    normalizedValue = normalizedValue.replace(pattern, "");
  }

  const normalized = normalizedValue
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return normalized.length > 0 ? normalized : fallback;
}

export function sanitizeCsdFileBaseName(value: string): string {
  return sanitizeFileBaseName(value, "orchestron_instrument", [/\.csd$/i]);
}

export function sanitizePerformanceFileBaseName(value: string): string {
  return sanitizeFileBaseName(value, "orchestron_performance", [/\.orch\.zip$/i, /\.orch\.json$/i, /\.json$/i]);
}

export function sanitizeInstrumentDefinitionFileBaseName(value: string): string {
  return sanitizeFileBaseName(
    value,
    "orchestron_instrument",
    [/\.orch\.instrument\.zip$/i, /\.orch\.instrument\.json$/i, /\.json$/i]
  );
}

export function transportStepCountFromPerformanceSequencers(
  timing: SequencerState["timing"],
  melodicTracks: Array<{ stepCount: number; pads?: Array<{ stepCount: number }> }>,
  drummerTracks: Array<{ stepCount: number; pads?: Array<{ stepCount: number }> }>,
  controllerSequencers: Array<{ stepCount: number; pads?: Array<{ stepCount: number }> }> = []
): number {
  void melodicTracks;
  void drummerTracks;
  void controllerSequencers;
  return sequencerTransportStepsPerBeat(timing);
}

export const UNBOUNDED_PLAYBACK_END_STEP = 1_000_000_000;
export const MAX_BACKEND_SEQUENCER_NOTE_TRACKS = 128;

export function trackShouldRunContinuously(
  track: {
    enabled: boolean;
    padLoopEnabled: boolean;
    padLoopRepeat: boolean;
  }
): boolean {
  return track.enabled && (!track.padLoopEnabled || track.padLoopRepeat);
}

export function buildSequencerPlaybackRange(
  state: SequencerState,
  mode: "runtime" | "export",
  arrangerActive: boolean
): Pick<SessionSequencerConfigRequest, "playback_start_step" | "playback_end_step" | "playback_loop" | "playback_loop_subunits"> {
  const bounds = arrangerPlaybackBounds(state);
  if (mode === "export") {
    return { playback_start_step: 0, playback_end_step: bounds.arrangementEndStep, playback_loop: false };
  }
  // Lane repeat settings cannot extend a song started by the arranger.
  const unbounded = !arrangerActive && !bounds.playbackLoop && (
    [...state.tracks, ...state.scoreTracks].some(trackShouldRunContinuously) ||
    state.drummerTracks.some(trackShouldRunContinuously) ||
    state.controllerSequencers.some(trackShouldRunContinuously) ||
    state.arpeggiators.some(arp => arp.playbackMode === "arranger" && arp.padLoopEnabled && arp.padLoopRepeat)
  );
  const start = bounds.playbackStartStep, end = bounds.playbackEndStep;
  const ticks = sequencerTransportSubunitsPerStep();
  return {
    playback_start_step: Math.floor(start),
    playback_end_step: unbounded ? UNBOUNDED_PLAYBACK_END_STEP : Math.ceil(end),
    ...(!Number.isInteger(start) || !Number.isInteger(end) ? {
      playback_loop_subunits: [Math.round(start * ticks), Math.round(end * ticks)] as [number, number]
    } : {}),
    playback_loop: bounds.playbackLoop
  };
}

export function enabledForSequencerConfigExport(
  track: {
    enabled: boolean;
    padLoopEnabled: boolean;
  },
  exportMode: boolean
): boolean {
  return exportMode && track.padLoopEnabled ? true : track.enabled;
}

export function hasEnabledPerformanceSequencer(state: SequencerState): boolean {
  return (
    [...state.tracks, ...state.scoreTracks].some((track) => track.enabled || track.queuedEnabled === true) ||
    state.drummerTracks.some((track) => track.enabled || track.queuedEnabled === true) ||
    state.controllerSequencers.some((controllerSequencer) => controllerSequencer.enabled)
  );
}

export function buildDrummerRowTrackConfigs(
  drummerTrack: DrummerSequencerTrackState,
  queueRuntimeState = true,
  exportMode = false
): SessionSequencerConfigRequest["tracks"] {
  const trackVelocity = 127;
  const transportSequence = compileArrangerTransportSequence(drummerTrack.padLoopPattern, drummerTrack.activePad);
  const enabled = enabledForSequencerConfigExport(drummerTrack, exportMode);
  return drummerTrack.rows.map((row) => ({
    track_id: drummerRowRuntimeTrackId(drummerTrack.id, row.id),
    midi_channel: drummerTrack.midiChannel,
    timing: {
      tempo_bpm: drummerTrack.timing.tempoBPM,
      meter_numerator: drummerTrack.timing.meterNumerator,
      meter_denominator: drummerTrack.timing.meterDenominator,
      steps_per_beat: drummerTrack.timing.stepsPerBeat,
      beat_rate_numerator: drummerTrack.timing.beatRateNumerator,
      beat_unit: "meter",
      beat_rate_denominator: drummerTrack.timing.beatRateDenominator
    },
    length_beats: drummerTrack.lengthBeats,
    velocity: trackVelocity,
    gate_ratio: 0.8,
    sync_to_track_id: null,
    active_pad: drummerTrack.activePad,
    queued_pad: queueRuntimeState ? drummerTrack.queuedPad : null,
    pad_loop_enabled: drummerTrack.padLoopEnabled,
    pad_loop_repeat: drummerTrack.padLoopRepeat,
    pad_loop_sequence: transportSequence,
    enabled,
    queued_enabled: queueRuntimeState ? drummerTrack.queuedEnabled : null,
    pads: drummerTrack.pads.map((pad, padIndex) => {
      const padRow = pad.rows.find((candidate) => candidate.rowId === row.id);
      return {
        pad_index: padIndex,
        length_beats: pad.lengthBeats,
        steps: Array.from({ length: pad.stepCount }, (_, stepIndex) => {
          const cell = padRow?.steps?.[stepIndex];
          if (cell?.active !== true) {
            return {
              note: null,
              hold: false,
              velocity: normalizeMidiVelocity(cell?.velocity ?? 127)
            };
          }
          return {
            note: row.key,
            timing_offset_percent: cell.timingOffsetPercent ?? 0,
            ratchets: cell.ratchets ?? 1,
            ratchet_end_velocity: cell.ratchetEndVelocity ?? null,
            hold: false,
            velocity: normalizeMidiVelocity(cell.velocity)
          };
        })
      };
    })
  }));
}

export function patchGraphHasOpcode(graph: PatchGraph, opcode: string): boolean {
  return graph.nodes.some((node) => node.opcode === opcode);
}


export function buildGraphSelectionDeletePlan(
  graph: PatchGraph,
  selection: EditorSelection,
  opcodes: OpcodeSpec[],
  copy: Pick<AppCopy, "deleteSelectionDialogOpcodeItem" | "deleteSelectionDialogConnectionItem">,
  language: GuiLanguage = "english",
  requestedGroupIds: string[] = []
): DeleteSelectionDialogState {
  const groupNodes = (graph.audio_interface?.groups ?? []).filter((g) => requestedGroupIds.includes(g.id)).flatMap((g) => resolveStereoMembers(graph, g).nodes.map((n) => n.id));
  const nodeIds = expandControlFlowDeletion(graph, [...selection.nodeIds, ...groupNodes]);
  const nodeIdSet = new Set(nodeIds);
  const selectedConnectionKeySet = new Set(selection.connections.map((connection) => connectionKey(connection)));
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const opcodeByName = new Map(opcodes.map((opcode) => [opcode.name, opcode]));
  const itemLabels: string[] = [];
  const connectionKeys: string[] = [];

  for (const nodeId of nodeIds) {
    const node = nodeById.get(nodeId);
    if (!node) {
      continue;
    }
    const opcodeName = opcodeByName.get(node.opcode)?.name ?? node.opcode;
    itemLabels.push(copy.deleteSelectionDialogOpcodeItem(opcodeName, node.id));
  }

  for (const connection of graph.connections) {
    const key = connectionKey(connection);
    const removedWithNode =
      nodeIdSet.has(connection.from_node_id) || nodeIdSet.has(connection.to_node_id);
    if (!removedWithNode && !selectedConnectionKeySet.has(key)) {
      continue;
    }

    connectionKeys.push(key);
    itemLabels.push(
      copy.deleteSelectionDialogConnectionItem(
        `${connection.from_node_id}.${connection.from_port_id}`,
        `${connection.to_node_id}.${connection.to_port_id}`
      )
    );
  }

  const next = deleteAudioGraphItems(graph, nodeIds, selection.connections, requestedGroupIds);
  const groupIds = (graph.audio_interface?.groups ?? []).filter((g) => !next.audio_interface?.groups.some((other) => other.id === g.id)).map((g) => g.id);
  for (const group of graph.audio_interface?.groups ?? []) {
    if (groupIds.includes(group.id)) itemLabels.push(`${audioCopy(language)("mapping")}: ${group.name} (${group.ports.join(" / ")})`);
  }
  const nextFormulas = readInputFormulaMap(next.ui_layout);
  for (const key of Object.keys(readInputFormulaMap(graph.ui_layout))) {
    if (!nextFormulas[key]) itemLabels.push(`${stereoCopy(language)("formula")}: ${key}`);
  }
  return { groupIds, nodeIds, connectionKeys, itemLabels };
}


export function applyGraphSelectionDeletePlan(graph: PatchGraph, plan: DeleteSelectionDialogState): PatchGraph {
  return deleteAudioGraphItems(graph, plan.nodeIds, graph.connections.filter((c) => plan.connectionKeys.includes(connectionKey(c))), plan.groupIds);
}
