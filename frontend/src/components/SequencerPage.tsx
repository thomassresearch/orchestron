import { hasPerformanceChanges } from "../store/performanceChanges";
import { confirmDelete } from "../lib/confirmDelete";
import { ProjectFolders } from "./sequencer/ProjectFolders";
import { ProjectHistory } from "./sequencer/ProjectHistory";
import { MarkovGenerator } from "./sequencer/MarkovGenerator";
import { useRackSelection } from "./sequencer/useRackSelection";
import { MixWorkspace } from "./sequencer/MixWorkspace";
import { LiveLauncher } from "./sequencer/LiveLauncher";
import "./sequencer/workspace.css";
import { createMidiInstrumentLookup, laneMidiLabel, MIDI_CHANNELS, midiChannelOptionLabel, type MidiDevice } from "../lib/midiControllerChannels";
import { liveCopy } from "./sequencer/liveCopy";
import { MelodicPatternActions } from "./sequencer/MelodicPatternActions";
import { PatternSettings, PatternToolbar } from "./sequencer/PatternEditor";
import { LegacyArrange, type LegacyPadAction } from "./sequencer/LegacyArrange";
import { PerformWorkspace, type DeviceEditorRenderer, type ViewNavigation } from "./sequencer/PerformWorkspace";
import { ClipTransport } from "./clipArranger/ClipTransport";
import { useContext } from "react";
import { LaneOutputButtons } from "./sequencer/LaneOutputButtons";
import { addScoreTrack } from "../store/scoreActions";
import { addClipLane } from "../store/clipActions";
import { ClipPerformance } from "./clipArranger/ClipPerformance";
import { isClipArrangerEnabled } from "../lib/clipArranger/feature";
import { ClipEditingContext, useSinglePatternEditor } from "./clipArranger/context";
import { clipCopy } from "./clipArranger/copy";
import { migrateClipArrangement } from "../lib/clipArranger/migration";
import { commitClipArrangement } from "../store/clipActions";
import { ScoreSequencers } from "./sequencer/ScoreSequencers";
import { ControllerSequencerStepEditor, controllerModeCopy } from "./sequencer/ControllerSequencerStepEditor";
import { draggedBadge, stepChord, useScratchpad, badgeLabel } from "../lib/keyboardScratchpad";
import { scratchCopy } from "./sequencer/scratchpadCopy";
import { MelodicStepProperties, melodicStepCopy } from "./sequencer/MelodicStepProperties";
import { DrummerRatchetControl, drummerRatchetCopy, drummerCellDescription } from "./sequencer/DrummerRatchetControl";
import { BeatGroupHeaders, SequencerTimingControls, TempoInput } from "./sequencer/SequencerTimingControls";
import { sequencerStepBoundary } from "../lib/sequencerTimingPresentation";
import { transportStartButtonClass, transportStopButtonClass } from "./sequencer/transportButtonStyles";
import { PatternWorkspace } from "./sequencer/PatternWorkspace";
import { ArrangerSpeaker } from "./sequencer/ArrangerSpeaker";
import { melodicPadHasSound, drummerPadHasSound, controllerPadHasContent } from "../lib/patternWorkspace";
import { PATTERN_ITEM_COLORS, patternPadClass } from "../lib/patternItemPresentation";
import { PerformanceAuditionControls } from "./sequencer/PerformanceAudition";
import { sequencerEditingView } from "../store/sequencerEdits";
import { NoteTimingControl, noteTimingCopy, timingDescription } from "./sequencer/NoteTimingControl";
import { normalizeTimingOffset } from "../lib/sequencer";
import { ArpeggiatorEditor } from "./sequencer/ArpeggiatorEditor";
import { MidiChannelSelector } from "./sequencer/MidiChannelSelector";
import { arpeggiatorCopy } from "./sequencer/arpeggiatorCopy";
import { arpTarget, missingNoteInstrument, noteLaneOwnerId } from "../lib/clipArranger/instrumentLanes";
import { useAppStore } from "../store/useAppStore";
import { useSongPlaybackState } from "../hooks/useSongPlaybackState";
import { pianoRollFollowingTheories } from "../lib/pianoRollFollowing";
import { EditorDetails, OpenArrangerContext, PerformanceEditorProvider, usePerformanceEditorState, useStepProperties, RetainedScroll, type EditorOwner, type PerformView } from "./sequencer/PerformanceEditorState";
import { PerformanceDeviceName } from "./sequencer/PerformanceDeviceName";
import { performanceDeviceDisplayName, type PerformanceDeviceKind } from "../lib/performanceDeviceNames";
import { CollapsiblePanel, type PanelCollapseState } from "./CollapsiblePanel";
import { PatchPicker } from "./PatchPicker";
import { PerformanceControllerRack, PerformanceControllerSyncStatus } from "./sequencer/PerformanceControllerRack";
import { SamplePlayerRack } from "./sequencer/SamplePlayerRack";
import { sampleCopy } from "../lib/sampleCopy";
import { AdaptiveInstrumentRack } from "./sequencer/AdaptiveInstrumentRack";
import { PerformMixer } from "./PerformMixer";
import { audioCopy } from "../lib/audioCopy";
import { canReorderRackInstruments, groupRackInstruments, type RackInstrumentBindingRow } from "../lib/rackOrdering";
import { Fragment, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ChangeEvent,
  CSSProperties,
  DragEvent as ReactDragEvent,
  PointerEvent as ReactPointerEvent
} from "react";

import {
  buildSequencerChordOptions,
  buildSequencerNoteOptions,
  linkedScaleTypeForMode,
  parseSequencerScaleValue,
  resolveScaleRoot,
  SEQUENCER_MODE_OPTIONS,
  SEQUENCER_SCALE_OPTIONS,
  sequencerTransportSubunitCount,
  sequencerTransportSubunitDurationSeconds,
  sequencerTransportSubunitsPerLocalStep,
  sequencerTransportSubunitsPerStep,
  sequencerTransportStepsPerBeat,
} from "../lib/sequencer";
import { HelpIconButton } from "./HelpIconButton";
import { MultitrackArranger } from "./MultitrackArranger";
import {
  MODE_LABELS,
  SCALE_TYPE_LABELS,
  SEQUENCER_UI_COPY,
  type SequencerUiCopy
} from "./sequencer/sequencerUiCopy";
import { MidiControllerKnob } from "./sequencer/MidiControllerKnob";
import { ControllerSequencerCurveEditor } from "./sequencer/ControllerSequencerCurveEditor";
import type { SequencerPageProps } from "./sequencer/sequencerPageContracts";
import {
  PianoRollKeyboard,
  buildSequencerPitchClassOptions,
  chordColorBorderClass,
  chordColorTextClass,
  chordOptionInlineStyle,
  midiNoteOctave,
  midiNotePitchClass,
  pianoKeyNoteName,
  sequencerMidiNoteFromPitchClassOctave,
  type PianoRollHighlightTheory
} from "./sequencer/PianoRollKeyboard";
import type {
  DrummerSequencerTrackState,
  SequencerChord,
  SequencerMode,
  SequencerScaleRoot,
  SequencerScaleType,
  SequencerState,
  SequencerStepState,
  SequencerTrackState
} from "../types";

const MIXED_SELECT_VALUE = "__mixed__";
const SEQUENCER_PAD_DRAG_MIME = "application/x-visualcsound-sequencer-pad";
const SEQUENCER_TRACK_DRAG_MIME = "application/x-visualcsound-sequencer-track";
const RACK_INSTRUMENT_DRAG_MIME = "application/x-orchestron-rack-instrument";
const SEQUENCER_STEP_DRAG_MIME = "application/x-visualcsound-sequencer-step";
const PAD_TRANSPOSE_LONG_PRESS_MS = 350;


type SequencerPadDragPayload = {
  trackId: string;
  padIndex: number;
};

type SequencerTrackDragPayload = {
  trackId: string;
};

type SequencerStepDragPayload = {
  trackId: string;
  stepIndex: number;
};

type DrummerVelocityDragState = {
  trackId: string;
  rowId: string;
  stepIndex: number;
  velocity: number;
};


function trackStateLabel(
  track: Pick<SequencerTrackState, "enabled" | "queuedEnabled">,
  isPlaying: boolean,
  ui: Pick<SequencerUiCopy, "trackQueuedStart" | "trackQueuedStop" | "running" | "stopped">
): string {
  if (isPlaying && track.queuedEnabled === true) {
    return ui.trackQueuedStart;
  }
  if (isPlaying && track.queuedEnabled === false) {
    return ui.trackQueuedStop;
  }
  return isPlaying && track.enabled ? ui.running : ui.stopped;
}

function previousNonRestNote(steps: SequencerStepState[], fromIndex: number): number | null {
  for (let index = fromIndex - 1;index >= 0;index -= 1) {
    const note = steps[index]?.note;
    if (typeof note === "number") {
      return note;
    }
  }
  return null;
}

function parseSequencerPadDragPayload(event: ReactDragEvent): SequencerPadDragPayload | null {
  const raw =
    event.dataTransfer.getData(SEQUENCER_PAD_DRAG_MIME) || event.dataTransfer.getData("text/plain");
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<SequencerPadDragPayload>;
    if (typeof parsed.trackId !== "string" || typeof parsed.padIndex !== "number" || !Number.isFinite(parsed.padIndex)) {
      return null;
    }
    return {
      trackId: parsed.trackId,
      padIndex: Math.round(parsed.padIndex)
    };
  } catch {
    return null;
  }
}

function dragEventHasMimeType(event: ReactDragEvent, mimeType: string): boolean {
  const types = event.dataTransfer?.types;
  if (!types) {
    return false;
  }
  return Array.from(types).includes(mimeType);
}

function parseSequencerTrackDragPayload(event: ReactDragEvent): SequencerTrackDragPayload | null {
  const raw =
    event.dataTransfer.getData(SEQUENCER_TRACK_DRAG_MIME) || event.dataTransfer.getData("text/plain");
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<
      SequencerTrackDragPayload & { padIndex?: unknown; stepIndex?: unknown }
    >;
    if (
      typeof parsed.trackId !== "string" ||
      parsed.trackId.trim().length === 0 ||
      parsed.padIndex !== undefined ||
      parsed.stepIndex !== undefined
    ) {
      return null;
    }
    return { trackId: parsed.trackId };
  } catch {
    return null;
  }
}

function parseSequencerStepDragPayload(event: ReactDragEvent): SequencerStepDragPayload | null {
  const raw =
    event.dataTransfer.getData(SEQUENCER_STEP_DRAG_MIME) || event.dataTransfer.getData("text/plain");
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<SequencerStepDragPayload>;
    if (
      typeof parsed.trackId !== "string" ||
      typeof parsed.stepIndex !== "number" ||
      !Number.isFinite(parsed.stepIndex)
    ) {
      return null;
    }
    return {
      trackId: parsed.trackId,
      stepIndex: Math.round(parsed.stepIndex)
    };
  } catch {
    return null;
  }
}

function sequencerAbsoluteTransportStepValue(sequencer: Pick<SequencerState, "playhead" | "cycle" | "stepCount">): number {
  return Math.max(0, Math.floor(sequencer.cycle) * Math.max(1, Math.floor(sequencer.stepCount)) + Math.floor(sequencer.playhead));
}

function localStepFromTransportPosition(
  track:
    | Pick<SequencerTrackState, "timing" | "lengthBeats" | "stepCount">
    | Pick<DrummerSequencerTrackState, "timing" | "lengthBeats" | "stepCount">,
  absoluteTransportSubunit: number,
  runtimePadStartSubunit?: number | null
): number {
  const boundedStepCount = Math.max(1, Math.round(track.stepCount));
  const boundedTransportSubunitCount = Math.max(
    1,
    Math.round(sequencerTransportSubunitCount(track.timing, track.lengthBeats))
  );
  const anchorSubunit =
    typeof runtimePadStartSubunit === "number" && Number.isFinite(runtimePadStartSubunit)
      ? Math.floor(runtimePadStartSubunit)
      : 0;
  const transportOffset =
    (((Math.floor(absoluteTransportSubunit) - anchorSubunit) % boundedTransportSubunitCount) +
      boundedTransportSubunitCount) %
    boundedTransportSubunitCount;
  const transportSubunitsPerLocalStep = Math.max(1, Math.round(sequencerTransportSubunitsPerLocalStep(track.timing)));
  return Math.min(boundedStepCount - 1, Math.floor(transportOffset / transportSubunitsPerLocalStep));
}

function displayedLocalStepFromPlayback(
  track:
    | Pick<
      SequencerTrackState,
      "timing" | "lengthBeats" | "stepCount" | "runtimeLocalStep" | "runtimePadStartSubunit"
    >
    | Pick<
      DrummerSequencerTrackState,
      "timing" | "lengthBeats" | "stepCount" | "runtimeLocalStep" | "runtimePadStartSubunit"
    >,
  absoluteTransportSubunit: number,
  isPlaying: boolean
): number {
  if (isPlaying && typeof track.runtimePadStartSubunit === "number" && Number.isFinite(track.runtimePadStartSubunit)) {
    return localStepFromTransportPosition(track, absoluteTransportSubunit, track.runtimePadStartSubunit);
  }
  if (typeof track.runtimeLocalStep === "number" && Number.isFinite(track.runtimeLocalStep)) {
    return ((Math.round(track.runtimeLocalStep) % Math.max(1, Math.round(track.stepCount))) +
      Math.max(1, Math.round(track.stepCount))) %
      Math.max(1, Math.round(track.stepCount));
  }
  return localStepFromTransportPosition(track, absoluteTransportSubunit);
}


function scaleLabelFor(
  scaleRoot: SequencerScaleRoot,
  scaleType: SequencerScaleType,
  scaleTypeLabels: Record<SequencerScaleType, string>
): string {
  return scaleTypeLabels[scaleType].length > 0 ? `${scaleRoot} ${scaleTypeLabels[scaleType]}` : scaleRoot;
}


function useSequencerPageContext({
  collapsedPanels,
  onPanelCollapsedChange,
  data,
  instrumentActions,
  performanceActions,
  transportActions,
  melodicTrackActions,
  drummerTrackActions,
  pianoRollActions,
  midiControllerActions,
  controllerSequencerActions,
  arpeggiatorActions,
  onHelpRequest
}: SequencerPageProps) {
  const {
    guiLanguage,
    patches,
    performances,
    instrumentBindings,
    sequencer: suppliedSequencer,
    sequencerTransportSubunit: suppliedTransportSubunit,
    currentPerformanceId,
    performanceName,
    performanceDescription,
    instrumentsRunning,
    sessionState,
    midiInputName,
    transportError
  } = data;
  const audibleSubunit = suppliedSequencer.isPlaying ? data.readPlaybackTransportSubunit?.() : null;
  const sequencerTransportSubunit = audibleSubunit ?? suppliedTransportSubunit;
  const absoluteStep = Math.floor(sequencerTransportSubunit / sequencerTransportSubunitsPerStep());
  const sequencer = audibleSubunit == null ? suppliedSequencer : {
    ...suppliedSequencer,
    playhead: absoluteStep % Math.max(1, suppliedSequencer.stepCount),
    cycle: Math.floor(absoluteStep / Math.max(1, suppliedSequencer.stepCount))
  };
  const {
    onAddInstrument,
    onRemoveInstrument,
    onInstrumentReorder,
    onInstrumentPatchChange,
    onInstrumentChannelChange,
    onStartInstruments,
    onStopInstruments
  } = instrumentActions;
  const {
    onRenamePerformanceDevice,
    onPerformanceNameChange,
    onPerformanceDescriptionChange,
    onNewPerformance,
    onSavePerformance,
    onClonePerformance,
    onDeletePerformance,
    onLoadPerformance,
    onExportConfig,
    onExportCsdMidi,
    onExportCsdScore,
    onImportConfig
  } = performanceActions;
  const {
    onBpmChange,
    onSequencerCycleRewind,
    onSequencerCycleForward,
    onSequencerTransportStart,
    onSequencerTransportStop,
    onSequencerArrangerLoopSelectionChange
  } = transportActions;
  const {
    onAddSequencerTrack,
    onRemoveSequencerTrack,
    onSequencerTrackEnabledChange,
    onSequencerTrackChannelChange,
    onSequencerTrackSyncTargetChange,
    onSequencerTrackScaleChange,
    onSequencerTrackModeChange,
    onSequencerTrackMeterNumeratorChange,
    onSequencerTrackMeterDenominatorChange,
    onSequencerTrackStepsPerBeatChange,
    onSequencerTrackBeatRateChange,
    onSequencerTrackStepCountChange,
    onSequencerTrackStepNoteChange,
    onSequencerTrackStepChordChange,
    onSequencerTrackStepHoldChange,
    onSequencerTrackStepVelocityChange,
    onSequencerTrackStepTimingOffsetChange,
    onSequencerTrackStepStrumChange,
    onSequencerTrackStepCopy,
    onSequencerTrackClearSteps,
    onSequencerTrackReorder,
    onSequencerPadPress,
    onSequencerPadCopy,
    onSequencerPadTransposeShort,
    onSequencerPadTransposeLong,
    onSequencerTrackPadLoopEnabledChange,
    onSequencerTrackPadLoopRepeatChange,
    onSequencerTrackPadLoopPatternChange
  } = melodicTrackActions;
  const {
    onAddDrummerSequencerTrack,
    onRemoveDrummerSequencerTrack,
    onDrummerSequencerTrackEnabledChange,
    onDrummerSequencerTrackChannelChange,
    onDrummerSequencerTrackMeterNumeratorChange,
    onDrummerSequencerTrackMeterDenominatorChange,
    onDrummerSequencerTrackStepsPerBeatChange,
    onDrummerSequencerTrackBeatRateChange,
    onDrummerSequencerTrackStepCountChange,
    onDrummerSequencerRowAdd,
    onDrummerSequencerRowRemove,
    onDrummerSequencerRowKeyChange,
    onDrummerSequencerRowKeyPreview,
    onDrummerSequencerCellToggle,
    onDrummerSequencerCellVelocityChange,
    onDrummerSequencerCellTimingOffsetChange,
    onDrummerSequencerCellRatchetsChange,
    onDrummerSequencerTrackClearSteps,
    onDrummerSequencerPadPress,
    onDrummerSequencerPadCopy,
    onDrummerSequencerTrackPadLoopEnabledChange,
    onDrummerSequencerTrackPadLoopRepeatChange,
    onDrummerSequencerTrackPadLoopPatternChange
  } = drummerTrackActions;
  const {
    onAddPianoRoll,
    onRemovePianoRoll,
    onPianoRollEnabledChange,
    onPianoRollMidiChannelChange,
    onPianoRollVelocityChange,
    onPianoRollAutoChordEnabledChange,
    onPianoRollAutoChordSizeChange,
    onPianoRollScaleChange,
    onPianoRollModeChange,
    onPianoRollNoteOn,
    onPianoRollNoteOff
  } = pianoRollActions;
  const {
    onAddMidiController,
    onRemoveMidiController,
    onMidiControllerGestureChange,
    onMidiControllerEnabledChange,
    onMidiControllerNumberChange,
    onMidiControllerTargetChannelsChange,
    onMidiControllerValueChange
  } = midiControllerActions;
  const {
    onAddControllerSequencer,
    onRemoveControllerSequencer,
    onControllerSequencerEnabledChange,
    onControllerSequencerNumberChange,
    onControllerSequencerModeChange,
    onControllerSequencerResetValueChange,
    onControllerSequencerGatePercentChange,
    onControllerSequencerStepChange,
    onControllerSequencerTargetChannelsChange,
    onControllerSequencerMeterNumeratorChange,
    onControllerSequencerMeterDenominatorChange,
    onControllerSequencerStepsPerBeatChange,
    onControllerSequencerBeatRateChange,
    onControllerSequencerPadPress,
    onControllerSequencerPadCopy,
    onControllerSequencerClearSteps,
    onControllerSequencerPadLoopEnabledChange,
    onControllerSequencerPadLoopRepeatChange,
    onControllerSequencerPadLoopPatternChange,
    onControllerSequencerStepCountChange,
    onControllerSequencerKeypointAdd,
    onControllerSequencerKeypointChange,
    onControllerSequencerKeypointRemove
  } = controllerSequencerActions;
  const {
    onAddArpeggiator,
    onRemoveArpeggiator,
    onArpeggiatorCommand,
    onArpeggiatorEnabledChange,
    onArpeggiatorChange,
    onArpeggiatorPresetApply,
    onArpeggiatorPresetSave
  } = arpeggiatorActions;
  const performanceChanged = useAppStore(hasPerformanceChanges);
  const ui = SEQUENCER_UI_COPY[guiLanguage];
  const modeLabels = MODE_LABELS[guiLanguage];
  const scaleTypeLabels = SCALE_TYPE_LABELS[guiLanguage];
  const modeOptions = useMemo(
    () =>
      SEQUENCER_MODE_OPTIONS.map((option) => ({
        ...option,
        label: modeLabels[option.value]
      })),
    [modeLabels]
  );
  const scaleOptions = useMemo(
    () =>
      SEQUENCER_SCALE_OPTIONS.map((option) => ({
        ...option,
        label: scaleTypeLabels[option.type].length > 0 ? `${option.root} ${scaleTypeLabels[option.type]}` : option.root
      })),
    [scaleTypeLabels]
  );
  const localizedSessionState = useMemo(() => {
    if (sessionState === "running") {
      return ui.running;
    }
    if (sessionState === "idle") {
      return ui.stopped;
    }
    return sessionState;
  }, [sessionState, ui.running, ui.stopped]);
  const patchById = useMemo(() => new Map(patches.map((patch) => [patch.id, patch])), [patches]);
  const lookupInstrument = useMemo(() => createMidiInstrumentLookup(instrumentBindings, patchById, sequencer.arpeggiators),
    [instrumentBindings, patchById, sequencer.arpeggiators]);
  const instrumentName = (device: MidiDevice) => lookupInstrument(device) || liveCopy(guiLanguage)("noInstrument");
  const rackInstrumentRows = useMemo(() => groupRackInstruments(instrumentBindings, patchById), [instrumentBindings, patchById]);
  const totalPerformDevices =
    sequencer.tracks.length + sequencer.scoreTracks.length +
    sequencer.drummerTracks.length +
    sequencer.controllerSequencers.length +
    sequencer.arpeggiators.length +
    sequencer.pianoRolls.length +
    sequencer.midiControllers.length;
  const canRemovePerformDevice = totalPerformDevices > 1;
  const selectedPerformance = useMemo(
    () => performances.find((performance) => performance.id === currentPerformanceId) ?? null,
    [currentPerformanceId, performances]
  );
  const deletePerformanceTargetName =
    selectedPerformance?.name.trim() ||
    performanceName.trim() ||
    (currentPerformanceId ? `#${currentPerformanceId}` : ui.current);
  const renderDeviceName = (kind: PerformanceDeviceKind, device: { id: string; name: string }, fallback: string) => (
    <PerformanceDeviceName key={`${kind}:${device.id}`} kind={kind}
      device={device} fallback={fallback} sequencer={sequencer} guiLanguage={guiLanguage} onRename={onRenamePerformanceDevice} />
  );
  const configFileInputRef = useRef<HTMLInputElement | null>(null);
  const [deletePerformanceDialogOpen, setDeletePerformanceDialogOpen] = useState(false);
  useEffect(() => { if (collapsedPanels.rack) setDeletePerformanceDialogOpen(false); }, [collapsedPanels.rack]);
  const [linkedPadLoopStepPosition, setLinkedPadLoopStepPosition] = usePerformanceEditorState<number | null>("page", "linkedPadLoopStepPosition", null);
  const triggerConfigLoad = useCallback(() => {
    configFileInputRef.current?.click();
  }, []);
  useEffect(() => {
    if (!deletePerformanceDialogOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setDeletePerformanceDialogOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [deletePerformanceDialogOpen]);
  useEffect(() => {
    if (currentPerformanceId) {
      return;
    }
    setDeletePerformanceDialogOpen(false);
  }, [currentPerformanceId]);
  const handleStartAll = useCallback(() => {
    onSequencerTransportStart();
  }, [onSequencerTransportStart]);
  const handleStopAll = useCallback(() => {
    onSequencerTransportStop(false);
  }, [onSequencerTransportStop]);
  const handleStopAllAndResetTransport = useCallback(() => {
    onSequencerTransportStop(true);
  }, [onSequencerTransportStop]);
  const arrangerCopy = useMemo(
    () => ({
      title: ui.multitrackArrangerTitle,
      deviceSummary: ui.multitrackArrangerDeviceSummary,
      zoomFit: ui.zoomFit,
      zoomOut: ui.zoomOut,
      zoomIn: ui.zoomIn,
      instrumentColumn: ui.multitrackArrangerInstrumentColumn,
      timelineColumn: ui.multitrackArrangerTimelineColumn,
      transportRewind: ui.multitrackArrangerTransportRewind,
      transportStop: ui.multitrackArrangerTransportStop,
      transportPlay: ui.multitrackArrangerTransportPlay,
      transportFastForward: ui.multitrackArrangerTransportFastForward,
      selectionRuler: ui.multitrackArrangerSelectionRuler,
      selectionHint: ui.multitrackArrangerSelectionHint,
      clearSelection: ui.multitrackArrangerClearSelection,
      dragToken: ui.multitrackArrangerDragToken,
      melodicSequencerWithIndex: ui.sequencerWithIndex,
      drummerSequencerWithIndex: ui.drummerSequencerWithIndex,
      controllerSequencerWithIndex: ui.controllerSequencerWithIndex,
      contextMenuAddPad: ui.multitrackArrangerContextMenuAddPad,
      contextMenuAddGroup: ui.multitrackArrangerContextMenuAddGroup,
      contextMenuAddSuperGroup: ui.multitrackArrangerContextMenuAddSuperGroup,
      contextMenuCopy: ui.multitrackArrangerContextMenuCopy,
      contextMenuPaste: ui.multitrackArrangerContextMenuPaste,
      contextMenuGroup: ui.multitrackArrangerContextMenuGroup,
      contextMenuSuperGroup: ui.multitrackArrangerContextMenuSuperGroup,
      contextMenuUngroup: ui.multitrackArrangerContextMenuUngroup,
      contextMenuRemove: ui.multitrackArrangerContextMenuRemove,
      contextMenuNoGroups: ui.multitrackArrangerContextMenuNoGroups,
      contextMenuNoSuperGroups: ui.multitrackArrangerContextMenuNoSuperGroups,
      contextMenuPasteDisabled: ui.multitrackArrangerContextMenuPasteDisabled,
      contextMenuInsertAtEnd: ui.multitrackArrangerContextMenuInsertHint
    }),
    [ui]
  );
  const handleConfigFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file) {
        return;
      }
      onImportConfig(file);
      event.target.value = "";
    },
    [onImportConfig]
  );
  const openDeletePerformanceDialog = useCallback(() => {
    if (!currentPerformanceId) {
      return;
    }
    setDeletePerformanceDialogOpen(true);
  }, [currentPerformanceId]);
  const closeDeletePerformanceDialog = useCallback(() => {
    setDeletePerformanceDialogOpen(false);
  }, []);
  const confirmDeletePerformance = useCallback(() => {
    setDeletePerformanceDialogOpen(false);
    onDeletePerformance();
  }, [onDeletePerformance]);
  const transportStateClass =
    "rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-slate-300";
  const controlLabelClass = "text-[10px] uppercase tracking-[0.18em] text-slate-400";
  const controlFieldClass =
    "rounded-lg border border-slate-600 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 outline-none ring-accent/40 transition focus:ring";
  const rackAssignmentButtonClass =
    "rounded-md border px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] transition disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-800/60 disabled:text-slate-500";
  const rackAssignmentSelectClass =
    "rounded-md border border-slate-600 bg-slate-950 px-2 py-1 text-xs text-slate-100 outline-none ring-accent/40 transition focus:ring disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-900 disabled:text-slate-500";
  const rackAssignmentNumberInputClass =
    "w-full rounded-md border border-slate-600 bg-slate-950 px-2 py-1 text-xs text-slate-100 outline-none ring-accent/40 transition focus:ring disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-900 disabled:text-slate-500";
  return {
    performanceChanged,
    rackInstrumentRows,
    instrumentName,
    onInstrumentReorder,
    guiLanguage,
    ui,
    performanceName,
    onPerformanceNameChange,
    performanceDescription,
    onPerformanceDescriptionChange,
    currentPerformanceId,
    instrumentsRunning,
    onLoadPerformance,
    performances,
    onNewPerformance,
    onClonePerformance,
    onSavePerformance,
    onExportConfig,
    onExportCsdMidi,
    onExportCsdScore,
    triggerConfigLoad,
    openDeletePerformanceDialog,
    instrumentBindings,
    patchById,
    patches,
    onInstrumentPatchChange,
    rackAssignmentSelectClass,
    onInstrumentChannelChange,
    rackAssignmentNumberInputClass,
    onRemoveInstrument,
    rackAssignmentButtonClass,
    sequencer,
    scaleTypeLabels,
    modeLabels,
    sequencerTransportSubunit,
    onSequencerTrackReorder,
    onHelpRequest,
    renderDeviceName,
    transportStateClass,
    onSequencerTrackEnabledChange,
    transportStopButtonClass,
    transportStartButtonClass,
    onSequencerTrackClearSteps,
    onRemoveSequencerTrack,
    canRemovePerformDevice,
    controlLabelClass,
    onSequencerTrackChannelChange,
    controlFieldClass,
    onSequencerTrackSyncTargetChange,
    onSequencerTrackScaleChange,
    scaleOptions,
    onSequencerTrackModeChange,
    modeOptions,
    onSequencerTrackMeterNumeratorChange,
    onSequencerTrackMeterDenominatorChange,
    onSequencerTrackStepsPerBeatChange,
    onSequencerTrackBeatRateChange,
    onSequencerTrackStepCountChange,
    linkedPadLoopStepPosition,
    setLinkedPadLoopStepPosition,
    onSequencerTrackPadLoopEnabledChange,
    onSequencerTrackPadLoopRepeatChange,
    onSequencerTrackPadLoopPatternChange,
    onSequencerPadPress,
    onSequencerPadCopy,
    onSequencerPadTransposeShort,
    onSequencerTrackStepCopy,
    onSequencerTrackStepHoldChange,
    onSequencerTrackStepNoteChange,
    onSequencerTrackStepChordChange,
    onSequencerTrackStepVelocityChange,
    onSequencerTrackStepTimingOffsetChange,
    onSequencerTrackStepStrumChange,
    onSequencerPadTransposeLong,
    onDrummerSequencerTrackEnabledChange,
    onDrummerSequencerTrackClearSteps,
    onDrummerSequencerRowAdd,
    onRemoveDrummerSequencerTrack,
    onDrummerSequencerTrackChannelChange,
    onDrummerSequencerTrackMeterNumeratorChange,
    onDrummerSequencerTrackMeterDenominatorChange,
    onDrummerSequencerTrackStepsPerBeatChange,
    onDrummerSequencerTrackBeatRateChange,
    onDrummerSequencerTrackStepCountChange,
    onDrummerSequencerTrackPadLoopEnabledChange,
    onDrummerSequencerTrackPadLoopRepeatChange,
    onDrummerSequencerTrackPadLoopPatternChange,
    onDrummerSequencerPadPress,
    onDrummerSequencerPadCopy,
    onDrummerSequencerRowKeyChange,
    onDrummerSequencerRowKeyPreview,
    onDrummerSequencerRowRemove,
    onDrummerSequencerCellToggle,
    onDrummerSequencerCellVelocityChange,
    onDrummerSequencerCellTimingOffsetChange,
    onDrummerSequencerCellRatchetsChange,
    onControllerSequencerEnabledChange,
    onControllerSequencerClearSteps,
    onRemoveControllerSequencer,
    onControllerSequencerNumberChange,
    onControllerSequencerModeChange,
    onControllerSequencerResetValueChange,
    onControllerSequencerGatePercentChange,
    onControllerSequencerStepChange,
    onControllerSequencerTargetChannelsChange,
    onControllerSequencerMeterNumeratorChange,
    onControllerSequencerMeterDenominatorChange,
    onControllerSequencerStepsPerBeatChange,
    onControllerSequencerBeatRateChange,
    onControllerSequencerStepCountChange,
    onControllerSequencerPadLoopEnabledChange,
    onControllerSequencerPadLoopRepeatChange,
    onControllerSequencerPadLoopPatternChange,
    onControllerSequencerPadPress,
    onControllerSequencerPadCopy,
    onControllerSequencerKeypointAdd,
    onControllerSequencerKeypointChange,
    onControllerSequencerKeypointRemove,
    onArpeggiatorCommand,
    onArpeggiatorEnabledChange,
    onRemoveArpeggiator,
    onArpeggiatorChange,
    onArpeggiatorPresetApply,
    onArpeggiatorPresetSave,
    onPianoRollEnabledChange,
    onRemovePianoRoll,
    onPianoRollMidiChannelChange,
    onPianoRollScaleChange,
    onPianoRollModeChange,
    onPianoRollVelocityChange,
    onPianoRollAutoChordEnabledChange,
    onPianoRollAutoChordSizeChange,
    onPianoRollNoteOn,
    onPianoRollNoteOff,
    onMidiControllerNumberChange,
    onMidiControllerTargetChannelsChange,
    onMidiControllerGestureChange,
    onMidiControllerEnabledChange,
    onRemoveMidiController,
    onMidiControllerValueChange,
    configFileInputRef,
    handleConfigFileChange,
    collapsedPanels,
    onPanelCollapsedChange,
    localizedSessionState,
    onAddInstrument,
    onStartInstruments,
    onStopInstruments,
    transportError,
    onBpmChange,
    onAddSequencerTrack,
    onAddDrummerSequencerTrack,
    onAddControllerSequencer,
    onAddArpeggiator,
    onAddPianoRoll,
    onAddMidiController,
    arrangerCopy,
    handleStartAll,
    handleStopAll,
    handleStopAllAndResetTransport,
    onSequencerCycleRewind,
    onSequencerCycleForward,
    onSequencerArrangerLoopSelectionChange,
    midiInputName,
    deletePerformanceDialogOpen,
    closeDeletePerformanceDialog,
    deletePerformanceTargetName,
    confirmDeletePerformance,
  };
}
const WorkspaceShell = lazy(() => import("./sequencer/WorkspaceShell"));

export function SequencerPage(props: SequencerPageProps) {
  const generation = useAppStore(state => state.performanceWorkspaceGeneration);
  const routes = useAppStore(state => state.audioGraph.routes);
  const owners: EditorOwner[] = ['page', 'rack', 'arranger', 'mixer',
    ...[...props.data.sequencer.tracks, ...props.data.sequencer.scoreTracks, ...props.data.sequencer.drummerTracks, ...props.data.sequencer.controllerSequencers, ...props.data.sequencer.arpeggiators, ...props.data.sequencer.pianoRolls, ...props.data.sequencer.midiControllers].map(device => `device:${device.id}` as const),
    ...props.data.instrumentBindings.map(binding => `binding:${binding.id}` as const),
    ...routes.map(route => `route:${route.id}` as const)];
  return <PerformanceEditorProvider key={generation} owners={owners} retainedStore={props.editorStore}>
    {props.performWorkspace ? <PerformWorkspace language={props.data.guiLanguage}>{(view, navigate) =>
      <WorkspacePage view={view} navigate={navigate} {...props} />
    }</PerformWorkspace> : <OpenArrangerContext.Provider value={() => props.onPanelCollapsedChange("arranger", false)}>
      <SequencerPageContent {...props} />
    </OpenArrangerContext.Provider>}
  </PerformanceEditorProvider>;
}
type WorkspaceLocation = { view: PerformView; navigate: ViewNavigation };

function WorkspacePage({ view, navigate, ...props }: SequencerPageProps & WorkspaceLocation) {
  const [panels, setPanels] = usePerformanceEditorState<Partial<PanelCollapseState>>("page", "collapsedPanels", {});
  return <OpenArrangerContext.Provider value={destination => navigate("arrange", destination)}>
    <SequencerPageContent {...props} view={view} navigate={navigate} collapsedPanels={{ ...props.collapsedPanels, ...panels }}
      onPanelCollapsedChange={(panel, closed) => setPanels(previous => ({ ...previous, [panel]: closed }))} />
  </OpenArrangerContext.Provider>;
}

function SequencerPageContent(props: SequencerPageProps & (WorkspaceLocation | { view?: undefined; navigate?: undefined })) {
  const sampleUploads = useAppStore(state => state.sampleUploads);
  const loading = useAppStore(state => state.loading);
  const context = useSequencerPageContext(props);
  const {
    instrumentName,
    configFileInputRef,
    handleConfigFileChange,
    ui,
    collapsedPanels,
    onPanelCollapsedChange,
    onHelpRequest,
    guiLanguage,
    transportStateClass,
    localizedSessionState,
    onAddInstrument,
    instrumentsRunning,
    rackAssignmentButtonClass,
    onStartInstruments,
    transportStartButtonClass,
    onStopInstruments,
    transportStopButtonClass,
    transportError,
    sequencer,
    controlLabelClass,
    onBpmChange,
    controlFieldClass,
    onAddSequencerTrack,
    onAddDrummerSequencerTrack,
    onAddControllerSequencer,
    onAddArpeggiator,
    onAddPianoRoll,
    onAddMidiController,
    arrangerCopy,
    patches,
    handleStartAll,
    handleStopAll,
    handleStopAllAndResetTransport,
    onSequencerCycleRewind,
    onSequencerCycleForward,
    onSequencerArrangerLoopSelectionChange,
    midiInputName,
    deletePerformanceDialogOpen,
    closeDeletePerformanceDialog,
    deletePerformanceTargetName,
    confirmDeletePerformance,
  } = context;
  const { view } = props;
  const showArrange = !view || view === "arrange";
  const showLive = !view || view === "live";

  const renderDeviceEditor: DeviceEditorRenderer = (kind, id, state) => {
    const selected = {
      ...state,
      tracks: state.tracks.filter(track => track.id === id),
      scoreTracks: state.scoreTracks.filter(track => track.id === id),
      drummerTracks: state.drummerTracks.filter(track => track.id === id),
      controllerSequencers: state.controllerSequencers.filter(track => track.id === id),
      arpeggiators: state.arpeggiators.filter(track => track.id === id)
    };
    const editorContext = { ...context, sequencer: selected };
    switch (kind) {
      case "sequencer": return <MelodicSequencersBody context={editorContext} />;
      case "drummer": return <DrummerSequencersBody context={editorContext} />;
      case "controller": return <ControllerSequencersBody context={editorContext} />;
      case "arpeggiator": return <ArpeggiatorsBody context={editorContext} />;
      case "score": return <ScoreSequencers onHelpRequest={onHelpRequest} sequencer={selected} language={guiLanguage}
        collapsed={false} onCollapse={() => {}} readPosition={props.data.readPlaybackTransportSubunit} />;
    }
  };
  const pianoPanel = (<CollapsiblePanel unmountOnCollapse
          title={ui.pianoRolls}
          collapsed={collapsedPanels.piano}
          onCollapsedChange={(collapsed) => onPanelCollapsedChange("piano", collapsed)}
          className="mt-4 rounded-xl border border-emerald-800/45 bg-slate-950/85 p-3"
          titleClassName="text-emerald-200"
          help={onHelpRequest ? <HelpIconButton guiLanguage={guiLanguage} onClick={() => onHelpRequest("sequencer_piano_rolls")} /> : null}
          actions={!sequencer.clipArrangement ? <button
            type="button"
            onClick={() => { onPanelCollapsedChange("piano", false); onAddPianoRoll(); }}
            className="rounded-md border border-accent/60 bg-accent/15 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent transition hover:bg-accent/25"
          >
            {ui.addPianoRoll}
          </button> : null}
        >
          <PianoRollsBody context={context} />
        </CollapsiblePanel>);
  const addDevice = { sequencer: onAddSequencerTrack, drummer: onAddDrummerSequencerTrack, controller: onAddControllerSequencer, arpeggiator: onAddArpeggiator, score: () => addScoreTrack("Score") };
  const hasLegacyTracks = sequencer.tracks.length + sequencer.scoreTracks.length + sequencer.drummerTracks.length + sequencer.controllerSequencers.length + sequencer.arpeggiators.length > 0;
  const legacyTimeline = (selectPad?: LegacyPadAction, openPad?: LegacyPadAction) => hasLegacyTracks && (
          <MultitrackArranger
            sharedTransport={!!view}
            collapsed={collapsedPanels.arranger}
            onCollapsedChange={(collapsed) => onPanelCollapsedChange("arranger", collapsed)}
            guiLanguage={guiLanguage}
            copy={arrangerCopy}
            sequencer={sequencer}
            instrumentName={instrumentName}
            onTransportPlay={handleStartAll}
            onTransportStop={handleStopAll}
            onTransportStopDoubleClick={handleStopAllAndResetTransport}
            onTransportRewind={onSequencerCycleRewind}
            onTransportFastForward={onSequencerCycleForward}
            onArrangerLoopSelectionChange={onSequencerArrangerLoopSelectionChange}
            onArrangementRangeChange={(updates, action) => useAppStore.getState().applyArrangementRangeEdit(updates, action)}
            onSelectPad={selectPad}
            onEditPad={openPad ?? ((kind) => onPanelCollapsedChange(kind === "sequencer" ? "melodic" : kind === "score" ? "score" : kind === "drummer" ? "drummer" : kind === "controller" ? "controller" : "arpeggiators", false))}
            onHelpRequest={onHelpRequest}
          />
  );
  const overview = <>
        {!view && <CollapsiblePanel unmountOnCollapse
          title={ui.instrumentRack}
          collapsed={collapsedPanels.rack}
          onCollapsedChange={(collapsed) => onPanelCollapsedChange("rack", collapsed)}
          className="rounded-xl border border-cyan-800/45 bg-slate-950/85 p-3"
          titleClassName="text-cyan-200"
          help={onHelpRequest ? <HelpIconButton guiLanguage={guiLanguage} onClick={() => onHelpRequest("sequencer_instrument_rack")} /> : null}
          actions={<>
            <span className={transportStateClass}>{ui.state}: {localizedSessionState}</span>
            <button
              type="button"
              onClick={() => { onPanelCollapsedChange("rack", false); onAddInstrument(); }}
              disabled={instrumentsRunning}
              className={`${rackAssignmentButtonClass} border-accent/60 bg-accent/15 text-accent hover:bg-accent/25`}
            >
              {ui.addInstrument}
            </button>
            {!view && <div className="ml-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onStartInstruments}
                disabled={instrumentsRunning || sampleUploads > 0}
                className={transportStartButtonClass}
              >
                {ui.startInstruments}
              </button>
              <button
                type="button"
                onClick={onStopInstruments}
                disabled={!instrumentsRunning}
                className={transportStopButtonClass}
              >
                {ui.stopInstruments}
              </button>
            </div>}
          </>}
          collapsedSummary={<RackSummary context={context} />}
        >
          <RackBody context={context} showProject={!view} />
        </CollapsiblePanel>}

        {view === "mix" && <MixWorkspace navigate={props.navigate} language={guiLanguage} running={instrumentsRunning} onStop={onStopInstruments} onAdd={onAddInstrument} patches={patches}
          rack={<RackBody context={context} showProject={false} selectable />} />}

        {!view && <PerformMixer onStop={onStopInstruments} onHelpRequest={onHelpRequest} />}

        {!view && transportError && (
          <div className="mt-3 rounded-xl border border-rose-500/60 bg-rose-950/50 px-3 py-2 font-mono text-xs text-rose-200">
            {transportError}
          </div>
        )}

        {!view && <div className="mt-4 rounded-lg border border-sky-900/55 bg-slate-900/65 p-2.5">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <div className="text-xs uppercase tracking-[0.2em] text-slate-400">{ui.globalSequencerClock}</div>
            <span className={transportStateClass}>{sequencer.isPlaying ? ui.running : ui.stopped}</span>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className={controlLabelClass}>{ui.bpm}</span>
              <TempoInput className={`${controlFieldClass} w-24`} bpm={sequencer.timing.tempoBPM} onChange={onBpmChange} />
            </label>
          </div>
        </div>}

        {showArrange && (sequencer.clipArrangement ? <ClipPerformance language={guiLanguage} instrumentName={instrumentName} onHelpRequest={onHelpRequest}
          laneControls={id => <LaneOutputButtons id={id} language={guiLanguage} showControllers={false} />}
          position={(sequencer.cycle * sequencer.stepCount + sequencer.playhead) * sequencerTransportSubunitsPerStep()} onSeek={step => onSequencerArrangerLoopSelectionChange(sequencer.arrangerLoopSelection, step)}
          onLoopChange={onSequencerArrangerLoopSelectionChange}
          transport={!view && <ClipTransport language={guiLanguage} copy={arrangerCopy} onPlay={handleStartAll} onPause={handleStopAll} onStop={handleStopAllAndResetTransport} onRewind={onSequencerCycleRewind} onForward={onSequencerCycleForward} />}
          onAddLane={(source, destination) => { try { return addClipLane(source, addDevice[source], destination); } catch (e) { useAppStore.setState({ error: String(e) }); } }}
          renderEditor={renderDeviceEditor} /> : <>
        {isClipArrangerEnabled() && <button className="mt-3 rounded border border-cyan-700 px-3 py-2 text-xs text-cyan-200" onClick={() => {
          const result = migrateClipArrangement(useAppStore.getState().sequencer);
          if (result.model) {
            // Export a recoverable original before introducing the new authored format.
            const original = useAppStore.getState().buildSequencerConfigSnapshot();
            const url = URL.createObjectURL(new Blob([JSON.stringify(original, null, 2)], { type: "application/json" }));
            const anchor = document.createElement("a"); anchor.href = url; anchor.download = "orchestron-before-clip-migration.json"; anchor.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            commitClipArrangement(result.model, clipCopy(guiLanguage).title);
            if (!useAppStore.getState().sequencer.pianoRolls.length) onAddPianoRoll();
          }
          else useAppStore.setState({ error: `${clipCopy(guiLanguage).compatibility}: ${result.reasons.join(", ")}` });
        }}>{clipCopy(guiLanguage).convertToClips}</button>}
        </>)}
        {!view && !sequencer.clipArrangement && <>
        <CollapsiblePanel unmountOnCollapse
          title={ui.sequencers}
          collapsed={collapsedPanels.melodic}
          onCollapsedChange={(collapsed) => onPanelCollapsedChange("melodic", collapsed)}
          className="mt-4 rounded-xl border border-sky-800/45 bg-slate-950/85 p-3"
          titleClassName="text-sky-200"
          help={onHelpRequest ? <HelpIconButton guiLanguage={guiLanguage} onClick={() => onHelpRequest("sequencer_tracks")} /> : null}
          actions={<button
            type="button"
            onClick={() => { onPanelCollapsedChange("melodic", false); onAddSequencerTrack(); }}
            className="rounded-md border border-accent/60 bg-accent/15 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent transition hover:bg-accent/25"
          >
            {ui.addSequencer}
          </button>}
        >
          <MelodicSequencersBody context={context} />
        </CollapsiblePanel>

        <ScoreSequencers onHelpRequest={onHelpRequest} sequencer={props.data.sequencer} language={guiLanguage} collapsed={collapsedPanels.score} onCollapse={v => onPanelCollapsedChange("score", v)} readPosition={props.data.readPlaybackTransportSubunit} />

        <CollapsiblePanel unmountOnCollapse
          title={ui.drummerSequencers}
          collapsed={collapsedPanels.drummer}
          onCollapsedChange={(collapsed) => onPanelCollapsedChange("drummer", collapsed)}
          className="mt-4 rounded-xl border border-rose-800/45 bg-slate-950/85 p-3"
          titleClassName="text-rose-200"
          help={onHelpRequest ? <HelpIconButton guiLanguage={guiLanguage} onClick={() => onHelpRequest("sequencer_drummer_sequencer")} /> : null}
          actions={<button
            type="button"
            onClick={() => { onPanelCollapsedChange("drummer", false); onAddDrummerSequencerTrack(); }}
            className="rounded-md border border-accent/60 bg-accent/15 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent transition hover:bg-accent/25"
          >
            {ui.addDrummerSequencer}
          </button>}
        >
          <DrummerSequencersBody context={context} />
        </CollapsiblePanel>

        <CollapsiblePanel unmountOnCollapse
          title={ui.controllerSequencers}
          collapsed={collapsedPanels.controller}
          onCollapsedChange={(collapsed) => onPanelCollapsedChange("controller", collapsed)}
          className="mt-4 rounded-xl border border-teal-800/45 bg-slate-950/85 p-3"
          titleClassName="text-teal-200"
          help={onHelpRequest ? <HelpIconButton guiLanguage={guiLanguage} onClick={() => onHelpRequest("sequencer_controller_sequencer")} /> : null}
          actions={<button
            type="button"
            onClick={() => { onPanelCollapsedChange("controller", false); onAddControllerSequencer(); }}
            className="rounded-md border border-accent/60 bg-accent/15 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent transition hover:bg-accent/25"
          >
            {ui.addControllerSequencer}
          </button>}
        >
          <ControllerSequencersBody context={context} />
        </CollapsiblePanel>

        <CollapsiblePanel unmountOnCollapse
          title={ui.arpeggiators}
          collapsed={collapsedPanels.arpeggiators}
          onCollapsedChange={(collapsed) => onPanelCollapsedChange("arpeggiators", collapsed)}
          className="mt-4 rounded-xl border border-cyan-800/45 bg-slate-950/85 p-3"
          titleClassName="text-cyan-200"
          help={onHelpRequest ? <HelpIconButton guiLanguage={guiLanguage} onClick={() => onHelpRequest("sequencer_arpeggiator")} /> : null}
          actions={<button
            type="button"
            onClick={() => { onPanelCollapsedChange("arpeggiators", false); onAddArpeggiator(); }}
            disabled={instrumentsRunning || sequencer.arpeggiators.length >= 8}
            className="rounded-md border border-accent/60 bg-accent/15 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent transition hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {ui.addArpeggiator}
          </button>}
        >
          <ArpeggiatorsBody context={context} />
        </CollapsiblePanel>

        </>}

        {view === "live" && <LiveLauncher language={guiLanguage} sequencer={sequencer} instrumentName={context.instrumentName} renderEditor={renderDeviceEditor} engineRunning={instrumentsRunning} actions={context} canRemove={context.canRemovePerformDevice} add={kind => addDevice[kind]()} />}
        {showLive && <>
        {!view && pianoPanel}

        <CollapsiblePanel unmountOnCollapse
          title={ui.midiControllers(sequencer.midiControllers.length)}
          collapsed={collapsedPanels.midi}
          onCollapsedChange={(collapsed) => onPanelCollapsedChange("midi", collapsed)}
          className="mt-4 rounded-xl border border-violet-800/45 bg-slate-950/85 p-3"
          titleClassName="text-violet-200"
          help={onHelpRequest ? <HelpIconButton guiLanguage={guiLanguage} onClick={() => onHelpRequest("sequencer_midi_controllers")} /> : null}
          actions={<button
            type="button"
            onClick={() => { onPanelCollapsedChange("midi", false); onAddMidiController(); }}
            disabled={sequencer.midiControllers.length >= 6}
            className="rounded-md border border-accent/60 bg-accent/15 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent transition hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {ui.addController}
          </button>}
        >
          <MidiControllersBody context={context} live={view === "live"} />
        </CollapsiblePanel>

        </>}
        {showArrange && !sequencer.clipArrangement && (view && props.navigate
          ? <LegacyArrange language={guiLanguage} instrumentName={instrumentName} sequencer={sequencer} add={kind => addDevice[kind]()} navigate={props.navigate} renderEditor={renderDeviceEditor}
              onSourceChange={(kind, id, enabled) => {
                switch (kind) {
                  case "sequencer": return context.onSequencerTrackPadLoopEnabledChange(id, enabled);
                  case "drummer": return context.onDrummerSequencerTrackPadLoopEnabledChange(id, enabled);
                  case "controller": return context.onControllerSequencerPadLoopEnabledChange(id, enabled);
                  case "score": return useAppStore.getState().commitArrangerEdit("source", [{ id, kind, source: enabled }]);
                  case "arpeggiator": return context.onArpeggiatorChange(id, { padLoopEnabled: enabled });
                }
              }}>{legacyTimeline}</LegacyArrange>
          : legacyTimeline())}

        {!view && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-700 bg-slate-950/80 px-2.5 py-1.5 text-xs text-slate-300">
          <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono">
            {ui.playhead(sequencer.playhead, sequencer.stepCount)}
          </span>
          <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono">
            {ui.cycle(sequencer.cycle)}
          </span>
          <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono">
            {ui.midiInput(midiInputName ?? ui.none)}
          </span>
        </div>}
    </>;
  return <>
    <input
          ref={configFileInputRef}
          type="file"
          accept="application/json,.json,.orch.json,.zip,.orch.zip,application/zip,application/x-zip-compressed"
          className="hidden"
          onChange={handleConfigFileChange}
        />
    {view ? <WorkspaceShell diagnostics={props.data.browserAudioDiagnostics} view={view} navigate={props.navigate} language={guiLanguage} name={context.performanceName || ui.performanceName} unsavedLabel={context.performanceChanged ? ui.unsavedPerformance : undefined}
      project={<ProjectControls context={context} hideSave />}
      save={<button className="ws-save" disabled={!context.performanceChanged || loading || sampleUploads > 0} onClick={context.onSavePerformance}>{ui.savePerformance}</button>}
      engine={<button className="ws-engine" aria-pressed={instrumentsRunning} disabled={!instrumentsRunning && sampleUploads > 0}
        onClick={instrumentsRunning ? onStopInstruments : onStartInstruments}>{instrumentsRunning ? ui.stopInstruments : ui.startInstruments}</button>}
      onHelpRequest={onHelpRequest}
      session={localizedSessionState} midi={ui.midiInput(midiInputName ?? ui.none)} error={transportError}
      onSeek={onSequencerArrangerLoopSelectionChange} onTempo={onBpmChange}
      transport={<ClipTransport language={guiLanguage} copy={arrangerCopy} onRewind={onSequencerCycleRewind} onForward={onSequencerCycleForward}
        onPlay={handleStartAll} onPause={handleStopAll} onStop={handleStopAllAndResetTransport} />}
      keyboard={<PianoRollsBody context={context} compact />}>
      {overview}
    </WorkspaceShell> : <section className="rounded-2xl border border-slate-700/70 bg-slate-900/70 p-3 shadow-glow">{overview}</section>}

      {deletePerformanceDialogOpen ? (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
          onClick={closeDeletePerformanceDialog}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-performance-dialog-title"
            className="w-full max-w-md rounded-2xl border border-rose-500/35 bg-slate-900/95 p-4 shadow-[0_24px_80px_rgba(2,6,23,0.65)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-1 text-sm font-semibold uppercase tracking-[0.14em] text-rose-200">
              {ui.deletePerformanceDialogTitle}
            </div>
            <div
              id="delete-performance-dialog-title"
              className="mb-2 rounded-lg border border-slate-700 bg-slate-950/85 px-3 py-2 text-sm text-slate-100"
            >
              {deletePerformanceTargetName}
            </div>
            <p className="mb-4 text-xs text-slate-300">
              {ui.deletePerformanceDialogMessage(deletePerformanceTargetName)}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={closeDeletePerformanceDialog}
                className="rounded-md border border-slate-500 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-300 hover:text-white"
              >
                {ui.cancel}
              </button>
              <button
                type="button"
                onClick={confirmDeletePerformance}
                className="rounded-md border border-rose-500/60 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-500/25"
              >
                {ui.deletePerformance}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>;
}
function ProjectControls({ context, hideSave = false }: { context: ReturnType<typeof useSequencerPageContext>; hideSave?: boolean }) {
  const sampleUploads = useAppStore(s => s.sampleUploads);
  const loading = useAppStore(s => s.loading);
  const {
    ui,
    performanceName,
    onPerformanceNameChange,
    performanceDescription,
    onPerformanceDescriptionChange,
    currentPerformanceId,
    instrumentsRunning,
    onLoadPerformance,
    onNewPerformance,
    onClonePerformance,
    onSavePerformance,
    onExportConfig,
    onExportCsdMidi,
    onExportCsdScore,
    triggerConfigLoad,
    openDeletePerformanceDialog,
  } = context;
  return <>
    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <label className="flex flex-col gap-1">
        <span className="text-[10px] uppercase tracking-[0.18em] text-slate-400">{ui.performanceName}{context.performanceChanged && <span title={ui.unsavedPerformance} aria-label={ui.unsavedPerformance} role="img"> *</span>}</span>
        <input
          value={performanceName}
          onChange={(event) => onPerformanceNameChange(event.target.value)}
          placeholder={ui.performanceNamePlaceholder}
          className="rounded-md border border-slate-600 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 outline-none ring-accent/40 transition focus:ring"
        />
      </label>

      <label className="flex min-w-0 flex-col gap-1">
        <span className="text-[10px] uppercase tracking-[0.18em] text-slate-400">{ui.description}</span>
        <textarea
          value={performanceDescription}
          onChange={(event) => onPerformanceDescriptionChange(event.target.value)}
          placeholder={ui.performanceDescriptionPlaceholder}
          rows={3}
          wrap="soft"
          title={performanceDescription}
          className="w-full resize-none overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-slate-600 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 outline-none ring-accent/40 transition focus:ring"
        />
      </label>

    </div>
    <ProjectFolders key={currentPerformanceId} loadLabel={ui.loadPerformance} currentLabel={ui.current}
      running={instrumentsRunning} load={onLoadPerformance} />

    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={onNewPerformance}
        disabled={loading || instrumentsRunning}
        className="rounded-md border border-slate-500 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-300 hover:text-white"
      >
        {ui.newPerformance}
      </button>
      <button
        type="button"
        onClick={onClonePerformance}
        disabled={loading || instrumentsRunning || sampleUploads > 0}
        className="rounded-md border border-slate-500 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-300 hover:text-white"
      >
        {ui.clonePerformance}
      </button>

      {!hideSave && <button
        type="button"
        onClick={onSavePerformance}
        disabled={!context.performanceChanged || loading || sampleUploads > 0}
        className="rounded-md border border-mint/55 bg-mint/15 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-mint transition enabled:hover:bg-mint/25 disabled:opacity-50"
      >
        {ui.savePerformance}
      </button>}
      <button
        type="button"
        onClick={onExportConfig}
        disabled={sampleUploads > 0}
        className="rounded-md border border-slate-500 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-300 hover:text-white"
      >
        {ui.export}
      </button>
      <button
        type="button"
        onClick={onExportCsdMidi}
        disabled={sampleUploads > 0}
        className="rounded-md border border-slate-500 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-300 hover:text-white"
      >
        {ui.exportCsdMidi}
      </button>
      <button
        type="button"
        onClick={onExportCsdScore}
        disabled={sampleUploads > 0}
        className="rounded-md border border-slate-500 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-300 hover:text-white"
      >
        {ui.exportCsdScore}
      </button>
      <button
        type="button"
        onClick={triggerConfigLoad}
        disabled={loading || instrumentsRunning}
        className="rounded-md border border-slate-500 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-300 hover:text-white"
      >
        {ui.import}
      </button>
      <button
        type="button"
        onClick={openDeletePerformanceDialog}
        disabled={loading || !currentPerformanceId}
        className="rounded-md border border-rose-500/60 bg-rose-500/15 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {ui.deletePerformance}
      </button>
    </div>
    {hideSave && <ProjectHistory key={currentPerformanceId} projectId={currentPerformanceId} running={instrumentsRunning} />}
  </>;
}

function RackBody({ context, showProject, selectable = false }: { context: ReturnType<typeof useSequencerPageContext>; showProject: boolean; selectable?: boolean }) {
  const sampleUploads = useAppStore(state => state.sampleUploads);
  const arps = useAppStore(state => state.sequencer.arpeggiators);
  const {
    rackInstrumentRows,
    onInstrumentReorder,
    guiLanguage,
    ui,
    instrumentsRunning,
    instrumentBindings,
    patchById,
    patches,
    onInstrumentPatchChange,
    rackAssignmentSelectClass,
    onInstrumentChannelChange,
    rackAssignmentNumberInputClass,
    onRemoveInstrument,
    rackAssignmentButtonClass,
  } = context;
  const { ids, picker } = useRackSelection();
  const [draggedBindingId, setDraggedBindingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: "before" | "after" } | null>(null);
  const clearDrag = useCallback(() => { setDraggedBindingId(null); setDropTarget(null); }, []);
  useEffect(clearDrag, [clearDrag, instrumentsRunning, instrumentBindings, patchById]);
  useEffect(() => {
    if (!draggedBindingId) return;
    const cancel = (event: KeyboardEvent) => { if (event.key === "Escape") clearDrag(); };
    window.addEventListener("keydown", cancel);
    return () => window.removeEventListener("keydown", cancel);
  }, [draggedBindingId, clearDrag]);
  const acceptsDrop = (event: ReactDragEvent, targetId: string) => !instrumentsRunning && !!draggedBindingId &&
    dragEventHasMimeType(event, RACK_INSTRUMENT_DRAG_MIME) &&
    canReorderRackInstruments(instrumentBindings, patchById, draggedBindingId, targetId);
  const dropPosition = (event: ReactDragEvent): "before" | "after" => {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY >= rect.top + rect.height / 2 ? "after" : "before";
  };
  const renderRackInstrumentRow = ({ binding, index }: RackInstrumentBindingRow) => {
    const selectedPatch = patchById.get(binding.patchId);
    const isAlwaysOn = selectedPatch?.always_on === true;
    const name = selectedPatch?.name ?? `${audioCopy(guiLanguage)("missing")}: ${binding.patchId}`;
    const cardClassName = isAlwaysOn
      ? "rounded-lg border border-blue-800/80 bg-[#020817] px-2 py-2 shadow-[inset_0_1px_0_rgba(59,130,246,0.16)]"
      : "rounded-lg border border-slate-600/80 bg-slate-800/75 px-2 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]";

    return (
      <div key={binding.id} data-rack-binding-id={binding.id} data-selected={selectable && ids.includes(binding.id) || undefined}
        className={`relative ${cardClassName}`}
        onDragOver={event => {
          if (!acceptsDrop(event, binding.id)) { setDropTarget(null); return; }
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          const position = dropPosition(event);
          setDropTarget(current => current?.id === binding.id && current.position === position ? current : { id: binding.id, position });
        }}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null);
        }}
        onDrop={event => {
          if (!acceptsDrop(event, binding.id)) { clearDrag(); return; }
          event.preventDefault();
          try {
            const payload: unknown = JSON.parse(event.dataTransfer.getData(RACK_INSTRUMENT_DRAG_MIME));
            if (payload && typeof payload === "object" && "bindingId" in payload && typeof payload.bindingId === "string" && payload.bindingId === draggedBindingId) {
              onInstrumentReorder(payload.bindingId, binding.id, dropPosition(event));
            }
          } catch { /* Ignore malformed or unrelated drag data. */ }
          clearDrag();
        }}
      >
        {dropTarget?.id === binding.id && !instrumentsRunning && <div aria-hidden="true" data-rack-drop-position={dropTarget.position}
          className={`pointer-events-none absolute inset-x-0 border-t-2 border-accent ${dropTarget.position === "before" ? "-top-1" : "-bottom-1"}`} />}
        <div data-rack-card-header className="grid grid-cols-[minmax(0,_1fr)_110px_auto] items-end gap-2 [@container(max-width:359px)]:grid-cols-[minmax(0,1fr)_auto]">
          <div className="flex min-w-0 flex-col gap-1 [@container(max-width:359px)]:col-span-2">
            <div className="flex items-center gap-2">
              <button type="button" draggable={!instrumentsRunning} disabled={instrumentsRunning}
                aria-label={`${name}: ${ui.reorderInstrument}`}
                title={instrumentsRunning ? ui.stopToReorderInstruments : ui.reorderInstrumentHint}
                onDragStart={event => {
                  if (instrumentsRunning) { event.preventDefault(); return; }
                  event.stopPropagation();
                  setDraggedBindingId(binding.id);
                  setDropTarget(null);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData(RACK_INSTRUMENT_DRAG_MIME, JSON.stringify({ bindingId: binding.id }));
                }}
                onDragEnd={clearDrag}
                onKeyDown={event => {
                  if (instrumentsRunning || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
                  event.preventDefault();
                  const group = isAlwaysOn ? rackInstrumentRows.alwaysOn : rackInstrumentRows.standard;
                  const offset = event.key === "ArrowUp" ? -1 : 1;
                  const target = group[group.findIndex(row => row.binding.id === binding.id) + offset];
                  if (target) onInstrumentReorder(binding.id, target.binding.id, offset < 0 ? "before" : "after");
                }}
                className="inline-flex cursor-grab select-none items-center rounded border border-slate-700 bg-slate-950 px-1.5 font-mono text-[10px] text-slate-400 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
              >::</button>
              {selectable ? <button type="button" {...picker(binding.id)}
                className="text-xs text-cyan-200">{ui.patch(index + 1)}</button> :
                <span className="text-[10px] uppercase tracking-[0.16em] text-slate-400">{ui.patch(index + 1)}</span>}
            </div>
            <PatchPicker
              patches={patches}
              guiLanguage={guiLanguage}
              label={selectedPatch?.name ?? `${audioCopy(guiLanguage)("missing")}: ${binding.patchId}`}
              ariaLabel={ui.patch(index + 1)}
              onSelectPatch={(patchId) => onInstrumentPatchChange(binding.id, patchId)}
              disabled={instrumentsRunning}
              align="left"
              triggerClassName={rackAssignmentSelectClass}
            />
          </div>
          {isAlwaysOn ? (
            <div className="flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-[0.16em] text-slate-400">{ui.channel}</span>
              <span className="rounded-md border border-cyan-500/50 bg-cyan-500/10 px-2 py-1 text-center text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-200">
                {audioCopy(guiLanguage)("continuous")}
              </span>
            </div>
          ) : (
            <label className="flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-[0.16em] text-slate-400">{ui.channel}</span>
              <select value={binding.midiChannel} onChange={event => onInstrumentChannelChange(binding.id, Number(event.target.value))}
                disabled={instrumentsRunning} className={rackAssignmentNumberInputClass}>
                {MIDI_CHANNELS.map(ch => <option key={ch} value={ch}
                  disabled={arps.some(a => a.inputChannel === ch) || instrumentBindings.some(b => b.id !== binding.id && b.midiChannel === ch)}>
                  {midiChannelOptionLabel(ch, instrumentBindings, patches, arps)}
                </option>)}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={() => confirmDelete(ui.remove, name, () => onRemoveInstrument(binding.id))}
            disabled={instrumentsRunning}
            className={`${rackAssignmentButtonClass} justify-self-end border-rose-500/60 bg-rose-500/15 px-2 text-rose-200 hover:bg-rose-500/25`}
          >
            {ui.remove}
          </button>
        </div>
        <PerformanceControllerRack binding={binding} patch={selectedPatch} language={guiLanguage} running={instrumentsRunning} />
        {(selectedPatch?.has_sample_player || binding.sampleMap?.entries.length) ?
          <SamplePlayerRack key={binding.patchId} binding={binding} label={`${ui.patch(index + 1)} · ${name} · ${ui.channel} ${binding.midiChannel}`}
            capable={!!selectedPatch?.has_sample_player && !isAlwaysOn} language={guiLanguage} running={instrumentsRunning} /> : null}
      </div>
    );
  };
  return <>
    <PerformanceControllerSyncStatus language={guiLanguage} />
    {sampleUploads > 0 && <p role="status" className="text-xs text-cyan-200">{sampleCopy(guiLanguage).wait}</p>}
    {showProject && <ProjectControls context={context} />}
    <div className="mt-3 space-y-2">
      {instrumentBindings.length === 0 ? (
        <div className="rounded-lg border border-slate-700 bg-slate-900/60 px-3 py-2 text-xs text-slate-400">
          {ui.noInstrumentHint}
        </div>
      ) : (
        <>
          {rackInstrumentRows.standard.length > 0 ? (
            <AdaptiveInstrumentRack rows={rackInstrumentRows.standard} patches={patchById} language={guiLanguage} renderCard={renderRackInstrumentRow} />
          ) : null}
          {rackInstrumentRows.alwaysOn.length > 0 ? (
            <>
              {rackInstrumentRows.standard.length > 0 && <hr className="!my-3 border-0 border-t border-slate-600/60" />}
              <AdaptiveInstrumentRack rows={rackInstrumentRows.alwaysOn} patches={patchById} language={guiLanguage} renderCard={renderRackInstrumentRow} />
            </>
          ) : null}
        </>
      )}
    </div>

  </>;
}

function MelodicSequencersBody({ context }: { context: ReturnType<typeof useSequencerPageContext> }) {
  const clipEditing = useContext(ClipEditingContext);
  const singlePattern = useSinglePatternEditor();
  const {
    sequencer: playbackSequencer,
    scaleTypeLabels,
    modeLabels,
    ui,
    sequencerTransportSubunit,
    onSequencerTrackReorder,
    onHelpRequest,
    guiLanguage,
    renderDeviceName,
    transportStateClass,
    onSequencerTrackEnabledChange,
    instrumentsRunning,
    transportStopButtonClass,
    transportStartButtonClass,
    onSequencerTrackClearSteps,
    onRemoveSequencerTrack,
    canRemovePerformDevice,
    onSequencerTrackChannelChange,
    controlFieldClass,
    onSequencerTrackScaleChange,
    scaleOptions,
    onSequencerTrackModeChange,
    modeOptions,
    onSequencerTrackMeterNumeratorChange,
    onSequencerTrackMeterDenominatorChange,
    onSequencerTrackStepsPerBeatChange,
    onSequencerTrackBeatRateChange,
    onSequencerTrackStepCountChange,
    onSequencerTrackPadLoopEnabledChange,
    onSequencerTrackPadLoopPatternChange,
    onSequencerPadPress,
    onSequencerPadCopy,
    onSequencerPadTransposeShort,
    onSequencerTrackStepCopy,
    onSequencerTrackStepHoldChange,
    onSequencerTrackStepNoteChange,
    onSequencerTrackStepChordChange,
    onSequencerTrackStepVelocityChange,
    onSequencerTrackStepTimingOffsetChange,
    onSequencerTrackStepStrumChange,
    onSequencerPadTransposeLong,
  } = context;
  const editingPads = useAppStore(state => state.sequencerEditingPads);
  const selectEditingPad = useAppStore(state => state.selectSequencerEditingPad);
  const authored = useAppStore(state => state.sequencer);
  const sequencer = clipEditing ? playbackSequencer : sequencerEditingView(playbackSequencer, editingPads);
  useEffect(() => {
    if (singlePattern) return;
    for (const track of [...authored.tracks, ...authored.drummerTracks, ...authored.controllerSequencers]) {
      if (editingPads[track.id] === undefined) selectEditingPad(track.id, track.activePad);
    }
  }, [authored, editingPads, selectEditingPad, singlePattern]);

  const [propertiesTarget, setPropertiesTarget] = useStepProperties<{ trackId: string; padIndex: number; step: number }>(singlePattern && sequencer.tracks[0] ? `device:${sequencer.tracks[0].id}` : "page", "melodicProperties");
  const propertiesTrigger = useRef<HTMLElement | null>(null);
  const closeProperties = () => { setPropertiesTarget(null); propertiesTrigger.current?.focus(); };
  const openProperties = (trackId: string, padIndex: number, step: number, trigger: HTMLElement) => {
    propertiesTrigger.current = trigger;
    setPropertiesTarget({ trackId, padIndex, step });
  };
  useEffect(() => {
    if (!propertiesTarget) return;
    const track = sequencer.tracks.find(item => item.id === propertiesTarget.trackId);
    if (!track || track.activePad !== propertiesTarget.padIndex || propertiesTarget.step >= track.stepCount) setPropertiesTarget(null);
  }, [sequencer.tracks, propertiesTarget]);
  const dragging = useScratchpad(s => s.dragging);
  const [ideaTarget, setIdeaTarget] = useState<string | null>(null);
  const [stepSelectPreview, setStepSelectPreview] = usePerformanceEditorState<Record<string, string>>("page", "stepSelectPreview", {});
  const padTransposePressRef = useRef<Record<string, { timerId: number; longPressTriggered: boolean }>>({});
  const padTransposePressKey = useCallback((trackId: string, padIndex: number, direction: -1 | 1) => {
    return `${trackId}:${padIndex}:${direction}`;
  }, []);
  const cancelPadTransposePress = useCallback((trackId: string, padIndex: number, direction: -1 | 1) => {
    const key = padTransposePressKey(trackId, padIndex, direction);
    const activePress = padTransposePressRef.current[key];
    if (!activePress) {
      return;
    }
    window.clearTimeout(activePress.timerId);
    delete padTransposePressRef.current[key];
  }, [padTransposePressKey]);
  const handlePadTransposePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, trackId: string, padIndex: number, direction: -1 | 1) => {
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      event.preventDefault();

      const key = padTransposePressKey(trackId, padIndex, direction);
      const existing = padTransposePressRef.current[key];
      if (existing) {
        window.clearTimeout(existing.timerId);
      }

      if (event.currentTarget.setPointerCapture) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }

      const timerId = window.setTimeout(() => {
        const activePress = padTransposePressRef.current[key];
        if (!activePress || activePress.longPressTriggered) {
          return;
        }
        activePress.longPressTriggered = true;
        onSequencerPadTransposeLong(trackId, padIndex, direction);
      }, PAD_TRANSPOSE_LONG_PRESS_MS);

      padTransposePressRef.current[key] = {
        timerId,
        longPressTriggered: false
      };
    },
    [onSequencerPadTransposeLong, padTransposePressKey]
  );
  const handlePadTransposePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, trackId: string, padIndex: number, direction: -1 | 1) => {
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      event.preventDefault();

      const key = padTransposePressKey(trackId, padIndex, direction);
      const activePress = padTransposePressRef.current[key];
      if (!activePress) {
        return;
      }
      window.clearTimeout(activePress.timerId);
      delete padTransposePressRef.current[key];

      if (!activePress.longPressTriggered) {
        onSequencerPadTransposeShort(trackId, padIndex, direction);
      }
    },
    [onSequencerPadTransposeShort, padTransposePressKey]
  );
  useEffect(() => { const presses = padTransposePressRef.current; return () => { for (const press of Object.values(presses)) window.clearTimeout(press.timerId); }; }, []);
  return <>
    <div className="space-y-3">
      {sequencer.tracks.map((track, trackIndex) => {
        const instrumentId = noteLaneOwnerId(track.id, authored, context.instrumentBindings);
        const noteOptions = buildSequencerNoteOptions(track.scaleRoot, track.mode);
        const noteOptionsByNote = new Map(noteOptions.map((option) => [option.note, option]));
        const tonicPitchClass = (() => {
          const tonic = noteOptions.find((option) => option.degree === 1);
          return tonic ? midiNotePitchClass(tonic.note) : 0;
        })();
        const pitchClassOptions = buildSequencerPitchClassOptions(noteOptions);
        const inScalePitchClassOptions = pitchClassOptions.filter((option) => option.inScale);
        const outOfScalePitchClassOptions = pitchClassOptions.filter((option) => !option.inScale);
        const scaleLabel =
          scaleTypeLabels[track.scaleType].length > 0
            ? `${track.scaleRoot} ${scaleTypeLabels[track.scaleType]}`
            : track.scaleRoot;
        const modeLabel = modeLabels[track.mode];
        const scaleValue = `${track.scaleRoot}:${track.scaleType}`;
        const stepIndices = Array.from({ length: track.stepCount }, (_, index) => index);
        const trackDisplayLabel = performanceDeviceDisplayName(track.name, ui.sequencerWithIndex(trackIndex + 1));
        const trackIsRunning = sequencer.isPlaying && track.enabled;
        const manualPlayback = trackIsRunning && !track.padLoopEnabled;
        const playingPad = playbackSequencer.tracks.find(t => t.id === track.id)?.activePad;
        const absoluteTransportSubunit = sequencer.isPlaying
          ? sequencerTransportSubunit
          : sequencerAbsoluteTransportStepValue(sequencer) * sequencerTransportSubunitsPerStep();
        const localPlayhead = sequencer.isPlaying && playbackSequencer.tracks.find(t => t.id === track.id)?.activePad !== track.activePad ? -1 : displayedLocalStepFromPlayback(
          track,
          absoluteTransportSubunit,
          sequencer.isPlaying && playbackSequencer.tracks.find(t => t.id === track.id)?.activePad === track.activePad
        );

        const compatible = dragging && stepChord(dragging, track.scaleRoot, track.mode);
        const clearSteps = () => confirmDelete(ui.clearSteps, track.name, () => onSequencerTrackClearSteps(track.id));
        const generator = <MarkovGenerator id={track.id} name={track.name} language={guiLanguage} timing={track.timing} padIndex={track.activePad}
          pattern={{ source: "sequencer", payload: track.pads[track.activePad] ?? track.pads[0] }}
          renderTrigger={singlePattern ? (label, launch) => <MelodicPatternActions ui={ui} generatorLabel={label} onGenerate={launch} onClear={clearSteps} /> : undefined} />;
        const status = <span className={transportStateClass}>{trackStateLabel(track, sequencer.isPlaying, ui)}</span>;
        return (
          <article
            key={track.id}
            id={`sequencer-${track.id}`}
            onDragOver={(event) => {
              if (singlePattern || !dragEventHasMimeType(event, SEQUENCER_TRACK_DRAG_MIME)) {
                return;
              }
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onDrop={(event) => {
              if (singlePattern) return;
              const payload = parseSequencerTrackDragPayload(event);
              if (!payload || payload.trackId === track.id) {
                return;
              }
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              const position = event.clientY >= rect.top + rect.height / 2 ? "after" : "before";
              onSequencerTrackReorder(payload.trackId, track.id, position);
            }}
            className="relative rounded-xl border border-slate-700 bg-slate-900/65 p-2.5 pr-10"
          >
            {singlePattern && <PatternToolbar>{status}{generator}</PatternToolbar>}
            <PatternSettings>
            {onHelpRequest ? (
              <HelpIconButton
                guiLanguage={guiLanguage}
                onClick={() => onHelpRequest("sequencer_track_editor")}
                className="absolute right-2 top-2 z-10 inline-flex h-6 w-6 items-center justify-center rounded-full border border-slate-500 bg-slate-950/90 text-xs font-bold text-slate-100 transition hover:border-accent hover:text-accent"
              />
            ) : null}
            {!singlePattern && <div className="mb-2 flex flex-wrap items-center gap-2">
              <div
                draggable
                onDragStart={(event) => {
                  event.stopPropagation();
                  const payload = JSON.stringify({ trackId: track.id });
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData(SEQUENCER_TRACK_DRAG_MIME, payload);
                  event.dataTransfer.setData("text/plain", payload);
                }}
                className="inline-flex cursor-grab select-none items-center rounded-md border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 active:cursor-grabbing"
                aria-label={`${trackDisplayLabel}: drag to reorder`}
                title="Drag to reorder sequencers"
              >
                ::
              </div>
              {renderDeviceName("tracks", track, ui.sequencerWithIndex(trackIndex + 1))}
              {generator}
              {status}
              <button
                type="button"
                onClick={() => onSequencerTrackEnabledChange(track.id, !trackIsRunning)}
                disabled={!instrumentsRunning && !trackIsRunning}
                className={trackIsRunning ? transportStopButtonClass : transportStartButtonClass}
              >
                {trackIsRunning ? ui.stop : ui.start}
              </button>
              <button
                type="button"
                onClick={clearSteps}
                className="ml-2 rounded-md border border-slate-500/70 bg-slate-800/70 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-400 hover:bg-slate-700"
              >
                {ui.clearSteps}
              </button>
              <button
                type="button"
                onClick={() => confirmDelete(ui.remove, track.name, () => onRemoveSequencerTrack(track.id))}
                disabled={!canRemovePerformDevice}
                className="ml-auto rounded-md border border-rose-500/60 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {ui.remove}
              </button>
            </div>}

            <div className="mb-2 grid min-w-0 gap-2">
              <SequencerTimingControls id={track.id} timing={track.timing} lengthBeats={track.lengthBeats} pads={track.pads} language={guiLanguage}
                onMeterNumerator={value => onSequencerTrackMeterNumeratorChange(track.id, value)}
                onMeterDenominator={value => onSequencerTrackMeterDenominatorChange(track.id, value)}
                onSubdivision={value => onSequencerTrackStepsPerBeatChange(track.id, value)}
                onLength={value => onSequencerTrackStepCountChange(track.id, value)}
                onSpeed={(n, d) => onSequencerTrackBeatRateChange(track.id, n, d)}>
                {!instrumentId && <label className="flex flex-col gap-1">
                  <span className="text-xs text-slate-400">{ui.midiChannel}</span>
                  <select value={track.midiChannel} disabled={instrumentsRunning}
                    onChange={event => onSequencerTrackChannelChange(track.id, Number(event.target.value))}
                    className={`${controlFieldClass} max-w-52`}>
                    {MIDI_CHANNELS.map(ch => <option key={ch} value={ch}>
                      {midiChannelOptionLabel(ch, context.instrumentBindings, context.patches, authored.arpeggiators)}
                    </option>)}
                  </select>
                </label>}
                <label className="flex min-w-0 w-36 max-w-full flex-col gap-1">
                  <span className="text-xs text-slate-400">{ui.scale}</span>
                  <select
                    value={scaleValue}
                    onChange={(event) => {
                      const selected = parseSequencerScaleValue(event.target.value);
                      if (selected) {
                        onSequencerTrackScaleChange(track.id, selected.root, selected.type);
                      }
                    }}
                    className={`${controlFieldClass} min-w-0`}
                  >
                    {scaleOptions.map((option) => (
                      <option key={`${track.id}-${option.value}`} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex min-w-0 w-36 max-w-full flex-col gap-1">
                  <span className="text-xs text-slate-400">{ui.mode}</span>
                  <select
                    value={track.mode}
                    onChange={(event) => onSequencerTrackModeChange(track.id, event.target.value as SequencerMode)}
                    className={`${controlFieldClass} min-w-0`}
                  >
                    {modeOptions.map((option) => (
                      <option key={`${track.id}-mode-${option.value}`} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </SequencerTimingControls>
              <div className="min-w-0 space-y-2">
              <PerformanceAuditionControls hidden={singlePattern} compact id={track.id} language={guiLanguage} editingPad={track.activePad} playingPad={playbackSequencer.tracks.find(t => t.id === track.id)?.activePad} queuedPad={track.queuedPad} playing={sequencer.isPlaying && track.enabled} item={{ type: "pad", padIndex: track.activePad }} manualLaunch={track.padLoopEnabled ? undefined : () => { onSequencerPadPress(track.id, track.activePad); if (!sequencer.isPlaying || !track.enabled) onSequencerTrackEnabledChange(track.id, true); }} />
              <PatternWorkspace track={track} padHasContent={index => melodicPadHasSound(track.pads[index])} language={guiLanguage}
                onSourceChange={enabled => onSequencerTrackPadLoopEnabledChange(track.id, enabled)}
                onPatternChange={pattern => onSequencerTrackPadLoopPatternChange(track.id, pattern)} />
              </div>
            </div>

            {!singlePattern && <div className="mb-2 text-[11px] text-slate-500">
              {ui.notesInScaleMode(scaleLabel, modeLabel)}
            </div>}

            <div className={singlePattern ? "hidden" : "mb-2"}>
              <div className="mb-1 text-xs uppercase tracking-[0.2em] text-slate-400">{ui.patternPads}</div>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
                {Array.from({ length: 8 }, (_, padIndex) => {
                  const isActivePad = track.activePad === padIndex;
                  const isQueuedPad = track.queuedPad === padIndex;
                  const padHasContent = melodicPadHasSound(track.pads[padIndex]);
                  const padAccentClass = `${PATTERN_ITEM_COLORS[padHasContent ? "pad" : "pause"]} hover:border-emerald-400`;
                  return (
                    <div key={`${track.id}-pad-${padIndex}`} className="relative">
                      <button
                        type="button"
                        draggable
                        aria-pressed={isActivePad}
                        onClick={() => {
                          selectEditingPad(track.id, padIndex);
                          if (manualPlayback) onSequencerPadPress(track.id, padIndex);
                        }}
                        onDragStart={(event) => {
                          const payload = JSON.stringify({ trackId: track.id, padIndex });
                          event.dataTransfer.effectAllowed = "copy";
                          event.dataTransfer.setData(SEQUENCER_PAD_DRAG_MIME, payload);
                          event.dataTransfer.setData("text/plain", payload);
                        }}
                        onDragOver={(event) => {
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "copy";
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          const payload = parseSequencerPadDragPayload(event);
                          if (!payload || payload.trackId !== track.id || payload.padIndex === padIndex) {
                            return;
                          }
                          onSequencerPadCopy(track.id, payload.padIndex, padIndex);
                        }}
                        className={`w-full rounded-md border py-1.5 pl-5 pr-10 text-[10px] font-semibold uppercase tracking-[0.12em] transition ${patternPadClass(manualPlayback ? playingPad === padIndex : isActivePad, isQueuedPad, padHasContent)}`}
                      >
                        #{padIndex + 1}
                      </button>
                      <div className="absolute right-4 top-0.5 z-20">
                        <ArrangerSpeaker id={track.id} item={{ type: "pad", padIndex }} label={`#${padIndex + 1}`} language={guiLanguage} />
                      </div>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onPointerDown={(event) => handlePadTransposePointerDown(event, track.id, padIndex, -1)}
                        onPointerUp={(event) => handlePadTransposePointerUp(event, track.id, padIndex, -1)}
                        onPointerCancel={() => cancelPadTransposePress(track.id, padIndex, -1)}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter" && event.key !== " ") {
                            return;
                          }
                          event.preventDefault();
                          event.stopPropagation();
                          onSequencerPadTransposeShort(track.id, padIndex, -1);
                        }}
                        className={`absolute inset-y-0 left-0 z-10 flex w-4 items-center justify-center rounded-l-md border text-[10px] font-bold transition ${padAccentClass}`}
                        aria-label={`Transpose pattern pad #${padIndex + 1} down (click: in-scale, hold: key-step)`}
                        title="Short: transpose notes in scale | Long: move key down by degree"
                      >
                        -
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onPointerDown={(event) => handlePadTransposePointerDown(event, track.id, padIndex, 1)}
                        onPointerUp={(event) => handlePadTransposePointerUp(event, track.id, padIndex, 1)}
                        onPointerCancel={() => cancelPadTransposePress(track.id, padIndex, 1)}
                        onKeyDown={(event) => {
                          if (event.key !== "Enter" && event.key !== " ") {
                            return;
                          }
                          event.preventDefault();
                          event.stopPropagation();
                          onSequencerPadTransposeShort(track.id, padIndex, 1);
                        }}
                        className={`absolute inset-y-0 right-0 z-10 flex w-4 items-center justify-center rounded-r-md border text-[10px] font-bold transition ${padAccentClass}`}
                        aria-label={`Transpose pattern pad #${padIndex + 1} up (click: in-scale, hold: key-step)`}
                        title="Short: transpose notes in scale | Long: move key up by degree"
                      >
                        +
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
            </PatternSettings>
            {propertiesTarget?.trackId === track.id && propertiesTarget.padIndex === track.activePad && track.steps[propertiesTarget.step] && (
              <MelodicStepProperties key={`${track.id}:${track.activePad}:${propertiesTarget.step}`}
                step={track.steps[propertiesTarget.step]} index={propertiesTarget.step}
                label={`${track.steps[propertiesTarget.step].note === null ? ui.rest : noteOptionsByNote.get(track.steps[propertiesTarget.step].note!)?.label ?? track.steps[propertiesTarget.step].note}${track.steps[propertiesTarget.step].chord !== "none" ? ` · ${track.steps[propertiesTarget.step].chord}` : ""}`}
                timing={track.timing} language={guiLanguage} onClose={closeProperties} focusOnOpen={!!propertiesTrigger.current}
                onTiming={value => onSequencerTrackStepTimingOffsetChange?.(track.id, propertiesTarget.step, value)}
                onStrum={(direction, spread) => onSequencerTrackStepStrumChange?.(track.id, propertiesTarget.step, direction, spread)} />
            )}
            <RetainedScroll owner={`device:${track.id}`} field="grid" className="overflow-x-auto pb-1">
              <div
                className="grid gap-1.5"
                style={{
                  gridTemplateColumns: `repeat(${track.stepCount}, minmax(112px, 1fr))`,
                  minWidth: `${Math.max(760, track.stepCount * 116)}px`
                }}
              >
                <BeatGroupHeaders timing={track.timing} stepCount={track.stepCount} language={guiLanguage} />
                {stepIndices.map((step) => {
                  const stepState = track.steps[step];
                  const noteValue = stepState?.note ?? null;
                  const holdActive = stepState?.hold === true;
                  const stepVelocity = stepState?.velocity ?? 127;
                  const isActive = track.enabled && sequencer.isPlaying && localPlayhead === step;
                  const selectedNote = noteValue === null ? null : noteOptionsByNote.get(noteValue) ?? null;
                  const isInScale = selectedNote?.inScale ?? false;
                  const degree = selectedNote?.degree ?? null;
                  const notePitchClass = noteValue === null ? null : midiNotePitchClass(noteValue);
                  const noteOctave = noteValue === null ? null : midiNoteOctave(noteValue, tonicPitchClass);
                  const chordValue = stepState?.chord ?? "none";
                  const chordOptions = buildSequencerChordOptions(noteValue, track.scaleRoot, track.mode);
                  const chordNoneOptions = chordOptions.filter((option) => option.group === "none");
                  const chordDiatonicOptions = chordOptions.filter((option) => option.group === "diatonic");
                  const chordChromaticOptions = chordOptions.filter((option) => option.group === "chromatic");
                  const selectedChordOption =
                    chordOptions.find((option) => option.value === chordValue) ??
                    chordOptions.find((option) => option.value === "none") ??
                    chordOptions[0];
                  const selectedChordLabel = selectedChordOption?.label ?? "none";
                  const selectedChordColor = selectedChordOption?.color ?? "neutral";
                  const chordStatusText =
                    noteValue === null || chordValue === "none"
                      ? null
                      : selectedChordOption?.group === "diatonic"
                        ? "diatonic"
                        : selectedChordOption?.inScaleToneCount && selectedChordOption.inScaleToneCount > 0
                          ? "chromatic / partial in-scale"
                          : "chromatic / out of scale";
                  const stepKey = `${track.id}:${step}`;
                  const selectValue =
                    stepSelectPreview[stepKey] ?? (notePitchClass === null ? "" : String(notePitchClass));
                  const selectedLabel =
                    noteValue === null
                      ? ui.rest
                      : isInScale && degree !== null
                        ? `${pianoKeyNoteName(selectedNote?.label, noteValue)} (${degree})`
                        : pianoKeyNoteName(selectedNote?.label, noteValue);

                  return (
                    <div
                      key={`${track.id}-step-${step}`}
                      style={{ borderLeftWidth: sequencerStepBoundary(track.timing, step).barStart ? 3 : sequencerStepBoundary(track.timing, step).beatStart ? 2 : 1 }}
                      onDragOver={(event) => {
                        if (draggedBadge(event.dataTransfer)) {
                          event.preventDefault(); event.stopPropagation();
                          event.dataTransfer.dropEffect = compatible ? "copy" : "none";
                          setIdeaTarget(stepKey);
                          return;
                        }
                        if (!dragEventHasMimeType(event, SEQUENCER_STEP_DRAG_MIME)) {
                          return;
                        }
                        event.preventDefault();
                        event.stopPropagation();
                        event.dataTransfer.dropEffect = "copy";
                      }}
                      onDragLeave={event => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIdeaTarget(null);
                      }}
                      onDrop={(event) => {
                        const idea = draggedBadge(event.dataTransfer, true);
                        if (idea) {
                          event.preventDefault(); event.stopPropagation(); setIdeaTarget(null);
                          const chord = stepChord(idea, track.scaleRoot, track.mode);
                          if (chord) onSequencerTrackStepNoteChange(track.id, step, idea.notes[0], chord);
                          return;
                        }
                        const payload = parseSequencerStepDragPayload(event);
                        if (!payload) {
                          return;
                        }
                        event.preventDefault();
                        event.stopPropagation();
                        if (payload.trackId === track.id && payload.stepIndex === step) {
                          return;
                        }
                        onSequencerTrackStepCopy(payload.trackId, payload.stepIndex, track.id, step);
                      }}
                      onKeyDown={event => {
                        if ((event.shiftKey && event.key === "F10") || event.key === "ContextMenu") {
                          event.preventDefault(); event.stopPropagation();
                          openProperties(track.id, track.activePad, step, event.target as HTMLElement);
                        }
                      }}
                      className={`relative rounded-md border p-1.5 transition ${propertiesTarget?.trackId === track.id && propertiesTarget.step === step ? "ring-2 ring-cyan-400" : ""} ${isActive
                          ? "border-accent bg-accent/15 shadow-[0_0_0_1px_rgba(14,165,233,0.55)]"
                          : isInScale
                            ? "border-emerald-500/70 bg-emerald-900/20"
                            : "border-slate-700 bg-slate-900"
                        }`}
                    >
                      {dragging && ideaTarget === stepKey && <div className={`pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-md border bg-slate-950/90 p-1 text-center text-xs ${compatible ? "border-emerald-300 text-emerald-200" : "border-amber-300 text-amber-200"}`}>
                        {compatible ? badgeLabel(dragging) : scratchCopy[guiLanguage].blocked}
                      </div>}
                      <div className="grid grid-cols-[auto_3ch_auto_1fr] items-center whitespace-nowrap text-left font-mono text-[10px] uppercase tracking-normal text-slate-400">
                        <div
                          draggable
                          onDragStart={(event) => {
                            event.stopPropagation();
                            const payload = JSON.stringify({ trackId: track.id, stepIndex: step });
                            event.dataTransfer.effectAllowed = "copy";
                            event.dataTransfer.setData(SEQUENCER_STEP_DRAG_MIME, payload);
                            event.dataTransfer.setData("text/plain", payload);
                          }}
                          className="inline-flex cursor-grab select-none rounded px-1 py-0.5 text-[8px] text-slate-500 hover:bg-slate-800/80 hover:text-slate-300 active:cursor-grabbing"
                          aria-label={`Step ${step + 1}: drag to copy settings`}
                          title="Drag onto another step to copy note/chord/octave/velocity/timing/strum"
                        >
                          ::
                        </div>
                        <span className="text-center">{step + 1}</span>
                        <button type="button" className="rounded px-1 text-slate-400 hover:bg-slate-700 hover:text-white"
                          aria-label={`${melodicStepCopy[guiLanguage].properties} ${step + 1}`} title={melodicStepCopy[guiLanguage].hint}
                          onClick={event => openProperties(track.id, track.activePad, step, event.currentTarget)}>⋮</button>
                        <button
                          type="button"
                          onClick={() => onSequencerTrackStepHoldChange(track.id, step, !holdActive)}
                          className="inline-flex justify-self-end items-center gap-1 rounded px-1 py-0.5 text-[8px] font-semibold uppercase tracking-[0.14em] text-slate-300 transition hover:bg-slate-800/80"
                          title={ui.hold}
                          aria-label={ui.hold}
                          aria-pressed={holdActive}
                        >
                          <span>{ui.hold}</span>
                          <span
                            className={`h-2.5 w-2.5 rounded-full border ${holdActive
                                ? "border-emerald-200 bg-emerald-300 shadow-[0_0_8px_rgba(110,231,183,0.95)]"
                                : "border-slate-500 bg-slate-600"
                              }`}
                          />
                        </button>
                      </div>

                      <div className="relative mt-1" onContextMenu={event => {
                        event.preventDefault(); openProperties(track.id, track.activePad, step, event.currentTarget.querySelector("select") ?? event.currentTarget);
                      }}>
                        <select
                          value={selectValue}
                          onMouseDown={(event) => {
                            if (event.button !== 0 || noteValue !== null) {
                              return;
                            }
                            const fallbackNote = previousNonRestNote(track.steps, step);
                            if (fallbackNote === null) {
                              return;
                            }
                            const fallbackValue = String(midiNotePitchClass(fallbackNote));
                            setStepSelectPreview((previous) =>
                              previous[stepKey] === fallbackValue
                                ? previous
                                : {
                                  ...previous,
                                  [stepKey]: fallbackValue
                                }
                            );
                            onSequencerTrackStepNoteChange(track.id, step, fallbackNote);
                          }}
                          onFocus={() => {
                            if (noteValue !== null) {
                              return;
                            }
                            const fallbackNote = previousNonRestNote(track.steps, step);
                            if (fallbackNote === null) {
                              return;
                            }
                            const fallbackValue = String(midiNotePitchClass(fallbackNote));
                            setStepSelectPreview((previous) =>
                              previous[stepKey] === fallbackValue
                                ? previous
                                : {
                                  ...previous,
                                  [stepKey]: fallbackValue
                                }
                            );
                          }}
                          onBlur={() => {
                            setStepSelectPreview((previous) => {
                              if (!(stepKey in previous)) {
                                return previous;
                              }
                              const next = { ...previous };
                              delete next[stepKey];
                              return next;
                            });
                          }}
                          onChange={(event) => {
                            const raw = event.target.value.trim();
                            setStepSelectPreview((previous) => {
                              if (!(stepKey in previous)) {
                                return previous;
                              }
                              const next = { ...previous };
                              delete next[stepKey];
                              return next;
                            });
                            if (raw.length === 0) {
                              onSequencerTrackStepNoteChange(track.id, step, null);
                              return;
                            }
                            const nextPitchClass = Number(raw);
                            const fallbackNote = previousNonRestNote(track.steps, step);
                            const nextOctave =
                              noteOctave ??
                              (fallbackNote === null ? 4 : midiNoteOctave(fallbackNote, tonicPitchClass));
                            onSequencerTrackStepNoteChange(
                              track.id,
                              step,
                              sequencerMidiNoteFromPitchClassOctave(nextPitchClass, nextOctave, tonicPitchClass)
                            );
                          }}
                          className="h-8 w-full appearance-none rounded-md border border-slate-600 bg-slate-950 px-2 py-1 text-center font-mono text-[11px] text-transparent outline-none ring-accent/40 transition focus:ring"
                        >
                          <optgroup label={ui.rest}>
                            <option value="" style={{ color: "#f8fafc" }}>
                              {ui.rest}
                            </option>
                          </optgroup>
                          <optgroup label={ui.inScaleOptgroup(scaleLabel, modeLabel)}>
                            {inScalePitchClassOptions.map((option) => (
                              <option
                                key={`${track.id}-in-pc-${option.pitchClass}`}
                                value={option.pitchClass}
                                style={{ color: "#f8fafc" }}
                              >
                                {option.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label={ui.outOfScaleOptgroup}>
                            {outOfScalePitchClassOptions.map((option) => (
                              <option
                                key={`${track.id}-out-pc-${option.pitchClass}`}
                                value={option.pitchClass}
                                style={{ color: "#f8fafc" }}
                              >
                                {option.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center font-mono text-[11px] text-slate-100">
                          {selectedLabel}
                        </div>
                      </div>

                      <label
                        onContextMenu={event => {
                          event.preventDefault(); openProperties(track.id, track.activePad, step, event.currentTarget.querySelector("select") ?? event.currentTarget);
                        }}
                        className={`mt-1 flex items-center gap-1.5 rounded-md border bg-slate-950/70 px-2 py-1 ${chordColorBorderClass(selectedChordColor)}`}
                      >
                        <span className="shrink-0 text-[9px] uppercase tracking-[0.16em] text-slate-400">CHD</span>
                        <div className="relative min-w-0 flex-1">
                          <select
                            disabled={noteValue === null}
                            value={chordValue}
                            onChange={(event) =>
                              onSequencerTrackStepChordChange(track.id, step, event.target.value as SequencerChord)
                            }
                            className="h-6 w-full appearance-none rounded border border-slate-600 bg-slate-950 px-1.5 py-0.5 text-center font-mono text-[10px] text-transparent outline-none ring-accent/40 transition focus:ring disabled:cursor-not-allowed disabled:opacity-50"
                            aria-label={`${ui.chord} ${step + 1}`}
                          >
                            <optgroup label={ui.chordNoneOptgroup}>
                              {chordNoneOptions.map((option) => (
                                <option
                                  key={`${track.id}-step-${step}-chord-${option.value}`}
                                  value={option.value}
                                  style={chordOptionInlineStyle(option.color)}
                                >
                                  {option.label}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label={ui.chordDiatonicOptgroup}>
                              {chordDiatonicOptions.map((option) => (
                                <option
                                  key={`${track.id}-step-${step}-chord-${option.value}`}
                                  value={option.value}
                                  style={chordOptionInlineStyle(option.color)}
                                >
                                  {option.label}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label={ui.chordChromaticOptgroup}>
                              {chordChromaticOptions.map((option) => (
                                <option
                                  key={`${track.id}-step-${step}-chord-${option.value}`}
                                  value={option.value}
                                  style={chordOptionInlineStyle(option.color)}
                                >
                                  {option.label}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                          <div
                            className={`pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] font-semibold tracking-[0.08em] ${chordColorTextClass(selectedChordColor)}`}
                          >
                            {selectedChordLabel}
                          </div>
                        </div>
                      </label>

                      {chordStatusText ? (
                        <div className={`mt-1 text-center text-[9px] tracking-[0.12em] ${chordColorTextClass(selectedChordColor)}`}>
                          {chordStatusText}
                        </div>
                      ) : null}

                      <label className="mt-1 flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950/70 px-2 py-1">
                        <span className="shrink-0 text-[9px] uppercase tracking-[0.16em] text-slate-400">OCT</span>
                        <input
                          type="number"
                          min={0}
                          max={7}
                          step={1}
                          disabled={noteValue === null}
                          value={noteOctave ?? 4}
                          onChange={(event) => {
                            if (noteValue === null) {
                              return;
                            }
                            const raw = event.target.value.trim();
                            if (raw.length === 0) {
                              return;
                            }
                            onSequencerTrackStepNoteChange(
                              track.id,
                              step,
                              sequencerMidiNoteFromPitchClassOctave(notePitchClass ?? 0, Number(raw), tonicPitchClass)
                            );
                          }}
                          className="w-14 rounded border border-slate-600 bg-slate-950 px-1.5 py-0.5 text-center font-mono text-[11px] text-slate-100 outline-none ring-accent/40 transition focus:ring disabled:cursor-not-allowed disabled:opacity-50"
                          aria-label={`${ui.octave} ${step + 1}`}
                        />
                      </label>

                      <label className="mt-1 flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950/70 px-2 py-1">
                        <span className="shrink-0 text-[9px] uppercase tracking-[0.16em] text-slate-400">VEL</span>
                        <input
                          type="number"
                          min={0}
                          max={127}
                          step={1}
                          value={stepVelocity}
                          onChange={(event) => {
                            const raw = event.target.value.trim();
                            if (raw.length === 0) {
                              return;
                            }
                            onSequencerTrackStepVelocityChange(track.id, step, Number(raw));
                          }}
                          className="w-14 rounded border border-slate-600 bg-slate-950 px-1.5 py-0.5 text-center font-mono text-[11px] text-slate-100 outline-none ring-accent/40 transition focus:ring"
                          aria-label={`VEL ${step + 1}`}
                        />
                      </label>

                      <div className="mt-1 flex flex-wrap justify-center gap-1 text-[10px] text-cyan-300">
                        {!!stepState?.timingOffsetPercent && <button type="button" className="rounded bg-slate-950 px-1 py-0.5"
                          title={timingDescription(stepState.timingOffsetPercent, track.timing, guiLanguage)}
                          onClick={event => openProperties(track.id, track.activePad, step, event.currentTarget)}>
                          {noteTimingCopy[guiLanguage].timing} {stepState.timingOffsetPercent > 0 ? "+" : ""}{stepState.timingOffsetPercent}%</button>}
                        {noteValue !== null && chordValue !== "none" && stepState?.strumDirection && stepState.strumDirection !== "off" && !!stepState.strumSpreadPercent &&
                          <button type="button" className="rounded bg-slate-950 px-1 py-0.5" title={`${melodicStepCopy[guiLanguage].strum}: ${melodicStepCopy[guiLanguage][stepState.strumDirection]}`}
                            onClick={event => openProperties(track.id, track.activePad, step, event.currentTarget)}>
                            {stepState.strumDirection === "up" ? "↑" : "↓"} {stepState.strumSpreadPercent}%</button>}
                      </div>

                      <div
                        className={`mt-1 text-center text-[10px] ${noteValue === null
                            ? holdActive
                              ? "text-emerald-300"
                              : "text-slate-500"
                            : isInScale
                              ? "text-emerald-300"
                              : "text-amber-300"
                          }`}
                      >
                        {noteValue === null
                          ? holdActive
                            ? `${ui.rest.toLowerCase()} + ${ui.hold.toLowerCase()}`
                            : ui.rest.toLowerCase()
                          : isInScale
                            ? ui.inScaleDegree(degree)
                            : ui.outOfScale}
                      </div>
                    </div>
                  );
                })}
              </div>
            </RetainedScroll>
          </article>
        );
      })}

    </div>
  </>;
}

function DrummerSequencersBody({ context }: { context: ReturnType<typeof useSequencerPageContext> }) {
  const clipEditing = useContext(ClipEditingContext);
  const singlePattern = useSinglePatternEditor();
  const {
    sequencer: playbackSequencer,
    sequencerTransportSubunit,
    onHelpRequest,
    guiLanguage,
    renderDeviceName,
    ui,
    transportStateClass,
    onDrummerSequencerTrackEnabledChange,
    instrumentsRunning,
    transportStopButtonClass,
    transportStartButtonClass,
    onDrummerSequencerTrackClearSteps,
    onDrummerSequencerRowAdd,
    onRemoveDrummerSequencerTrack,
    canRemovePerformDevice,
    controlLabelClass,
    onDrummerSequencerTrackChannelChange,
    controlFieldClass,
    onDrummerSequencerTrackMeterNumeratorChange,
    onDrummerSequencerTrackMeterDenominatorChange,
    onDrummerSequencerTrackStepsPerBeatChange,
    onDrummerSequencerTrackBeatRateChange,
    onDrummerSequencerTrackStepCountChange,
    onDrummerSequencerTrackPadLoopEnabledChange,
    onDrummerSequencerTrackPadLoopPatternChange,
    onDrummerSequencerPadPress,
    onDrummerSequencerPadCopy,
    onDrummerSequencerRowKeyChange,
    onDrummerSequencerRowKeyPreview,
    onDrummerSequencerRowRemove,
    onDrummerSequencerCellToggle,
    onDrummerSequencerCellVelocityChange,
    onDrummerSequencerCellTimingOffsetChange,
    onDrummerSequencerCellRatchetsChange,
  } = context;
  const editingPads = useAppStore(state => state.sequencerEditingPads);
  const selectEditingPad = useAppStore(state => state.selectSequencerEditingPad);
  const authored = useAppStore(state => state.sequencer);
  const sequencer = clipEditing ? playbackSequencer : sequencerEditingView(playbackSequencer, editingPads);
  useEffect(() => {
    if (singlePattern) return;
    for (const track of [...authored.tracks, ...authored.drummerTracks, ...authored.controllerSequencers]) {
      if (editingPads[track.id] === undefined) selectEditingPad(track.id, track.activePad);
    }
  }, [authored, editingPads, selectEditingPad, singlePattern]);

  const [timingTarget, setTimingTarget] = useStepProperties<{ trackId: string; rowId: string; step: number; padIndex: number }>(singlePattern && sequencer.drummerTracks[0] ? `device:${sequencer.drummerTracks[0].id}` : "page", "drumProperties");
  useEffect(() => {
    if (!timingTarget) return;
    const track = sequencer.drummerTracks.find(item => item.id === timingTarget.trackId);
    if (!track || track.activePad !== timingTarget.padIndex || timingTarget.step >= track.stepCount
        || !track.rows.some(row => row.id === timingTarget.rowId)) setTimingTarget(null);
  }, [sequencer.drummerTracks, timingTarget]);
  const [drummerVelocityDragState, setDrummerVelocityDragState] = useState<DrummerVelocityDragState | null>(null);
  const drummerLedDragRef = useRef<{
    pointerId: number;
    trackId: string;
    rowId: string;
    stepIndex: number;
    startY: number;
    startX: number;
    startTiming: number;
    padIndex: number;
    axis: "timing" | "velocity" | null;
    startVelocity: number;
    startedActive: boolean;
    moved: boolean;
  } | null>(null);
  const handleDrummerLedPointerDown = useCallback(
    (
      event: ReactPointerEvent<HTMLButtonElement>,
      trackId: string,
      rowId: string,
      stepIndex: number,
      active: boolean,
      velocity: number,
      timingOffsetPercent: number,
      padIndex: number
    ) => {
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.currentTarget.setPointerCapture) {
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (!active) {
        onDrummerSequencerCellToggle(trackId, rowId, stepIndex, true);
      }
      drummerLedDragRef.current = {
        pointerId: event.pointerId,
        trackId,
        rowId,
        stepIndex,
        startY: event.clientY,
        startX: event.clientX,
        startTiming: timingOffsetPercent,
        padIndex,
        axis: null,
        startVelocity: Math.max(0, Math.min(127, Math.round(velocity))),
        startedActive: active,
        moved: false
      };
      setDrummerVelocityDragState(null);
    },
    [onDrummerSequencerCellToggle]
  );
  const handleDrummerLedPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = drummerLedDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId || sequencer.drummerTracks.find(track => track.id === drag.trackId)?.activePad !== drag.padIndex) {
        return;
      }
      event.preventDefault();
      const deltaY = drag.startY - event.clientY;
      const deltaX = event.clientX - drag.startX;
      if (!drag.axis && Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 4) {
        drag.axis = Math.abs(deltaX) > Math.abs(deltaY) ? "timing" : "velocity";
      }
      if (!drag.axis) return;
      drag.moved = true;
      if (drag.axis === "timing") {
        onDrummerSequencerCellTimingOffsetChange?.(drag.trackId, drag.rowId, drag.stepIndex,
          normalizeTimingOffset(drag.startTiming + deltaX));
      } else {
        const nextVelocity = Math.max(0, Math.min(127, drag.startVelocity + Math.round(deltaY)));
        setDrummerVelocityDragState({ trackId: drag.trackId, rowId: drag.rowId, stepIndex: drag.stepIndex, velocity: nextVelocity });
        onDrummerSequencerCellVelocityChange(drag.trackId, drag.rowId, drag.stepIndex, nextVelocity);
      }
    },
    [onDrummerSequencerCellVelocityChange, onDrummerSequencerCellTimingOffsetChange, sequencer.drummerTracks]
  );
  const handleDrummerLedPointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      const drag = drummerLedDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId || sequencer.drummerTracks.find(track => track.id === drag.trackId)?.activePad !== drag.padIndex) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!drag.moved && drag.startedActive) {
        onDrummerSequencerCellToggle(drag.trackId, drag.rowId, drag.stepIndex, false);
      }
      drummerLedDragRef.current = null;
      setDrummerVelocityDragState(null);
    },
    [onDrummerSequencerCellToggle, sequencer.drummerTracks]
  );
  const cancelDrummerLedPointer = useCallback(() => {
    drummerLedDragRef.current = null;
    setDrummerVelocityDragState(null);
  }, []);
  return <>
    <div className="space-y-3">
      {sequencer.drummerTracks.map((track, trackIndex) => {
        const instrumentId = noteLaneOwnerId(track.id, authored, context.instrumentBindings);
        const stepIndices = Array.from({ length: track.stepCount }, (_, index) => index);
        const absoluteTransportSubunit = sequencer.isPlaying
          ? sequencerTransportSubunit
          : sequencerAbsoluteTransportStepValue(sequencer) * sequencerTransportSubunitsPerStep();
        const localPlayhead = sequencer.isPlaying && playbackSequencer.drummerTracks.find(t => t.id === track.id)?.activePad !== track.activePad ? -1 : displayedLocalStepFromPlayback(
          track,
          absoluteTransportSubunit,
          sequencer.isPlaying && playbackSequencer.drummerTracks.find(t => t.id === track.id)?.activePad === track.activePad
        );
        const trackIsRunning = sequencer.isPlaying && track.enabled;
        const manualPlayback = trackIsRunning && !track.padLoopEnabled;
        const playingPad = playbackSequencer.drummerTracks.find(t => t.id === track.id)?.activePad;
        const stepMinWidth = Math.max(20, Math.ceil(96 / track.timing.stepsPerBeat));

        return (
          <article
            key={track.id}
            id={`sequencer-${track.id}`}
            className="relative rounded-xl border border-slate-700 bg-slate-900/70 p-2.5 pr-10"
          >
            <PatternSettings>
            {onHelpRequest ? (
              <HelpIconButton
                guiLanguage={guiLanguage}
                onClick={() => onHelpRequest("sequencer_drummer_sequencer")}
                className="absolute right-2 top-2 z-10 inline-flex h-6 w-6 items-center justify-center rounded-full border border-slate-500 bg-slate-950/90 text-xs font-bold text-slate-100 transition hover:border-accent hover:text-accent"
              />
            ) : null}

            <div className="mb-2 flex flex-wrap items-center gap-2">
              {renderDeviceName("drummerTracks", track, ui.drummerSequencerWithIndex(trackIndex + 1))}
              <MarkovGenerator id={track.id} name={track.name} language={guiLanguage} timing={track.timing} padIndex={track.activePad}
                pattern={{ source: "drummer", payload: track.pads[track.activePad] ?? track.pads[0] }} rows={track.rows} />
              <span className={transportStateClass}>{trackStateLabel(track, sequencer.isPlaying, ui)}</span>
              <button hidden={singlePattern}
                type="button"
                onClick={() => onDrummerSequencerTrackEnabledChange(track.id, !trackIsRunning)}
                disabled={!instrumentsRunning && !trackIsRunning}
                className={trackIsRunning ? transportStopButtonClass : transportStartButtonClass}
              >
                {trackIsRunning ? ui.stop : ui.start}
              </button>
              <button
                type="button"
                onClick={() => confirmDelete(ui.clearSteps, track.name, () => onDrummerSequencerTrackClearSteps(track.id))}
                className="ml-2 rounded-md border border-slate-500/70 bg-slate-800/70 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-400 hover:bg-slate-700"
              >
                {ui.clearSteps}
              </button>
              <button
                type="button"
                onClick={() => onDrummerSequencerRowAdd(track.id)}
                className="rounded-md border border-rose-400/60 bg-rose-500/10 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-500/20"
              >
                + Key
              </button>
              <button hidden={singlePattern}
                type="button"
                onClick={() => confirmDelete(ui.remove, track.name, () => onRemoveDrummerSequencerTrack(track.id))}
                disabled={!canRemovePerformDevice}
                className="ml-auto rounded-md border border-rose-500/60 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {ui.remove}
              </button>
            </div>

            <div className="mb-2 grid gap-3 lg:grid-cols-[minmax(320px,420px)_minmax(0,1fr)] lg:items-start">
              <div className="flex flex-wrap items-end gap-2">
              {!instrumentId && <label className="flex flex-col gap-1">
                <span className={controlLabelClass}>{ui.midiChannel}</span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  value={track.midiChannel}
                  onChange={(event) => onDrummerSequencerTrackChannelChange(track.id, Number(event.target.value))}
                  className={`${controlFieldClass} w-24`}
                />
              </label>}

              <SequencerTimingControls id={track.id} timing={track.timing} lengthBeats={track.lengthBeats} pads={track.pads} language={guiLanguage}
                onMeterNumerator={value => onDrummerSequencerTrackMeterNumeratorChange(track.id, value)}
                onMeterDenominator={value => onDrummerSequencerTrackMeterDenominatorChange(track.id, value)}
                onSubdivision={value => onDrummerSequencerTrackStepsPerBeatChange(track.id, value)}
                onLength={value => onDrummerSequencerTrackStepCountChange(track.id, value)}
                onSpeed={(n, d) => onDrummerSequencerTrackBeatRateChange(track.id, n, d)} />

              </div>
              <div className="min-w-0 space-y-2">
              <PerformanceAuditionControls hidden={singlePattern} compact id={track.id} language={guiLanguage} editingPad={track.activePad} playingPad={playbackSequencer.drummerTracks.find(t => t.id === track.id)?.activePad} queuedPad={track.queuedPad} playing={sequencer.isPlaying && track.enabled} item={{ type: "pad", padIndex: track.activePad }} manualLaunch={track.padLoopEnabled ? undefined : () => { onDrummerSequencerPadPress(track.id, track.activePad); if (!sequencer.isPlaying || !track.enabled) onDrummerSequencerTrackEnabledChange(track.id, true); }} />
              <PatternWorkspace track={track} padHasContent={index => drummerPadHasSound(track.pads[index])} language={guiLanguage}
                onSourceChange={enabled => onDrummerSequencerTrackPadLoopEnabledChange(track.id, enabled)}
                onPatternChange={pattern => onDrummerSequencerTrackPadLoopPatternChange(track.id, pattern)} />
              </div>
            </div>

            <div className={singlePattern ? "hidden" : "mb-2"}>
              <div className="mb-1 text-xs uppercase tracking-[0.2em] text-slate-400">{ui.patternPads}</div>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
                {Array.from({ length: 8 }, (_, padIndex) => {
                  const isActivePad = track.activePad === padIndex;
                  const isQueuedPad = track.queuedPad === padIndex;
                  const padHasContent = drummerPadHasSound(track.pads[padIndex]);
                  return (
                    <div key={`${track.id}-drum-pad-${padIndex}`} className="relative">
                      <button
                        type="button"
                        draggable
                        aria-pressed={isActivePad}
                        onClick={() => {
                          selectEditingPad(track.id, padIndex);
                          if (manualPlayback) onDrummerSequencerPadPress(track.id, padIndex);
                        }}
                        onDragStart={(event) => {
                          const payload = JSON.stringify({ trackId: track.id, padIndex });
                          event.dataTransfer.effectAllowed = "copy";
                          event.dataTransfer.setData(SEQUENCER_PAD_DRAG_MIME, payload);
                          event.dataTransfer.setData("text/plain", payload);
                        }}
                        onDragOver={(event) => {
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "copy";
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          const payload = parseSequencerPadDragPayload(event);
                          if (!payload || payload.trackId !== track.id || payload.padIndex === padIndex) {
                            return;
                          }
                          onDrummerSequencerPadCopy(track.id, payload.padIndex, padIndex);
                        }}
                        className={`w-full rounded-md border px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] transition ${patternPadClass(manualPlayback ? playingPad === padIndex : isActivePad, isQueuedPad, padHasContent)}`}
                      >
                        #{padIndex + 1}
                      </button>
                      <div className="absolute right-1 top-0.5 z-20">
                        <ArrangerSpeaker id={track.id} item={{ type: "pad", padIndex }} label={`#${padIndex + 1}`} language={guiLanguage} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            </PatternSettings>
            {timingTarget?.trackId === track.id && timingTarget.padIndex === track.activePad && (() => {
              const cell = track.pads[track.activePad]?.rows.find(row => row.rowId === timingTarget.rowId)?.steps[timingTarget.step];
              const row = track.rows.find(row => row.id === timingTarget.rowId);
              if (!cell || !row) return null;
              const copy = noteTimingCopy[guiLanguage];
              return <div key={`${timingTarget.rowId}:${timingTarget.step}`} className="flex flex-wrap items-center gap-3 rounded border border-slate-600 p-2" role="group" aria-label={drummerRatchetCopy[guiLanguage].properties}
                onKeyDown={event => { if (event.key === "Escape") setTimingTarget(null); }}>
                <span className="text-xs text-slate-300">{copy.key} {row.key} · {copy.step} {timingTarget.step + 1}</span>
                <div className="w-48"><NoteTimingControl value={cell.timingOffsetPercent ?? 0} timing={track.timing} language={guiLanguage}
                  onChange={value => onDrummerSequencerCellTimingOffsetChange?.(track.id, timingTarget.rowId, timingTarget.step, value)} />
                </div>
                <DrummerRatchetControl cell={cell} language={guiLanguage}
                  onChange={(count, end) => onDrummerSequencerCellRatchetsChange?.(track.id, timingTarget.rowId, timingTarget.step, count, end)} />
                <button type="button" className="ml-auto" onClick={() => setTimingTarget(null)} aria-label={drummerRatchetCopy[guiLanguage].close}>×</button>
              </div>;
            })()}
            <RetainedScroll owner={`device:${track.id}`} field="grid" className="overflow-x-auto pb-1">
              <div
                className="grid w-full items-center gap-x-1 gap-y-1"
                style={{
                  gridTemplateColumns: `minmax(136px, 136px) repeat(${track.stepCount}, minmax(${stepMinWidth}px, 1fr))`,
                  minWidth: `${140 + track.stepCount * (stepMinWidth + 4)}px`
                }}
              >
                <BeatGroupHeaders timing={track.timing} stepCount={track.stepCount} language={guiLanguage} offset={1} />
                <div className="rounded-md border border-slate-700 bg-slate-950/70 px-2 py-1 text-[10px] uppercase tracking-[0.18em] text-slate-400">
                  Keys
                </div>
                {stepIndices.map((step) => {
                  const isCurrentStep = track.enabled && sequencer.isPlaying && localPlayhead === step;
                  return (
                    <div
                      key={`${track.id}-drum-header-${step}`}
                      style={{ borderLeftWidth: sequencerStepBoundary(track.timing, step).barStart ? 3 : sequencerStepBoundary(track.timing, step).beatStart ? 2 : 1 }}
                      className={`flex h-5 min-w-0 items-center justify-center rounded border font-mono text-[9px] ${isCurrentStep
                          ? "border-emerald-400/80 bg-emerald-400/15 text-emerald-200"
                          : "border-slate-700 bg-slate-950/70 text-slate-400"
                        }`}
                    >
                      {step + 1}
                    </div>
                  );
                })}

                {track.rows.map((row, rowIndex) => {
                  const activePad = track.pads[track.activePad];
                  const padRow = activePad?.rows.find((candidate) => candidate.rowId === row.id) ?? null;
                  return (
                    <Fragment key={`${track.id}-drum-row-${row.id}`}>
                      <div className="flex h-7 items-center gap-0.5 rounded-md border border-slate-700 bg-slate-950/70 px-1">
                        <span className="w-4 text-center font-mono text-[9px] text-slate-500">
                          {rowIndex + 1}
                        </span>
                        <input
                          type="number"
                          min={0}
                          max={127}
                          step={1}
                          value={row.key}
                          onChange={(event) => {
                            const raw = event.target.value.trim();
                            if (raw.length === 0) {
                              return;
                            }
                            const nextKey = Number(raw);
                            onDrummerSequencerRowKeyChange(track.id, row.id, nextKey);
                            if (!missingNoteInstrument(track.id, authored, context.instrumentBindings))
                              onDrummerSequencerRowKeyPreview?.(nextKey, track.midiChannel);
                          }}
                          className="w-14 rounded border border-slate-600 bg-slate-950 px-1 py-0.5 text-center font-mono text-[11px] text-slate-100 outline-none ring-accent/40 transition focus:ring"
                          aria-label={`Drum key ${rowIndex + 1}`}
                        />
                        <button
                          type="button"
                          onClick={() => confirmDelete(ui.remove, rowIndex + 1, () => onDrummerSequencerRowRemove(track.id, row.id))}
                          disabled={track.rows.length <= 1}
                          className="rounded border border-slate-700 bg-slate-900 px-0.5 py-0.5 text-[9px] text-slate-300 transition hover:border-rose-400 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
                          title={ui.remove}
                          aria-label={`${ui.remove} drum key ${rowIndex + 1}`}
                        >
                          x
                        </button>
                      </div>

                      {stepIndices.map((step) => {
                        const cell = padRow?.steps[step] ?? { active: false, velocity: 127 };
                        const isCurrentStep = track.enabled && sequencer.isPlaying && localPlayhead === step;
                        const isVelocityDragTarget =
                          drummerVelocityDragState?.trackId === track.id &&
                          drummerVelocityDragState.rowId === row.id &&
                          drummerVelocityDragState.stepIndex === step;
                        const draggedVelocity = isVelocityDragTarget
                          ? (drummerVelocityDragState?.velocity ?? cell.velocity)
                          : null;
                        const activeAlpha = 0.14 + (Math.max(0, Math.min(127, cell.velocity)) / 127) * 0.86;
                        const ledDotStyle: CSSProperties | undefined = cell.active
                          ? isCurrentStep
                            ? {
                              borderColor: "rgb(74 222 128)",
                              backgroundColor: `rgba(74, 222, 128, ${activeAlpha})`,
                              boxShadow: `0 0 ${4 + activeAlpha * 8}px rgba(74, 222, 128, ${0.35 + activeAlpha * 0.45})`
                            }
                            : {
                              borderColor: "rgb(251 113 133)",
                              backgroundColor: `rgba(251, 113, 133, ${activeAlpha})`,
                              boxShadow: `0 0 ${3 + activeAlpha * 6}px rgba(251, 113, 133, ${0.25 + activeAlpha * 0.35})`
                            }
                          : undefined;
                        const ledDotClass = cell.active
                          ? isCurrentStep
                            ? "h-3 w-3 rounded-full border animate-pulse"
                            : "h-3 w-3 rounded-full border"
                          : "h-3 w-3 rounded-full border border-slate-500 bg-slate-700";

                        return (
                          <button
                            key={`${track.id}-drum-led-${row.id}-${step}`}
                            style={{ borderLeftWidth: sequencerStepBoundary(track.timing, step).barStart ? 3 : sequencerStepBoundary(track.timing, step).beatStart ? 2 : 1 }}
                            type="button"
                            onPointerDown={(event) =>
                              handleDrummerLedPointerDown(
                                event,
                                track.id,
                                row.id,
                                step,
                                cell.active,
                                cell.velocity,
                                cell.timingOffsetPercent ?? 0,
                                track.activePad
                              )
                            }
                            onPointerMove={handleDrummerLedPointerMove}
                            onPointerUp={handleDrummerLedPointerEnd}
                            onPointerCancel={cancelDrummerLedPointer}
                            onContextMenu={(event) => {
                              event.preventDefault();
                              setTimingTarget({ trackId: track.id, rowId: row.id, step, padIndex: track.activePad });
                            }}
                            onKeyDown={(event) => {
                              if ((event.shiftKey && event.key === "F10") || event.key === "ContextMenu") {
                                event.preventDefault();
                                setTimingTarget({ trackId: track.id, rowId: row.id, step, padIndex: track.activePad });
                              }
                              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                                event.preventDefault();
                                onDrummerSequencerCellTimingOffsetChange?.(track.id, row.id, step,
                                  normalizeTimingOffset((cell.timingOffsetPercent ?? 0) + (event.key === "ArrowLeft" ? -1 : 1)));
                              }
                              if (event.key === " " || event.key === "Enter") {
                                event.preventDefault();
                                onDrummerSequencerCellToggle(track.id, row.id, step);
                              }
                              if (event.key === "ArrowUp") {
                                event.preventDefault();
                                if (!cell.active) {
                                  onDrummerSequencerCellToggle(track.id, row.id, step, true);
                                }
                                onDrummerSequencerCellVelocityChange(
                                  track.id,
                                  row.id,
                                  step,
                                  Math.min(127, cell.velocity + 8)
                                );
                              }
                              if (event.key === "ArrowDown") {
                                event.preventDefault();
                                if (!cell.active) {
                                  onDrummerSequencerCellToggle(track.id, row.id, step, true);
                                }
                                onDrummerSequencerCellVelocityChange(
                                  track.id,
                                  row.id,
                                  step,
                                  Math.max(0, cell.velocity - 8)
                                );
                              }
                            }}
                            className={`relative flex h-7 min-w-0 items-center justify-center rounded-md border ${isCurrentStep
                                ? "border-emerald-500/60 bg-emerald-950/10"
                                : "border-slate-700 bg-slate-900/35 hover:bg-slate-800/35"
                              }`}
                            aria-pressed={cell.active}
                            aria-label={`${drummerCellDescription(cell, row.key, step, guiLanguage)}, ${timingDescription(cell.timingOffsetPercent ?? 0, track.timing, guiLanguage)}`}
                            title={`${noteTimingCopy[guiLanguage].drumHint} ${drummerRatchetCopy[guiLanguage].hint} | ${drummerCellDescription(cell, row.key, step, guiLanguage)} | ${timingDescription(cell.timingOffsetPercent ?? 0, track.timing, guiLanguage)}`}
                          >
                            {draggedVelocity !== null ? (
                              <span className="pointer-events-none absolute -top-6 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-rose-300/70 bg-slate-950/95 px-2 py-0.5 font-mono text-[10px] text-rose-100 shadow-[0_8px_20px_rgba(2,6,23,0.45)]">
                                {ui.dragVelocity(draggedVelocity)}
                              </span>
                            ) : null}
                            <span className={ledDotClass} style={{ ...ledDotStyle, transform: `translateX(${(cell.timingOffsetPercent ?? 0) * 0.18}px)` }} aria-hidden="true" />
                            {(cell.ratchets ?? 1) > 1 && <span className="pointer-events-none absolute left-0.5 top-0 font-mono text-[8px] text-amber-200" aria-hidden="true">×{cell.ratchets}</span>}
                            {!!cell.timingOffsetPercent && <span className="pointer-events-none absolute bottom-0 right-0 font-mono text-[8px] text-slate-300">{cell.timingOffsetPercent > 0 ? "+" : ""}{cell.timingOffsetPercent}%</span>}
                            <span className="sr-only">{cell.velocity}</span>
                          </button>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </div>
            </RetainedScroll>
          </article>
        );
      })}
    </div>
  </>;
}

function ControllerSequencersBody({ context }: { context: ReturnType<typeof useSequencerPageContext> }) {
  const clipEditing = useContext(ClipEditingContext);
  const singlePattern = useSinglePatternEditor();
  const {
    sequencer: playbackSequencer,
    onHelpRequest,
    guiLanguage,
    renderDeviceName,
    ui,
    transportStateClass,
    onControllerSequencerEnabledChange,
    instrumentsRunning,
    transportStopButtonClass,
    transportStartButtonClass,
    onControllerSequencerClearSteps,
    onRemoveControllerSequencer,
    canRemovePerformDevice,
    controlLabelClass,
    onControllerSequencerNumberChange,
    onControllerSequencerModeChange,
    onControllerSequencerResetValueChange,
    onControllerSequencerGatePercentChange,
    onControllerSequencerStepChange,
    onControllerSequencerTargetChannelsChange,
    controlFieldClass,
    onControllerSequencerMeterNumeratorChange,
    onControllerSequencerMeterDenominatorChange,
    onControllerSequencerStepsPerBeatChange,
    onControllerSequencerBeatRateChange,
    onControllerSequencerStepCountChange,
    onControllerSequencerPadLoopEnabledChange,
    onControllerSequencerPadLoopPatternChange,
    onControllerSequencerPadPress,
    onControllerSequencerPadCopy,
    sequencerTransportSubunit,
    onControllerSequencerKeypointAdd,
    onControllerSequencerKeypointChange,
    onControllerSequencerKeypointRemove,
  } = context;
  const editingPads = useAppStore(state => state.sequencerEditingPads);
  const selectEditingPad = useAppStore(state => state.selectSequencerEditingPad);
  const authored = useAppStore(state => state.sequencer);
  const sequencer = clipEditing ? playbackSequencer : sequencerEditingView(playbackSequencer, editingPads);
  useEffect(() => {
    if (singlePattern) return;
    for (const track of [...authored.tracks, ...authored.drummerTracks, ...authored.controllerSequencers]) {
      if (editingPads[track.id] === undefined) selectEditingPad(track.id, track.activePad);
    }
  }, [authored, editingPads, selectEditingPad, singlePattern]);


  return <>
    <div className="space-y-3">
      {sequencer.controllerSequencers.map((controllerSequencer, controllerSequencerIndex) => {
        const controllerSequencerIsRunning = sequencer.isPlaying && controllerSequencer.enabled;
        const manualPlayback = controllerSequencerIsRunning && !controllerSequencer.padLoopEnabled;
        const playingPad = playbackSequencer.controllerSequencers.find(t => t.id === controllerSequencer.id)?.activePad;

        return (
          <article
            key={controllerSequencer.id}
            id={`sequencer-${controllerSequencer.id}`}
            className="relative rounded-xl border border-slate-700 bg-slate-900/70 p-2.5 pr-10"
          >
            <PatternSettings>
            {onHelpRequest ? (
              <HelpIconButton
                guiLanguage={guiLanguage}
                onClick={() => onHelpRequest("sequencer_controller_sequencer")}
                className="absolute right-2 top-2 z-10 inline-flex h-6 w-6 items-center justify-center rounded-full border border-slate-500 bg-slate-950/90 text-xs font-bold text-slate-100 transition hover:border-accent hover:text-accent"
              />
            ) : null}
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {renderDeviceName("controllerSequencers", controllerSequencer, ui.controllerSequencerWithIndex(controllerSequencerIndex + 1))}
              <span className={transportStateClass}>
                {controllerSequencerIsRunning ? ui.running : ui.stopped}
              </span>
              <button hidden={singlePattern}
                type="button"
                onClick={() =>
                  onControllerSequencerEnabledChange(controllerSequencer.id, !controllerSequencerIsRunning)
                }
                disabled={!instrumentsRunning && !controllerSequencerIsRunning}
                className={
                  controllerSequencerIsRunning ? transportStopButtonClass : transportStartButtonClass
                }
              >
                {controllerSequencerIsRunning ? ui.stop : ui.start}
              </button>
              <button
                type="button"
                onClick={() => confirmDelete(ui.clearSteps, controllerSequencer.name, () => onControllerSequencerClearSteps(controllerSequencer.id))}
                className="rounded-md border border-slate-500/70 bg-slate-800/70 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-400 hover:bg-slate-700"
              >
                {ui.clearSteps}
              </button>
              {!controllerSequencer.automationTarget && !sequencer.clipArrangement?.lanes.some(l => l.id === controllerSequencer.id && l.instrumentId) && <MidiChannelSelector channels={controllerSequencer.targetChannels} ui={ui}
                onChange={(channels) => onControllerSequencerTargetChannelsChange(controllerSequencer.id, channels)} />}
              <button hidden={singlePattern}
                type="button"
                onClick={() => confirmDelete(ui.remove, controllerSequencer.name, () => onRemoveControllerSequencer(controllerSequencer.id))}
                disabled={!canRemovePerformDevice}
                className="ml-auto rounded-md border border-rose-500/60 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {ui.remove}
              </button>
            </div>

            <div className="mb-2 grid gap-3 xl:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]">
            <div className="flex flex-wrap content-start items-end gap-2">
              <div className="flex flex-col gap-1">
                <span className={controlLabelClass}>{controllerModeCopy[guiLanguage].mode}</span>
                <div role="group" aria-label={controllerModeCopy[guiLanguage].mode} className="flex rounded-md border border-slate-600 p-0.5">
                  {(["curve", "step", "gate"] as const).map(mode => <button key={mode} type="button"
                    aria-pressed={controllerSequencer.controllerMode === mode}
                    onClick={() => onControllerSequencerModeChange?.(controllerSequencer.id, mode)}
                    className={`rounded px-2 py-1 text-xs ${controllerSequencer.controllerMode === mode ? "bg-cyan-500/20 text-cyan-100" : "text-slate-400 hover:text-slate-100"}`}>
                    {controllerModeCopy[guiLanguage][mode]}
                  </button>)}
                </div>
              </div>
              {controllerSequencer.controllerMode === "gate" && <label className="flex flex-col gap-1">
                <span className={controlLabelClass}>{controllerModeCopy[guiLanguage].duration} · {controllerSequencer.gatePercent ?? 50}%</span>
                <input type="range" min={1} max={99} step={1} value={controllerSequencer.gatePercent ?? 50}
                  aria-label={controllerModeCopy[guiLanguage].duration}
                  onChange={event => onControllerSequencerGatePercentChange?.(controllerSequencer.id, Number(event.target.value))}
                  className="h-8 w-36 accent-cyan-400" />
              </label>}
              {controllerSequencer.controllerMode !== "curve" && <label className="flex flex-col gap-1" title={controllerModeCopy[guiLanguage].resetHint}>
                <span className={controlLabelClass}>{controllerModeCopy[guiLanguage].reset}</span>
                <input type="number" min={0} max={127} step={1} value={controllerSequencer.resetValue}
                  onChange={event => onControllerSequencerResetValueChange?.(controllerSequencer.id, Number(event.target.value))}
                  className={`${controlFieldClass} w-24`} />
              </label>}

              <label className="flex min-w-[120px] flex-col gap-1">
                <span className={controlLabelClass}>{ui.controllerNumber}</span>
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={controllerSequencer.controllerNumber}
                  disabled={!!controllerSequencer.automationTarget}
                  onChange={(event) =>
                    onControllerSequencerNumberChange(controllerSequencer.id, Number(event.target.value))
                  }
                  className={`${controlFieldClass} w-24`}
                />
              </label>

              {!(controllerSequencer.automationTarget && controllerSequencer.controllerMode === "curve") && <SequencerTimingControls id={controllerSequencer.id} timing={controllerSequencer.timing} lengthBeats={controllerSequencer.lengthBeats} pads={controllerSequencer.pads} language={guiLanguage} controller
                onMeterNumerator={value => onControllerSequencerMeterNumeratorChange(controllerSequencer.id, value)}
                onMeterDenominator={value => onControllerSequencerMeterDenominatorChange(controllerSequencer.id, value)}
                onSubdivision={value => onControllerSequencerStepsPerBeatChange(controllerSequencer.id, value)}
                onLength={value => onControllerSequencerStepCountChange(controllerSequencer.id, value)}
                onSpeed={(n, d) => onControllerSequencerBeatRateChange(controllerSequencer.id, n, d)} />}

              <div className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-200">
                CC {controllerSequencer.controllerNumber}
              </div>

            </div>
            <div className="min-w-0 space-y-2">
              <PerformanceAuditionControls hidden={singlePattern} compact id={controllerSequencer.id} language={guiLanguage} editingPad={controllerSequencer.activePad} playingPad={playbackSequencer.controllerSequencers.find(t => t.id === controllerSequencer.id)?.activePad} queuedPad={controllerSequencer.queuedPad} playing={sequencer.isPlaying && controllerSequencer.enabled} item={{ type: "pad", padIndex: controllerSequencer.activePad }} manualLaunch={controllerSequencer.padLoopEnabled ? undefined : () => { onControllerSequencerPadPress(controllerSequencer.id, controllerSequencer.activePad); if (!sequencer.isPlaying || !controllerSequencer.enabled) onControllerSequencerEnabledChange(controllerSequencer.id, true); }} />
              <PatternWorkspace track={controllerSequencer} language={guiLanguage}
                padHasContent={index => controllerPadHasContent(controllerSequencer.pads[index], controllerSequencer.controllerMode)}
                onSourceChange={enabled => onControllerSequencerPadLoopEnabledChange(controllerSequencer.id, enabled)}
                onPatternChange={pattern => onControllerSequencerPadLoopPatternChange(controllerSequencer.id, pattern)} />
            </div>
            </div>

            <div className={singlePattern ? "hidden" : "mb-2"}>
              <div className="mb-1 text-xs uppercase tracking-[0.2em] text-slate-400">{ui.patternPads}</div>
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
                {Array.from({ length: 8 }, (_, padIndex) => {
                  const pad = controllerSequencer.pads[padIndex] ?? null;
                  const isActive = controllerSequencer.activePad === padIndex;
                  const isQueued = controllerSequencer.queuedPad === padIndex;
                  const padHasContent = controllerPadHasContent(pad ?? undefined, controllerSequencer.controllerMode);
                  return (
                    <div key={`${controllerSequencer.id}-pad-${padIndex}`} className="flex min-w-0 items-stretch gap-1">
                    <button
                      type="button"
                      draggable
                      onClick={() => {
                        selectEditingPad(controllerSequencer.id, padIndex);
                        if (manualPlayback) onControllerSequencerPadPress(controllerSequencer.id, padIndex);
                      }}
                      onDragStart={(event) => {
                        const payload = JSON.stringify({ trackId: controllerSequencer.id, padIndex });
                        event.dataTransfer.effectAllowed = "copy";
                        event.dataTransfer.setData(SEQUENCER_PAD_DRAG_MIME, payload);
                        event.dataTransfer.setData("text/plain", payload);
                      }}
                      onDragOver={(event) => {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "copy";
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        const payload = parseSequencerPadDragPayload(event);
                        if (
                          !payload ||
                          payload.trackId !== controllerSequencer.id ||
                          payload.padIndex === padIndex
                        ) {
                          return;
                        }
                        onControllerSequencerPadCopy(controllerSequencer.id, payload.padIndex, padIndex);
                      }}
                      className={`relative w-full rounded-md border px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] transition ${patternPadClass(manualPlayback ? playingPad === padIndex : isActive, isQueued, padHasContent)}`}
                      aria-pressed={isActive}
                      aria-label={`Controller pattern pad #${padIndex + 1}${isQueued ? " queued" : isActive ? " active" : ""}`}
                    >
                      #{padIndex + 1}
                    </button>
                    <ArrangerSpeaker id={controllerSequencer.id} item={{ type: "pad", padIndex }} label={`#${padIndex + 1}`} language={guiLanguage} />
                    </div>
                  );
                })}
              </div>
            </div>
            </PatternSettings>
            {controllerSequencer.controllerMode !== "curve" ? <ControllerSequencerStepEditor
              track={controllerSequencer} language={guiLanguage}
              transportSubunit={controllerSequencerIsRunning && playingPad === controllerSequencer.activePad ? sequencerTransportSubunit : null}
              onChange={(step, value) => onControllerSequencerStepChange?.(controllerSequencer.id, step, value)}
            /> : <ControllerSequencerCurveEditor
              ui={ui}
              controllerSequencer={controllerSequencer}
              playbackTransport={
                sequencer.isPlaying && controllerSequencer.enabled && playbackSequencer.controllerSequencers.find(t => t.id === controllerSequencer.id)?.activePad === controllerSequencer.activePad
                  ? {
                    transportSubunit: sequencerTransportSubunit,
                    transportSubunitDurationMs:
                      sequencerTransportSubunitDurationSeconds(sequencer.timing) * 1000
                  }
                  : null
              }
              onAddPoint={(position, value) =>
                onControllerSequencerKeypointAdd(controllerSequencer.id, position, value)
              }
              onPointChange={(keypointId, position, value) =>
                onControllerSequencerKeypointChange(controllerSequencer.id, keypointId, position, value)
              }
              onPointRemove={(keypointId) =>
                onControllerSequencerKeypointRemove(controllerSequencer.id, keypointId)
              }
            />}
          </article>
        );
      })}
    </div>
  </>;
}

function ArpeggiatorsBody({ context }: { context: ReturnType<typeof useSequencerPageContext> }) {
  const { sequencer, guiLanguage, ui, renderDeviceName, onHelpRequest, instrumentBindings, patches,
    canRemovePerformDevice, instrumentsRunning, onArpeggiatorChange, onArpeggiatorEnabledChange,
    onRemoveArpeggiator, onArpeggiatorPresetApply, onArpeggiatorPresetSave, onArpeggiatorCommand } = context;
  return <div className="grid gap-3">{sequencer.arpeggiators.map((arp, index) => <ArpeggiatorEditor
    key={arp.id} arp={arp} language={guiLanguage} ui={ui}
    name={renderDeviceName("arpeggiators", arp, ui.arpeggiatorWithIndex(index + 1))}
    help={onHelpRequest ? <HelpIconButton guiLanguage={guiLanguage} onClick={() => onHelpRequest("sequencer_arpeggiator")} /> : null}
    presets={sequencer.arpeggiatorPresets} instruments={instrumentBindings} patches={patches}
    canRemove={canRemovePerformDevice} engineRunning={instrumentsRunning} transportPlaying={sequencer.isPlaying}
    stepsPerBeat={sequencerTransportStepsPerBeat(sequencer.timing)}
    onChange={update => onArpeggiatorChange(arp.id, update)} onEnabled={enabled => onArpeggiatorEnabledChange(arp.id, enabled)}
    onRemove={() => onRemoveArpeggiator(arp.id)} onCommand={command => onArpeggiatorCommand?.(arp.id, command)}
    onPreset={(id, pad) => onArpeggiatorPresetApply(arp.id, id, pad)}
    onSave={(name, pad, update) => onArpeggiatorPresetSave(arp.id, name, pad, update)}
  />)}</div>;
}

function KeyboardSettings({ compact, id, label, children }: { compact: boolean; id: string; label: string; children: React.ReactNode }) {
  return compact ? <EditorDetails owner={`device:${id}`} field="keyboardSettings" summary={label} className="ws-keyboard-settings">
    {() => <div className="ws-keyboard-fields">{children}</div>}
  </EditorDetails> : children;
}

function PianoRollsBody({ context, compact = false }: { context: ReturnType<typeof useSequencerPageContext>; compact?: boolean }) {
  const [keyboardId, setKeyboardId] = usePerformanceEditorState("page", "keyboardId", "");
  const {
    sequencer,
    instrumentBindings,
    patches,
    instrumentsRunning,
    ui,
    scaleTypeLabels,
    modeLabels,
    renderDeviceName,
    transportStateClass,
    onPianoRollEnabledChange,
    transportStopButtonClass,
    transportStartButtonClass,
    onRemovePianoRoll,
    canRemovePerformDevice,
    controlLabelClass,
    onPianoRollMidiChannelChange,
    controlFieldClass,
    onPianoRollScaleChange,
    scaleOptions,
    onPianoRollModeChange,
    modeOptions,
    onPianoRollVelocityChange,
    onPianoRollAutoChordEnabledChange,
    onPianoRollAutoChordSizeChange,
    onPianoRollNoteOn,
    onPianoRollNoteOff,
  } = context;
  const pianoRollSelectClass = `${controlFieldClass} h-5 !py-0`;
  const channelOptions = useMemo(() => MIDI_CHANNELS.map(channel =>
    <option key={channel} value={channel}>{midiChannelOptionLabel(channel, instrumentBindings, patches, sequencer.arpeggiators)}</option>
  ), [instrumentBindings, patches, sequencer.arpeggiators]);
  const runtime = useAppStore(state => state.sequencerRuntime);
  const auditions = useAppStore(state => state.performanceAuditions);
  const auditionDraft = useAppStore(state => state.clipAuditionDraft);
  const song = useSongPlaybackState();
  const runningSequencerTheories = useMemo(
    () => pianoRollFollowingTheories(song, runtime, auditions, auditionDraft),
    [song, runtime, auditions, auditionDraft]
  );
  const runningSequencerSummary = useMemo(() => {
    if (runningSequencerTheories.length === 0) {
      return null;
    }

    const first = runningSequencerTheories[0];
    const sharedMode = runningSequencerTheories.every((theory) => theory.mode === first.mode)
      ? first.mode
      : null;
    const tonic = resolveScaleRoot(first.scaleRoot).pitchClass;
    const sharedScale = runningSequencerTheories.every((theory) => resolveScaleRoot(theory.scaleRoot).pitchClass === tonic)
      ? { scaleRoot: first.scaleRoot, scaleType: sharedMode ? linkedScaleTypeForMode(sharedMode) : "neutral" as const }
      : null;
    const highlightTheories: PianoRollHighlightTheory[] =
      sharedScale && sharedMode
        ? [{ scaleRoot: sharedScale.scaleRoot, mode: sharedMode }]
        : runningSequencerTheories.map((theory) => ({
          scaleRoot: theory.scaleRoot,
          mode: theory.mode
        }));

    return {
      sharedScale,
      sharedMode,
      highlightTheories
    };
  }, [runningSequencerTheories]);
  const keyboardHelp = compact && context.onHelpRequest && <HelpIconButton guiLanguage={context.guiLanguage} topic={ui.pianoRolls}
    className="ws-help" onClick={() => context.onHelpRequest?.("sequencer_piano_rolls")} />;
  const keyboard = sequencer.pianoRolls.find(roll => roll.id === keyboardId) ?? sequencer.pianoRolls[0];
  return <>
    {compact && !keyboard && <div className="flex items-center gap-2"><button onClick={context.onAddPianoRoll}>{ui.addPianoRoll}</button>{keyboardHelp}</div>}
    <div className="space-y-3">
      {sequencer.pianoRolls.map((roll, rollIndex) => {
        if (compact && keyboard?.id !== roll.id) return null;
        const followSummary = instrumentsRunning && roll.enabled ? runningSequencerSummary : null;
        const followsMixedScale = followSummary !== null && followSummary.sharedScale === null;
        const followsMixedMode = followSummary !== null && followSummary.sharedMode === null;
        const effectiveScaleRoot = followSummary?.sharedScale?.scaleRoot ?? roll.scaleRoot;
        const effectiveScaleType = followSummary?.sharedScale?.scaleType ?? roll.scaleType;
        const effectiveScaleValue = followsMixedScale
          ? MIXED_SELECT_VALUE
          : `${effectiveScaleRoot}:${effectiveScaleType}`;
        const effectiveScaleLabel = followsMixedScale
          ? ui.mixed
          : scaleLabelFor(effectiveScaleRoot, effectiveScaleType, scaleTypeLabels);
        const effectiveMode = followSummary?.sharedMode ?? roll.mode;
        const effectiveModeValue = followsMixedMode ? MIXED_SELECT_VALUE : effectiveMode;
        const effectiveModeLabel = followsMixedMode ? ui.mixed : modeLabels[effectiveMode];
        const keyboardHighlightTheories =
          followSummary?.highlightTheories ?? [{ scaleRoot: roll.scaleRoot, mode: roll.mode }];
        const destination = midiChannelOptionLabel(roll.midiChannel, instrumentBindings, patches, sequencer.arpeggiators);
        const arp = sequencer.arpeggiators.find(a => a.inputChannel === roll.midiChannel);
        const target = arp && arpTarget(sequencer.clipArrangement?.lanes.find(l => l.id === arp.id), arp, instrumentBindings);
        const route = arp ? destination + " → " + (target
          ? midiChannelOptionLabel(target.midiChannel, instrumentBindings, patches)
          : arpeggiatorCopy(context.guiLanguage).missing) : destination;
        const name = renderDeviceName("pianoRolls", roll, ui.pianoRollWithIndex(rollIndex + 1));
        return (
          <article key={roll.id} data-live-keyboard={compact ? roll.id : undefined} className="rounded-xl border border-slate-700 bg-slate-900/65 p-2.5">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {compact && sequencer.pianoRolls.length > 1 && <label className="ws-keyboard-picker">{ui.pianoRolls} <select value={roll.id} onChange={e => setKeyboardId(e.target.value)}>{sequencer.pianoRolls.map(item => <option key={item.id} value={item.id}>{laneMidiLabel(item)} · {item.name}</option>)}</select></label>}
              <div className="ws-keyboard-identity">
                {name}
                <label className="ws-channel-trigger ws-keyboard-destination" title={route}>
                  <span aria-hidden="true">{destination}</span>
                  <span aria-hidden="true">▾</span>
                  <select aria-label={`${ui.midiChannel} · ${roll.name}`} value={roll.midiChannel}
                    onChange={event => onPianoRollMidiChannelChange(roll.id, Number(event.target.value))}>
                    {channelOptions}
                  </select>
                </label>
              </div>
              {keyboardHelp}
              <span className={transportStateClass}>{roll.enabled ? ui.running : ui.stopped}</span>
              <button
                type="button"
                onClick={() => onPianoRollEnabledChange(roll.id, !roll.enabled)}
                className={roll.enabled ? transportStopButtonClass : transportStartButtonClass}
              >
                {roll.enabled ? ui.stop : ui.start}
              </button>
              <button hidden={!!sequencer.clipArrangement}
                type="button"
                onClick={() => confirmDelete(ui.remove, roll.name, () => onRemovePianoRoll(roll.id))}
                disabled={!canRemovePerformDevice}
                className="ml-auto rounded-md border border-rose-500/60 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {ui.remove}
              </button>
              {compact && !sequencer.clipArrangement && <button onClick={context.onAddPianoRoll}>{ui.addPianoRoll}</button>}
            </div>

            <KeyboardSettings compact={compact} id={roll.id} label={liveCopy(context.guiLanguage)("settings")}>
            <div className="mb-2 flex flex-wrap items-start gap-2">
              <label className="flex flex-col gap-1">
                <span className={controlLabelClass}>{ui.velocity}</span>
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={roll.velocity}
                  onChange={(event) => onPianoRollVelocityChange(roll.id, Number(event.target.value))}
                  className={`${controlFieldClass} w-24`}
                />
              </label>
              <label className="flex min-w-[180px] flex-col gap-1">
                <span className={controlLabelClass}>{ui.scale}</span>
                <select
                  value={effectiveScaleValue}
                  disabled={followSummary !== null}
                  onChange={(event) => {
                    const selected = parseSequencerScaleValue(event.target.value);
                    if (selected) {
                      onPianoRollScaleChange(roll.id, selected.root, selected.type);
                    }
                  }}
                  className={pianoRollSelectClass}
                >
                  {followsMixedScale ? (
                    <option value={MIXED_SELECT_VALUE} disabled>
                      {ui.mixed}
                    </option>
                  ) : null}
                  {scaleOptions.map((option) => (
                    <option key={`${roll.id}-${option.value}`} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex min-w-[160px] flex-col gap-1">
                <span className={controlLabelClass}>{ui.mode}</span>
                <select
                  value={effectiveModeValue}
                  disabled={followSummary !== null}
                  onChange={(event) => onPianoRollModeChange(roll.id, event.target.value as SequencerMode)}
                  className={pianoRollSelectClass}
                >
                  {followsMixedMode ? (
                    <option value={MIXED_SELECT_VALUE} disabled>
                      {ui.mixed}
                    </option>
                  ) : null}
                  {modeOptions.map((option) => (
                    <option key={`${roll.id}-mode-${option.value}`} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className={controlLabelClass}>{ui.autoChord}</span>
                <input
                  type="checkbox"
                  checked={roll.autoChordEnabled}
                  onChange={event => onPianoRollAutoChordEnabledChange(roll.id, event.target.checked)}
                  className="h-5 w-5 accent-accent"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className={controlLabelClass}>{ui.chordNotes}</span>
                <select
                  value={roll.autoChordSize}
                  disabled={!roll.autoChordEnabled}
                  onChange={event => onPianoRollAutoChordSizeChange(roll.id, Number(event.target.value))}
                  className={`${pianoRollSelectClass} w-24 disabled:opacity-45`}
                >
                  {[3, 4, 5].map(size => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>
            </div>

            <div className="mb-2 text-[11px] text-slate-500">
              {ui.inScaleHighlightInfo(effectiveScaleLabel, effectiveModeLabel)}
              {roll.autoChordEnabled && <span className="ml-2">{ui.autoChordHint}</span>}
            </div>

            </KeyboardSettings>
            <div className="max-w-full">
              <PianoRollKeyboard
                key={roll.midiChannel}
                language={context.guiLanguage}
                ui={ui}
                roll={roll}
                instrumentsRunning={instrumentsRunning}
                highlightTheories={keyboardHighlightTheories}
                onNoteOn={onPianoRollNoteOn}
                onNoteOff={onPianoRollNoteOff}
              />
            </div>
          </article>
        );
      })}
    </div>
  </>;
}

function MidiControllersBody({ context, live }: { context: ReturnType<typeof useSequencerPageContext>; live: boolean }) {
  const {
    sequencer,
    ui,
    renderDeviceName,
    transportStateClass,
    controlLabelClass,
    onMidiControllerNumberChange,
    onMidiControllerTargetChannelsChange,
    controlFieldClass,
    onMidiControllerGestureChange,
    onMidiControllerEnabledChange,
    transportStopButtonClass,
    transportStartButtonClass,
    onRemoveMidiController,
    canRemovePerformDevice,
    onMidiControllerValueChange,
  } = context;

  return <>
    {sequencer.midiControllers.length === 0 ? (
      <div className="rounded-lg border border-slate-700 bg-slate-900/60 px-3 py-2 text-xs text-slate-400">
        {ui.noControllersHint}
      </div>
    ) : (
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {sequencer.midiControllers.map((controller, controllerIndex) => (
          <article key={controller.id} className="rounded-xl border border-slate-700 bg-slate-900/65 p-2.5">
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-col items-start gap-2">
                {renderDeviceName("midiControllers", controller, ui.controllerWithIndex(controllerIndex + 1))}
                {live && <span className="max-w-full break-words text-xs text-slate-300">{laneMidiLabel(controller)} · {context.instrumentName(controller)}</span>}
                <span className={transportStateClass}>{controller.enabled ? ui.running : ui.stopped}</span>
              </div>
              <div className="ml-auto min-w-0 shrink-0">
                <MidiChannelSelector channels={controller.targetChannels} rows={2} ui={ui}
                  onChange={(channels) => onMidiControllerTargetChannelsChange(controller.id, channels)} />
              </div>
            </div>

            <div className="mb-2 flex flex-wrap items-end gap-2">
              <label className="flex min-w-[120px] flex-col gap-1">
                <span className={controlLabelClass}>{ui.controllerNumber}</span>
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={controller.controllerNumber}
                  onChange={(event) => onMidiControllerNumberChange(controller.id, Number(event.target.value))}
                  className={`${controlFieldClass} w-24`}
                />
              </label>
              <button
                type="button"
                onClick={() => onMidiControllerEnabledChange(controller.id, !controller.enabled)}
                className={controller.enabled ? transportStopButtonClass : transportStartButtonClass}
              >
                {controller.enabled ? ui.stop : ui.start}
              </button>
              <button
                type="button"
                onClick={() => confirmDelete(ui.remove, controller.name, () => onRemoveMidiController(controller.id))}
                disabled={!canRemovePerformDevice}
                className="ml-auto rounded-md border border-rose-500/60 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {ui.remove}
              </button>
            </div>

            <div className="flex items-center gap-3">
              <MidiControllerKnob
                ariaLabel={ui.controllerKnobValue(controller.value)}
                value={controller.value}
                disabled={false}
                onChange={(value) => onMidiControllerValueChange(controller.id, value)}
                onGestureChange={(active) => onMidiControllerGestureChange?.(controller.id, active)}
              />
              <div className="space-y-1">
                <div className={controlLabelClass}>{ui.value}</div>
                <div className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100">
                  {controller.value}
                </div>
                <div className="text-[10px] text-slate-500">{ui.clickDragHint}</div>
              </div>
            </div>
          </article>
        ))}
      </div>
    )}
  </>;
}

function RackSummary({ context }: { context: ReturnType<typeof useSequencerPageContext> }) {
  const { instrumentBindings, ui, rackInstrumentRows, patchById, guiLanguage } = context;
  return (instrumentBindings.length === 0 ? (
    <div className="text-xs text-slate-400">{ui.noInstrumentHint}</div>
  ) : (
    <RetainedScroll owner="rack" field="summaryScroll"
      tabIndex={0}
      role="region"
      aria-label={ui.instrumentRack}
      className="flex min-w-0 flex-nowrap gap-2 overflow-x-auto whitespace-nowrap pb-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      {[...rackInstrumentRows.standard, ...rackInstrumentRows.alwaysOn].map(({ binding }, index) => {
        const patch = patchById.get(binding.patchId);
        const name = patch?.name ?? `${audioCopy(guiLanguage)("missing")}: ${binding.patchId}`;
        const channel = patch?.always_on ? audioCopy(guiLanguage)("continuous") : `${ui.channel} ${binding.midiChannel}`;
        return (
          <Fragment key={binding.id}>
            {index === rackInstrumentRows.standard.length && index > 0 && <span role="separator" aria-orientation="vertical" className="mx-1 self-stretch border-l border-slate-600/60" />}
            <span title={`${channel} · ${name}`} className="inline-flex shrink-0 items-center gap-1.5 rounded border border-slate-700 bg-slate-900 px-2 py-1">
              <span className="text-cyan-200">{channel}</span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span className="max-w-56 truncate text-slate-200">{name}</span>
            </span>
          </Fragment>
        );
      })}
    </RetainedScroll>
  ));
}
