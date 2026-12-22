export type SignalType = "a" | "k" | "i" | "S" | "f";
export type AppPage = "instrument" | "sequencer" | "config";
export type GuiLanguage = "english" | "german" | "french" | "spanish";
export type HelpDocId =
  | "perform_project_transport"
  | "perform_arrange"
  | "perform_live"
  | "perform_mix"
  | "perform_mixer"
  | "perform_rack"
  | "perform_routing"
  | "instrument_patch_toolbar"
  | "instrument_opcode_catalog"
  | "instrument_graph_editor"
  | "instrument_runtime_panel"
  | "sequencer_instrument_rack"
  | "sequencer_score_sequencer"
  | "sequencer_tracks"
  | "sequencer_track_editor"
  | "sequencer_multitrack_arranger"
  | "sequencer_clip_arranger"
  | "sequencer_song_materials"
  | "sequencer_scratchpad"
  | "sequencer_mixer"
  | "sequencer_drummer_sequencer"
  | "sequencer_controller_sequencer"
  | "sequencer_arpeggiator"
  | "sequencer_piano_rolls"
  | "sequencer_midi_controllers"
  | "config_audio_engine"
  | "config_browser_clock_latency"
  | "config_engine_values";

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export interface JsonObject {
  [key: string]: JsonValue;
}

export interface PortSpec {
  id: string;
  name: string;
  signal_type: SignalType;
  accepted_signal_types?: SignalType[];
  required: boolean;
  default?: string | number | null;
  description: string;
}

export interface OpcodeSpec {
  name: string;
  category: string;
  description: string;
  icon: string;
  documentation_markdown: string;
  documentation_url: string;
  inputs: PortSpec[];
  outputs: PortSpec[];
  template: string;
  tags: string[];
}

export interface NodePosition {
  x: number;
  y: number;
}

export interface NodeInstance {
  id: string;
  opcode: string;
  params: Record<string, string | number | boolean>;
  position: NodePosition;
}

export interface Connection {
  id?: string;
  from_node_id: string;
  from_port_id: string;
  to_node_id: string;
  to_port_id: string;
}

export interface EngineConfig {
  sr: number;
  control_rate: number;
  ksmps: number;
  nchnls: number;
  software_buffer: number;
  hardware_buffer: number;
  "0dbfs": number;
}

export interface AudioPortGroup {
  id: string; name: string; direction: "input" | "output"; layout: "mono" | "stereo" | "custom";
  ports: string[]; purpose: "main" | "aux" | "sidechain" | "custom";
}
export interface AudioInterface {
  role: "instrument" | "effect" | "output" | "custom"; groups: AudioPortGroup[];
  mainInput?: string | null; mainOutput?: string | null; guided?: boolean;
}
export interface AudioRoute {
  id: string; sourceId: string; sourcePort: string; targetId: string; targetPort: string;
  kind: "main" | "send" | "insert" | "custom"; sourceStage: "raw" | "strip"; targetStage: "input" | "strip";
}
export type RoutingLayout = Record<string, { x: number; y: number }>;
export interface AudioGraph { routes: AudioRoute[]; masterId: string | null; insertOwners: Record<string, string>; }
export interface MixerStrip { gainCC?: number | null; balanceCC?: number | null; gainDb: number | null; balance: number; mute: boolean; solo: boolean; bypass?: boolean; }
export interface MixerSend { gainCC?: number | null; gainDb: number | null; tap: "pre" | "post"; }
export interface MixerState { midiChannel?: number; strips: Record<string, MixerStrip>; sends: Record<string, MixerSend>; }
export interface MixerAutomation {
  revision: number;
  controls: { id: string; parameter: "gain" | "balance" | "send"; value: number | null }[];
}
export type ControllerMidiChannel = "auto" | "off" | number;
export interface MixerResponse { configuration_generation?: number; mixer: MixerState; revision: number; automation?: MixerAutomation; }
export interface AudioRoutingEndpoint {
  id: string; name: string; midiChannel: number; stage: "raw" | "strip" | "input";
  ports: string[]; insertOwnerId?: string;
}
export interface AudioFeedbackStep {
  source: AudioRoutingEndpoint; target: AudioRoutingEndpoint; kind: AudioRoute["kind"]; routeIds: string[];
}
export interface AudioDiagnostic {
  code: string; message: string; severity: "warning" | "error"; instanceId?: string; routeId?: string;
  routeIds?: string[]; instanceIds?: string[]; routingPath?: AudioFeedbackStep[];
  direction?: "input" | "output" | null; ports?: string[];
}

export interface PatchGraph {
  control_flow?: Record<string, ControlFlowBlock>;
  audio_interface?: AudioInterface | null;
  nodes: NodeInstance[];
  connections: Connection[];
  ui_layout: JsonObject;
  /** Legacy input only. Engine settings belong to the project. */
  engine_config?: EngineConfig;
}

export interface ControlFlowCase {
  id: string;
  name: string;
  value: number | null;
  node_ids: string[];
  result_node_id: string;
  silence: boolean;
}
export interface ControlFlowBlock {
  kind: "if" | "switch";
  output_format: "mono" | "stereo";
  operator: "==" | "!=" | "<" | "<=" | ">" | ">=";
  cases: ControlFlowCase[];
}

export type SequencerScaleType = "major" | "neutral" | "minor";
export type SequencerMode = "ionian" | "dorian" | "phrygian" | "lydian" | "mixolydian" | "aeolian" | "locrian";
export type SequencerScaleRoot =
  | "C"
  | "C#"
  | "Db"
  | "D"
  | "D#"
  | "Eb"
  | "E"
  | "F"
  | "F#"
  | "Gb"
  | "G"
  | "G#"
  | "Ab"
  | "A"
  | "A#"
  | "Bb"
  | "B"
  | "Cb";

export type SequencerChord =
  | "none"
  | "5"
  | "maj"
  | "min"
  | "dim"
  | "aug"
  | "sus2"
  | "sus4"
  | "maj7"
  | "min7"
  | "dom7"
  | "m7b5"
  | "dim7"
  | "minmaj7";

export type StrumDirection = "off" | "up" | "down";

export interface SequencerStepState {
  strumDirection?: StrumDirection;
  strumSpreadPercent?: number;
  timingOffsetPercent?: number;
  note: number | null;
  chord: SequencerChord;
  hold: boolean;
  velocity: number;
}

export type SequencerMeterNumerator = 2 | 3 | 4 | 5 | 6 | 7;
export type SequencerMeterDenominator = 4 | 8;
export type SequencerStepsPerBeat = 1 | 2 | 3 | 4 | 6 | 8;
export type SequencerBeatRateNumerator = 1 | 2 | 3 | 4 | 5 | 7;
export type SequencerBeatRateDenominator = 1 | 2 | 3 | 4 | 5;
export type SequencerPadLengthBeats = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16;
export type ControllerSequencerPadLengthBeats = SequencerPadLengthBeats | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32;
export type PadLoopPauseBeatCount = 1 | 2 | 4 | 8 | 16 | 32;
export type DrummerSequencerStepCount = number;
export type PadLoopPauseStepCount = PadLoopPauseBeatCount;

export interface SequencerTimingConfig {
  tempoBPM: number;
  meterNumerator: SequencerMeterNumerator;
  meterDenominator: SequencerMeterDenominator;
  stepsPerBeat: SequencerStepsPerBeat;
  beatRateNumerator: SequencerBeatRateNumerator;
  beatRateDenominator: SequencerBeatRateDenominator;
}

export interface DrummerSequencerCellState {
  ratchets?: number;
  ratchetEndVelocity?: number | null;
  timingOffsetPercent?: number;
  active: boolean;
  velocity: number;
}

export interface DrummerSequencerRowState {
  id: string;
  key: number;
}

export interface DrummerSequencerPadRowState {
  rowId: string;
  steps: DrummerSequencerCellState[];
}

export interface DrummerSequencerPadState {
  lengthBeats: SequencerPadLengthBeats;
  stepCount: number;
  rows: DrummerSequencerPadRowState[];
}

export interface SequencerPadState {
  lengthBeats: SequencerPadLengthBeats;
  stepCount: number;
  steps: SequencerStepState[];
  scaleRoot: SequencerScaleRoot;
  scaleType: SequencerScaleType;
  mode: SequencerMode;
}

export type PadLoopPatternItem =
  | {
      type: "pad";
      padIndex: number;
    }
  | {
      type: "pause";
      lengthBeats: PadLoopPauseBeatCount;
    }
  | {
      type: "group";
      groupId: string;
    }
  | {
      type: "super";
      superGroupId: string;
    };

export interface PadLoopGroupPatternState {
  id: string;
  sequence: PadLoopPatternItem[];
}

export interface PadLoopSuperGroupPatternState {
  id: string;
  sequence: PadLoopPatternItem[];
}

export interface PadLoopPatternState {
  /** Optional display metadata; never compiled or sent to the audio engine. */
  definitionColors?: Record<string, string>;
  rootSequence: PadLoopPatternItem[];
  groups: PadLoopGroupPatternState[];
  superGroups: PadLoopSuperGroupPatternState[];
}

export interface SequencerTrackState {
  id: string;
  name: string;
  midiChannel: number;
  timing: SequencerTimingConfig;
  lengthBeats: SequencerPadLengthBeats;
  stepCount: number;
  syncToTrackId: string | null;
  scaleRoot: SequencerScaleRoot;
  scaleType: SequencerScaleType;
  mode: SequencerMode;
  activePad: number;
  queuedPad: number | null;
  padLoopPosition: number | null;
  padLoopEnabled: boolean;
  padLoopRepeat: boolean;
  padLoopSequence: number[];
  padLoopPattern: PadLoopPatternState;
  pads: SequencerPadState[];
  steps: SequencerStepState[];
  runtimeLocalStep: number | null;
  runtimePadStartSubunit: number | null;
  enabled: boolean;
  queuedEnabled: boolean | null;
}

export interface ScoreNoteState {
  id: string;
  pitch: number;
  startTicks: number;
  durationTicks: number;
  velocity: number;
}

export interface ScorePadState extends Omit<SequencerPadState, "lengthBeats"> {
  vocals?: import("../lib/singer").Vocals;
  lengthBeats: number;
  notes: ScoreNoteState[];
}

export interface ScoreTrackState extends Omit<SequencerTrackState, "lengthBeats" | "pads"> {
  lengthBeats: number;
  pads: ScorePadState[];
  launchQuantization: "bar" | "score";
}

export interface DrummerSequencerTrackState {
  id: string;
  name: string;
  midiChannel: number;
  timing: SequencerTimingConfig;
  lengthBeats: SequencerPadLengthBeats;
  stepCount: number;
  activePad: number;
  queuedPad: number | null;
  padLoopPosition: number | null;
  padLoopEnabled: boolean;
  padLoopRepeat: boolean;
  padLoopSequence: number[];
  padLoopPattern: PadLoopPatternState;
  rows: DrummerSequencerRowState[];
  pads: DrummerSequencerPadState[];
  runtimeLocalStep: number | null;
  runtimePadStartSubunit: number | null;
  enabled: boolean;
  queuedEnabled: boolean | null;
}

export interface PianoRollState {
  id: string;
  name: string;
  midiChannel: number;
  velocity: number;
  scaleRoot: SequencerScaleRoot;
  scaleType: SequencerScaleType;
  mode: SequencerMode;
  autoChordEnabled: boolean;
  autoChordSize: 3 | 4 | 5;
  enabled: boolean;
}

export interface MidiControllerState {
  id: string;
  name: string;
  controllerNumber: number;
  targetChannels: number[];
  value: number;
  enabled: boolean;
}

export type ArpeggiatorPattern =
  | "up"
  | "down"
  | "up_down"
  | "down_up"
  | "as_played"
  | "random"
  | "chord"
  | "inside_out"
  | "outside_in";
export type ArpeggiatorRate = "1/1" | "1/2" | "1/4" | "1/8" | "1/16" | "1/32" | "1/8T" | "1/16T" | "1/8D" | "1/16D";
export type ArpeggiatorVelocityMode = "input" | "fixed" | "accent" | "random";
export type ArpeggiatorRestartMode = "free" | "first_note" | "beat" | "bar";

export interface ArpeggiatorStep {
  kind: "next" | "position" | "rest" | "tie" | "chord";
  notePosition: number;
  velocity: number;
  gateRatio: number | null;
  probability: number;
  ratchets: number;
}

export interface ArpeggiatorPadState {
  rate: ArpeggiatorRate;
  gateRatio: number;
  swing: number;
  octaves: number;
  pattern: ArpeggiatorPattern;
  velocityMode: ArpeggiatorVelocityMode;
  fixedVelocity: number;
  accentCycle: number[];
  probability: number;
  repeats: number;
  humanizeMs: number;
  humanizeVelocity: number;
  transpose: number;
  scaleQuantize: boolean;
  scaleRoot: SequencerScaleRoot;
  scaleType: SequencerScaleType;
  mode: SequencerMode;
  lengthBeats: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 16;
  octaveTraversal: "range" | "octave";
  scaleMode: "off" | "source" | "custom";
  rotation: number;
  advanceRests: boolean;
  randomSeed: number;
  randomMode: "repeat" | "evolve";
  steps: ArpeggiatorStep[];
}

export interface ArpeggiatorState extends ArpeggiatorPadState {
  id: string;
  name: string;
  enabled: boolean;
  inputChannel: number;
  targetChannel: number;
  presetId: string | null;
  playbackMode: "arranger" | "live";
  processingMode: "active" | "bypass" | "mute";
  holdMode: "off" | "replace" | "toggle";
  latch: boolean;
  restartMode: ArpeggiatorRestartMode;
  launchQuantize: "cycle" | "bar";
  activePad: number;
  pads: ArpeggiatorPadState[];
  padPresetIds: Array<string | null>;
  padLoopEnabled: boolean;
  padLoopRepeat: boolean;
  padLoopPattern: PadLoopPatternState;
  heldNotes: number[];
  activeNote: number | null;
  stepIndex: number;
  lastVelocity: number | null;
  runtimeStatus?: SessionArpeggiatorStatus;
}

export interface ArpeggiatorPresetState {
  id: string;
  name: string;
  settings: ArpeggiatorPadState;
  builtin?: boolean;
}

export interface ControllerSequencerKeypoint {
  id: string;
  position: number; // normalized 0..1
  value: number; // MIDI CC 0..127
}

export type ControllerSequencerMode = "curve" | "step" | "gate";

export interface AutomationTarget {
  instrumentId: string;
  controllerNodeIds: string[];
}

export type GateCell = number | "hold" | null;

export interface ControllerSequencerPadState {
  gateSteps?: GateCell[];
  curveDurationTicks?: number;
  steps: (number | null)[];
  lengthBeats: ControllerSequencerPadLengthBeats;
  stepCount: number;
  keypoints: ControllerSequencerKeypoint[];
}

export interface ControllerSequencerState {
  automationTarget?: AutomationTarget;
  automationSuspended?: boolean;
  curveDurationTicks?: number;
  controllerMode: ControllerSequencerMode;
  gatePercent?: number;
  noStartupReset?: boolean;
  resetValue: number;
  id: string;
  name: string;
  controllerNumber: number;
  targetChannels: number[];
  timing: SequencerTimingConfig;
  lengthBeats: ControllerSequencerPadLengthBeats;
  stepCount: number;
  activePad: number;
  queuedPad: number | null;
  padLoopPosition: number | null;
  padLoopEnabled: boolean;
  padLoopRepeat: boolean;
  padLoopSequence: number[];
  padLoopPattern: PadLoopPatternState;
  pads: ControllerSequencerPadState[];
  runtimePadStartSubunit: number | null;
  enabled: boolean;
  keypoints: ControllerSequencerKeypoint[];
}

export interface ArrangerLoopSelection {
  startStep: number;
  endStep: number;
}

export interface SequencerState {
  singerTakes?: import("../lib/singer").SingerTakes;
  clipArrangement?: import("../lib/clipArranger/model").ClipArrangement;
  clipHistory?: import("../lib/clipArranger/model").ClipHistory;
  isPlaying: boolean;
  timing: SequencerTimingConfig;
  stepCount: number;
  playhead: number;
  cycle: number;
  arrangerLoopSelection: ArrangerLoopSelection | null;
  arrangerSongLoopEnabled: boolean;
  tracks: SequencerTrackState[];
  scoreTracks: ScoreTrackState[];
  drummerTracks: DrummerSequencerTrackState[];
  controllerSequencers: ControllerSequencerState[];
  arpeggiators: ArpeggiatorState[];
  arpeggiatorPresets: ArpeggiatorPresetState[];
  pianoRolls: PianoRollState[];
  midiControllers: MidiControllerState[];
}

export interface SequencerTrackPlaybackState {
  activePad?: number;
  queuedPad?: number | null;
  queuedEnabled?: boolean | null;
  enabled?: boolean;
  padLoopPosition?: number | null;
  runtimePadStartSubunit?: number | null;
}

export interface SequencerRuntimeState {
  isPlaying: boolean;
  independentSources?: boolean;
  arrangementRunning?: boolean;
  arrangementPlaybackSubunit?: number;
  arrangerActive?: boolean;
  arrangerTransportSubunit?: number;
  stepCount: number;
  playhead: number;
  cycle: number;
  transportSubunit: number;
  trackStateById: Record<string, SequencerTrackPlaybackState>;
  drummerStateById: Record<string, SequencerTrackPlaybackState>;
  controllerStateById: Record<string, SequencerTrackPlaybackState>;
  trackLocalStepById: Record<string, number | null>;
  drummerTrackLocalStepById: Record<string, number | null>;
  controllerRuntimePadStartSubunitById: Record<string, number | null>;
  arpeggiatorStatusById: Record<
    string,
    {
      status?: SessionArpeggiatorStatus;
      heldNotes: number[];
      activeNote: number | null;
      stepIndex: number;
      lastVelocity: number | null;
    }
  >;
}

export interface EffectRouteSelection {
  sourceId: string;
  channel: string;
}

export interface SessionEffectRoute {
  source_id: string;
  channel: string;
}

export interface SampleFile {
  stored_name: string;
  sha256: string;
  size_bytes: number;
}

export interface SampleAsset {
  source: SampleFile & { original_name: string; format: "wav" | "mp3" | "m4a" };
  playback: SampleFile & { sampleRate: 48000; channels: 1 | 2; frameCount: number; format: "wav-f32le" };
  decoderRevision: string;
}

export type SampleAssets = Record<string, SampleAsset>;
export type SampleMap = { version: 1; entries: Array<{ note: number; assetId: string }> };

export interface SessionInstrumentAssignment {
  dx7_banks?: Dx7Banks;
  singer?: import("../lib/singer").SingerConfig;
  sample_map?: { version: 1; entries: Array<{ note: number; asset_id?: string; assetId?: string }> };
  performance_controller_values?: Record<string, number>;
  controller_midi_channel?: ControllerMidiChannel;
  performance_controller_midi_ccs?: Record<string, number>;
  id?: string;
  patch_id: string;
  midi_channel: number;
  effect_source_ids?: string[];
  effect_routes?: SessionEffectRoute[];
}

export type PerformanceControllerType = "float" | "integer" | "bool";

export type Dx7Banks = Record<string, {name: string; data: string}>;

export interface PerformanceControllerDefinition {
  dx7_role?: "bank" | "program";
  node_id: string;
  update_mode?: "live" | "init" | "mixed" | "unused";
  controller_group?: string;
  controller_type?: PerformanceControllerType;
  min: number;
  max: number;
  default: number;
  scale: "linear" | "logarithmic";
  label: string;
  error?: string | null;
}

export interface SequencerInstrumentBinding {
  dx7Banks?: Dx7Banks;
  singer?: import("../lib/singer").SingerConfig;
  sampleMap?: SampleMap;
  sampleAssets?: SampleAssets;
  performanceControllerValues?: Record<string, number>;
  controllerMidiChannel?: ControllerMidiChannel;
  performanceControllerMidiCCs?: Record<string, number>;
  performanceControllerNotice?: boolean;
  id: string;
  patchId: string;
  midiChannel: number;
  level: number;
  effectSourceIds: string[];
  effectRoutes: EffectRouteSelection[];
}

export interface SequencerConfigSnapshot {
  singerTakes?: import("../lib/singer").SingerTakes;
  versionBase?: { performanceId: string; id: string };
  markovPresets?: import("../lib/markovPresets").Banks;
  engineConfig?: EngineConfig;
  sampleAssets?: SampleAssets;
  routingLayout?: RoutingLayout;
  arrangerHistory?: import("../store/arrangerHistory").ArrangerHistory;
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 38 | 39 | 40 | 41 | 42 | 43 | 44;
  audioGraph?: AudioGraph;
  mixer?: MixerState;
  instruments: Array<{
    dx7Banks?: Dx7Banks;
    singer?: import("../lib/singer").SingerConfig;
    sampleMap?: SampleMap;
    performanceControllerValues?: Record<string, number>;
  controllerMidiChannel?: ControllerMidiChannel;
  performanceControllerMidiCCs?: Record<string, number>;
    id?: string;
    patchId: string;
    patchName?: string;
    midiChannel: number;
    level?: number;
    effectSourceIds?: string[];
    effectRoutes?: EffectRouteSelection[];
  }>;
  patchDefinitions?: Array<{
    sourcePatchId: string;
    name: string;
    description: string;
    isTemplate?: boolean;
    is_template?: boolean;
    alwaysOn?: boolean;
    always_on?: boolean;
    instrumentType?: InstrumentType;
    instrument_type?: InstrumentType;
    schema_version: number;
    graph: PatchGraph;
  }>;
  sequencer: {
    clipArrangement?: import("../lib/clipArranger/model").ClipArrangement;
    clipHistory?: import("../lib/clipArranger/model").ClipHistory;
    timing?: SequencerTimingConfig;
    tempoBPM?: number;
    meterNumerator?: SequencerMeterNumerator;
    meterDenominator?: SequencerMeterDenominator;
    stepsPerBeat?: SequencerStepsPerBeat;
    stepCount?: number;
    arrangerLoopSelection?: ArrangerLoopSelection | null;
    arrangerSongLoopEnabled?: boolean;
    scoreTracks?: ScoreTrackState[];
    tracks: Array<{
      id: string;
      name: string;
      midiChannel: number;
      timing?: SequencerTimingConfig;
      lengthBeats?: SequencerPadLengthBeats;
      stepCount?: number;
      syncToTrackId: string | null;
      scaleRoot: SequencerScaleRoot;
      scaleType: SequencerScaleType;
      mode: SequencerMode;
      activePad: number;
      queuedPad: number | null;
      padLoopEnabled: boolean;
      padLoopRepeat: boolean;
      padLoopSequence: number[];
      padLoopPattern?: PadLoopPatternState;
      pads: SequencerPadState[];
      enabled: boolean;
      queuedEnabled: boolean | null;
    }>;
    drummerTracks: Array<{
      id: string;
      name: string;
      midiChannel: number;
      timing?: SequencerTimingConfig;
      lengthBeats?: SequencerPadLengthBeats;
      stepCount?: number;
      activePad: number;
      queuedPad: number | null;
      padLoopEnabled: boolean;
      padLoopRepeat: boolean;
      padLoopSequence: number[];
      padLoopPattern?: PadLoopPatternState;
      rows: DrummerSequencerRowState[];
      pads: DrummerSequencerPadState[];
      enabled: boolean;
      queuedEnabled: boolean | null;
    }>;
    pianoRolls: Array<{
      autoChordEnabled?: boolean;
      autoChordSize?: 3 | 4 | 5;
      id: string;
      name: string;
      midiChannel: number;
      velocity: number;
      scaleRoot: SequencerScaleRoot;
      scaleType: SequencerScaleType;
      mode: SequencerMode;
      enabled: boolean;
    }>;
    midiControllers: Array<{
      id: string;
      name: string;
      controllerNumber: number;
      targetChannels?: number[];
      value: number;
      enabled: boolean;
    }>;
    controllerSequencers: Array<{
      automationTarget?: AutomationTarget;
      controllerMode?: ControllerSequencerMode;
      gatePercent?: number;
      noStartupReset?: boolean;
      resetValue?: number;
      id: string;
      name: string;
      controllerNumber: number;
      targetChannels?: number[];
      timing?: SequencerTimingConfig;
      lengthBeats?: ControllerSequencerPadLengthBeats;
      stepCount?: number;
      activePad: number;
      queuedPad: number | null;
      padLoopEnabled: boolean;
      padLoopRepeat: boolean;
      padLoopSequence: number[];
      padLoopPattern?: PadLoopPatternState;
      enabled: boolean;
      pads: ControllerSequencerPadState[];
      keypoints: Array<{
        id: string;
        position: number;
        value: number;
      }>;
    }>;
    arpeggiators?: Array<Omit<ArpeggiatorState, "heldNotes" | "activeNote" | "stepIndex" | "lastVelocity" | "runtimeStatus">>;

    arpeggiatorPresets?: ArpeggiatorPresetState[];
  };
}

export interface EditablePatchSnapshot {
  id?: string;
  name: string;
  description: string;
  is_template: boolean;
  always_on: boolean;
  instrument_type: InstrumentType;
  schema_version: number;
  graph: PatchGraph;
  created_at?: string;
  updated_at?: string;
}

export interface InstrumentTabSnapshot {
  id: string;
  patch: EditablePatchSnapshot;
}

export type BrowserPlaybackMode = "auto" | "live" | "listening";
export type BrowserPlaybackState = "live" | "listening" | "switching_to_live";
export type ManualMidiActivity = { source?: string; activity?: boolean };

export interface BrowserClockLatencySettings {
  playbackMode: BrowserPlaybackMode;
  inactivityTimeoutSeconds: number;
  steadyLowWaterMs: number;
  steadyHighWaterMs: number;
  startupLowWaterMs: number;
  startupHighWaterMs: number;
  underrunRecoveryBoostMs: number;
  maxUnderrunBoostMs: number;
  maxBlocksPerRequest: number;
  steadyMaxParallelRequests: number;
  startupMaxParallelRequests: number;
  recoveryMaxParallelRequests: number;
  immediateRenderBlocks: number;
  immediateRenderCooldownMs: number;
}

export interface PersistedAppState {
  singerTakes?: import("../lib/singer").SingerTakes;
  currentVersionId?: string | null;
  markovPresets?: import("../lib/markovPresets").Banks;
  engineConfig?: EngineConfig;
  sampleAssets?: SampleAssets;
  routingLayout?: RoutingLayout;
  arrangerHistory?: import("../store/arrangerHistory").ArrangerHistory;
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26;
  audioGraph?: AudioGraph;
  mixer?: MixerState;
  activePage: AppPage;
  guiLanguage: GuiLanguage;
  instrumentTabs: InstrumentTabSnapshot[];
  activeInstrumentTabId: string;
  sequencer: SequencerState;
  sequencerInstruments: Array<Pick<SequencerInstrumentBinding, "id" | "patchId" | "midiChannel"> & Partial<SequencerInstrumentBinding>>;
  currentPerformanceId: string | null;
  currentPerformanceUpdatedAt?: string | null;
  performanceName: string;
  performanceDescription: string;
  activeMidiInput: string | null;
  browserClockLatencySettings: BrowserClockLatencySettings;
  parallelRenderBatchFrames?: number;
}

export interface AppStateResponse {
  state: PersistedAppState;
  updated_at: string;
}

export type SessionAudioOutputMode = "browser_clock";

export interface RuntimeConfigResponse {
  audio_output_mode: SessionAudioOutputMode;
  browser_clock_enabled: boolean;
}

export type GenAudioAssetRef = {
  asset_id: string;
  original_name: string;
  stored_name: string;
  content_type: string;
  size_bytes: number;
};

export interface Performance {
  folder?: string;
  id: string;
  name: string;
  description: string;
  config: SequencerConfigSnapshot;
  created_at: string;
  updated_at: string;
}

export interface PerformanceVersion {
  id: string;
  performance_id: string;
  parent_id: string | null;
  label: string;
  created_at: string;
}

export interface PerformanceListItem {
  folder?: string;
  id: string;
  name: string;
  description: string;
  updated_at: string;
}

export interface SessionSequencerStepConfig {
  ratchets?: number;
  ratchet_end_velocity?: number | null;
  strum_direction?: StrumDirection;
  strum_spread_percent?: number;
  timing_offset_percent?: number;
  note: number | Array<number> | null;
  hold: boolean;
  velocity?: number;
}

export interface SessionSequencerTimingConfig {
  tempo_bpm: number;
  meter_numerator: SequencerMeterNumerator;
  meter_denominator: SequencerMeterDenominator;
  steps_per_beat: SequencerStepsPerBeat;
  beat_unit?: "quarter" | "meter";
  beat_rate_numerator: SequencerBeatRateNumerator;
  beat_rate_denominator: SequencerBeatRateDenominator;
}

export interface SessionSequencerPadConfig {
  pattern_id?: string;
  pad_index: number;
  length_beats?: SequencerPadLengthBeats | ControllerSequencerPadLengthBeats;
  scale_root?: SequencerScaleRoot | null;
  scale_type?: SequencerScaleType | null;
  mode?: SequencerMode | null;
  steps: Array<number | Array<number> | null | SessionSequencerStepConfig>;
}

export interface SessionControllerSequencerKeypointConfig {
  position: number;
  value: number;
}

export interface SessionControllerSequencerPadConfig {
  gate_steps?: GateCell[];
  curve_duration_ticks?: number;
  steps?: (number | null)[];
  pad_index: number;
  length_beats?: ControllerSequencerPadLengthBeats;
  keypoints: SessionControllerSequencerKeypointConfig[];
}

export interface SessionSequencerTrackConfig {
  instrument_id?: string;
  live_preview_pad?: number;
  audition_schedule?: import("../lib/clipArranger/runtime").RuntimeClipSchedule;
  clip_schedule?: import("../lib/clipArranger/runtime").RuntimeClipSchedule;
  track_id: string;
  midi_channel: number;
  timing: SessionSequencerTimingConfig;
  scale_root?: SequencerScaleRoot | null;
  scale_type?: SequencerScaleType | null;
  mode?: SequencerMode | null;
  length_beats?: SequencerPadLengthBeats;
  velocity?: number;
  gate_ratio?: number;
  sync_to_track_id?: string | null;
  active_pad: number;
  queued_pad?: number | null;
  pad_loop_enabled?: boolean;
  pad_loop_repeat?: boolean;
  pad_loop_sequence?: number[];
  enabled?: boolean;
  queued_enabled?: boolean | null;
  pads: SessionSequencerPadConfig[];
}

export interface SessionScoreTrackConfig extends Omit<SessionSequencerTrackConfig, "pads" | "length_beats"> {
  track_name?: string;
  length_beats: number;
  launch_quantization: "bar" | "score";
  pads: Array<{ pad_index: number; length_beats: number; scale_root: SequencerScaleRoot; scale_type: SequencerScaleType; mode: SequencerMode;
    pattern_id?: string;
    pattern_name?: string;
    vocals?: import("../lib/singer").Vocals;
    notes: Array<{ id: string; pitch: number; velocity: number; start_ticks: number; duration_ticks: number }> }>;
}

export interface SessionControllerSequencerTrackConfig {
  automation_target?: { instrument_id: string; controller_node_ids: string[] };
  live_preview_pad?: number;
  audition_schedule?: import("../lib/clipArranger/runtime").RuntimeClipSchedule;
  clip_schedule?: import("../lib/clipArranger/runtime").RuntimeClipSchedule;
  controller_mode?: ControllerSequencerMode;
  gate_percent?: number;
  no_startup_reset?: boolean;
  reset_value?: number;
  track_id: string;
  controller_number: number;
  timing: SessionSequencerTimingConfig;
  length_beats?: ControllerSequencerPadLengthBeats;
  active_pad: number;
  queued_pad?: number | null;
  pad_loop_enabled?: boolean;
  pad_loop_repeat?: boolean;
  pad_loop_sequence?: number[];
  enabled?: boolean;
  pads: SessionControllerSequencerPadConfig[];
  target_channels?: number[];
}

export interface SessionSequencerConfigRequest {
  singer_takes?: import("../lib/singer").SingerTakes;
  expected_generation?: number;
  lane_output?: SessionLaneOutputRequest;
  timing: SessionSequencerTimingConfig;
  step_count: number;
  playback_start_step?: number;
  playback_end_step?: number;
  playback_loop_subunits?: [number, number];
  playback_loop?: boolean;
  tracks: SessionSequencerTrackConfig[];
  score_tracks?: SessionScoreTrackConfig[];
  controller_tracks: SessionControllerSequencerTrackConfig[];
  arpeggiators?: SessionArpeggiatorConfig[];
}

export interface SessionArpeggiatorConfigRequest {
  tempo_bpm: number;
  arpeggiators: SessionArpeggiatorConfig[];
}

export interface SessionArpeggiatorPadConfig {
  rate: ArpeggiatorRate;
  gate_ratio: number;
  swing: number;
  octaves: number;
  pattern: ArpeggiatorPattern;
  velocity_mode: ArpeggiatorVelocityMode;
  fixed_velocity: number;
  accent_cycle: number[];
  probability: number;
  repeats: number;
  humanize_ms: number;
  humanize_velocity: number;
  transpose: number;
  scale_quantize: boolean;
  scale_root: SequencerScaleRoot;
  scale_type: SequencerScaleType;
  mode: SequencerMode;
  length_beats: number;
  octave_traversal: "range" | "octave";
  scale_mode: "off" | "source" | "custom";
  rotation: number;
  advance_rests: boolean;
  random_seed: number;
  random_mode: "repeat" | "evolve";
  steps: Array<{ kind: ArpeggiatorStep["kind"]; note_position: number; velocity: number;
    gate_ratio: number | null; probability: number; ratchets: number }>;
}

export interface SessionArpeggiatorConfig extends SessionArpeggiatorPadConfig {
  live_preview_pad?: number;
  audition_schedule?: import("../lib/clipArranger/runtime").RuntimeClipSchedule;
  clip_schedule?: import("../lib/clipArranger/runtime").RuntimeClipSchedule;
  arpeggiator_id: string;
  enabled: boolean;
  input_channel: number;
  target_channel: number;
  latch: boolean;
  restart_mode: ArpeggiatorRestartMode;
  playback_mode: "arranger" | "live";
  processing_mode: "active" | "bypass" | "mute";
  hold_mode: "off" | "replace" | "toggle";
  launch_quantize: "cycle" | "bar";
  active_pad: number;
  pad_loop_enabled: boolean;
  pad_loop_repeat: boolean;
  pad_loop_sequence: number[];
  pads: SessionArpeggiatorPadConfig[];
}

export type ArpeggiatorCommand = { command: "launch" | "cancel" | "arrangement" | "clear"; pad_index?: number };

export interface SessionSequencerStartRequest {
  arranger_active?: boolean;
  config?: SessionSequencerConfigRequest;
  position_step?: number;
}

export interface SessionDeviceTransportRequest {
  expected_generation?: number;
  live_launch?: boolean;
  action: "play" | "stop" | "pause";
  arranger?: boolean;
  track_ids?: string[];
  arpeggiator_id?: string;
  pad_index?: number;
  reset_position_subunit?: number;
  position_step?: number;
  config?: SessionSequencerConfigRequest;
}

export interface SessionSequencerSeekRequest {
  config: SessionSequencerConfigRequest;
  position_step: number;
}

export interface SessionSequencerQueuePadRequest {
  pad_index: number | null;
}

export interface ClipTransposePending { clip_id: string; logical_pass: number; loop_iteration?: number; leaf_index: number; at_subunit: number; }
export interface SessionSequencerTrackStatus {
  transpose_pending?: ClipTransposePending | null;
  track_id: string;
  midi_channel: number;
  timing: SessionSequencerTimingConfig;
  length_beats: number;
  step_count: number;
  local_step: number;
  active_pad: number;
  queued_pad: number | null;
  pad_loop_position: number | null;
  enabled: boolean;
  queued_enabled: boolean | null;
  runtime_pad_start_subunit: number | null;
  active_notes: number[];
}

export interface SessionControllerSequencerTrackStatus {
  curve_duration_ticks?: number | null;
  track_id: string;
  controller_number: number;
  timing: SessionSequencerTimingConfig;
  length_beats: number;
  step_count: number;
  active_pad: number;
  queued_pad: number | null;
  pad_loop_position: number | null;
  enabled: boolean;
  runtime_pad_start_subunit: number | null;
  last_value: number | null;
  target_channels: number[];
}

export interface SessionArpeggiatorStatus {
  transpose_pending?: ClipTransposePending | null;
  arpeggiator_id: string;
  enabled: boolean;
  input_channel: number;
  target_channel: number;
  held_notes: number[];
  active_note: number | null;
  step_index: number;
  last_velocity: number | null;
  active_notes?: number[];
  active_pad?: number;
  queued_pad?: number | null;
  pad_loop_position?: number | null;
  manual_override?: boolean;
  cycle?: number;
  state?: "stopped" | "waiting_notes" | "waiting_arranger" | "playing" | "bypassed" | "muted" | "pause";
  effective_scale?: string;
  preview_notes?: number[][];
  preview_degrees?: Array<Array<number | null>>;
}

export interface SessionSequencerStatus {
  singer_playback?: {
    state: string; misses: number; errors: number; takes: number; previous: boolean;
    member_completed?: number; member_total?: number;
    completed: number; total: number; selections: import("../lib/singer").SingerTakes["selections"];
  };
  configuration_generation?: number;
  source_transport_revision?: number;
  independent_sources?: boolean;
  arrangement_running?: boolean;
  arrangement_transport_subunit?: number | null;
  lane_output?: { revision: number; lanes: Record<string, { mute: boolean; solo: boolean; suppressed: boolean }> };
  auditions?: PerformanceAuditionStatus;
  workspace_revisions?: Record<string, number>;
  arranger_active?: boolean;
  session_id: string;
  running: boolean;
  timing: SessionSequencerTimingConfig;
  step_count: number;
  current_step: number;
  cycle: number;
  transport_subunit: number;
  tracks: SessionSequencerTrackStatus[];
  score_tracks?: Array<Omit<SessionSequencerTrackStatus, "length_beats"> & { length_beats: number }>;
  controller_tracks: SessionControllerSequencerTrackStatus[];
  arpeggiators: SessionArpeggiatorStatus[];
}

export type InstrumentType = "percussion" | "melody" | "bass" | "drones" | "effects_noise" | "continuous";

export interface Patch {
  midi_inputs?: { node_id: string; cc: number; label: string }[];
  performance_controllers?: PerformanceControllerDefinition[];
  id: string;
  name: string;
  description: string;
  is_template: boolean;
  always_on: boolean;
  instrument_type: InstrumentType;
  schema_version: number;
  graph: PatchGraph;
  created_at: string;
  updated_at: string;
}

export interface PatchListItem {
  has_singer?: boolean;
  has_sample_player?: boolean;
  midi_inputs?: { node_id: string; cc: number; label: string }[];
  performance_controllers?: PerformanceControllerDefinition[];
  audio_interface?: AudioInterface | null;
  has_direct_output?: boolean;
  id: string;
  name: string;
  description: string;
  is_template: boolean;
  always_on: boolean;
  instrument_type: InstrumentType;
  audio_inlet_names: string[];
  audio_outlet_names: string[];
  schema_version: number;
  updated_at: string;
}

export type SessionState = "idle" | "compiled" | "running" | "error";

export interface RendererDiagnostics {
  requested: "single" | "auto" | "parallel";
  selected: "single" | "parallel";
  worker_count: number;
  voice_helpers_reserved?: number;
  voice_banks?: Record<string, { activation_sample: number | null; release_sample?: number | null; overlap_batches: number }>;
  qualified: boolean;
  fallback_reason?: string | null;
  failed: boolean;
  committed_sample: number;
  published_sample: number;
  effective_cpus?: number | null;
  capacity_known?: boolean | null;
  capacity_error?: string | null;
  render_requests?: number;
  slow_requests?: number;
  max_render_audio_ratio?: number;
  coordination_frames?: number | null;
}

export interface SessionInfo {
  engine_config?: EngineConfig;
  renderer?: RendererDiagnostics | null;
  audio_graph?: AudioGraph;
  mixer?: MixerState;
  mixer_revision?: number;
  session_id: string;
  patch_id: string;
  instruments: SessionInstrumentAssignment[];
  state: SessionState;
  midi_input: string | null;
  created_at: string;
  started_at: string | null;
}

export interface SessionRendererRequest {
  renderer_mode: "single" | "auto";
  parallel_batch_frames?: number;
  browser_settings?: BrowserClockLatencySettings;
}

export interface EngineStats {
  session_id: string;
  state: SessionState;
  renderer: RendererDiagnostics | null;
  available: boolean;
  scope: "renderer_cpus" | "server_process" | "unavailable";
  cpus: Array<{ cpu: number; percent: number | null }>;
  process_percent: number | null;
  sample_seconds: number | null;
}

export interface SessionCreateResponse {
  session_id: string;
  patch_id: string;
  instruments: SessionInstrumentAssignment[];
  state: SessionState;
}

export interface CompileArtifact {
  manifest?: { instrumentReferences: Record<string, string>; [key: string]: unknown };
  orc: string;
  csd: string;
  diagnostics: string[];
}

export interface CompileResponse extends CompileArtifact {
  session_id: string;
  state: SessionState;
}

export interface SessionActionResponse {
  session_id: string;
  state: SessionState;
  detail: string;
}

export interface BrowserClockClaimControllerRequest {
  type: "claim_controller";
  audio_context_sample_rate: number;
  queue_low_water_frames: number;
  queue_high_water_frames: number;
  max_blocks_per_request: number;
}

export interface BrowserClockRequestRenderRequest {
  type: "request_render";
  block_count: number;
  request_id?: string | null;
  client_perf_ms?: number | null;
  priority?: "steady" | "interactive";
}

export interface BrowserClockClockSyncRequest {
  type: "clock_sync";
  request_id: string;
  client_send_perf_ms: number;
}

export interface BrowserClockReleaseControllerRequest {
  type: "release_controller";
}

export interface BrowserClockManualMidiRequest {
  type: "manual_midi";
  midi: SessionMidiEventRequest;
  event_perf_ms?: number | null;
}

export interface BrowserClockTimingReportRequest {
  type: "timing_report";
  client_perf_ms: number;
  audio_context_time_s: number;
  queued_frames: number;
  sample_rate: number;
  pending_render_frames?: number;
  underrun_count?: number;
  clock_sync_offset_ns?: number | null;
  clock_sync_rtt_ms?: number | null;
}

export interface BrowserClockSequencerStartControlRequest {
  type: "sequencer_start";
  request_id: string;
  config?: SessionSequencerConfigRequest | null;
  position_step?: number | null;
}

export interface BrowserClockSequencerCommandRequest {
  type: "sequencer_stop" | "sequencer_rewind" | "sequencer_forward";
  request_id: string;
}

export interface BrowserClockQueuePadControlRequest {
  type: "queue_pad";
  request_id: string;
  track_id: string;
  pad_index: number | null;
}

export interface BrowserClockStreamConfigMessage {
  live_input_held?: boolean;
  type: "stream_config";
  engine_sample_rate: number;
  ksmps: number;
  channels: number;
  target_sample_rate: number;
  engine_sample_cursor: number;
  queue_low_water_frames: number;
  queue_high_water_frames: number;
  max_blocks_per_request: number;
  server_monotonic_ns: number;
  timing_report_interval_ms: number;
  engine_ksmps_latency_frames: number;
  sequencer_status: SessionSequencerStatus;
}

export interface BrowserClockRenderTelemetry {
  request_id: string | null;
  priority: "steady" | "interactive";
  queued_frames_at_start: number;
  pending_render_frames_at_start: number;
  underrun_count_at_start: number;
  timing_report_age_ms: number | null;
  timing_sync_stale: boolean;
  clock_sync_rtt_ms: number | null;
  websocket_message_wait_ms: number | null;
  render_service_time_ms: number;
  server_received_monotonic_ns: number;
  server_render_started_monotonic_ns: number;
  server_render_completed_monotonic_ns: number;
  note_on_to_render_request_ms: number | null;
  note_on_to_render_complete_ms: number | null;
}

export interface BrowserClockTimelineSegment {
  target_frame_start: number;
  target_frame_end: number;
  transport_subunit_start: number;
  transport_subunit_end: number;
}

export interface BrowserClockTransportEvent {
  target_frame_offset: number;
  kind: "step" | "pad_switches" | "loop" | "stopped" | "arpeggiators";
  payload: Record<string, unknown>;
}

export interface BrowserClockRenderChunkMessage {
  mixer_meters?: Array<{ engineSample: number; levels: Record<string, import("../lib/mixerRuntime").MeterValue> }>;
  type: "render_chunk";
  chunk_id: string;
  engine_block_count: number;
  engine_sample_start: number;
  engine_sample_end: number;
  engine_sample_rate: number;
  target_sample_rate: number;
  target_frame_count: number;
  channels: number;
  timeline_segments: BrowserClockTimelineSegment[];
  transport_events: BrowserClockTransportEvent[];
  telemetry: BrowserClockRenderTelemetry;
}

export interface BrowserClockControllerRevokedMessage {
  type: "controller_revoked";
  reason: string;
}

export interface BrowserClockClockSyncMessage {
  type: "clock_sync";
  request_id: string;
  client_send_perf_ms: number;
  server_received_monotonic_ns: number;
  server_sent_monotonic_ns: number;
}

export interface BrowserClockSequencerStatusMessage {
  type: "sequencer_status";
  request_id: string;
  action: string;
  sequencer_status: SessionSequencerStatus;
}

export interface BrowserClockEngineErrorMessage {
  type: "engine_error";
  detail: string;
}

export type BrowserClockServerMessage =
  | { type: "live_input_activity"; activity: boolean; held: boolean; reset?: boolean }
  | { type: "sequencer_error"; request_id: string; detail: string }
  | ({ type: "mixer_ack"; request_id: string } & MixerResponse)
  | { type: "mixer_error"; request_id: string; detail: string }
  | BrowserClockStreamConfigMessage
  | BrowserClockRenderChunkMessage
  | BrowserClockControllerRevokedMessage
  | BrowserClockClockSyncMessage
  | BrowserClockSequencerStatusMessage
  | BrowserClockEngineErrorMessage;

export type SessionMidiEventRequest =
  | {
      type: "note_on";
      channel: number;
      note: number;
      velocity?: number;
      source_id?: string | null;
      source_scale_root?: SequencerScaleRoot | null;
      source_scale_type?: SequencerScaleType | null;
      source_mode?: SequencerMode | null;
    }
  | {
      type: "note_off";
      channel: number;
      note: number;
      source_id?: string | null;
      source_scale_root?: SequencerScaleRoot | null;
      source_scale_type?: SequencerScaleType | null;
      source_mode?: SequencerMode | null;
    }
  | {
      type: "all_notes_off";
      channel: number;
    }
  | {
      type: "control_change";
      channel: number;
      controller: number;
      value: number;
    };

export interface MidiInputRef {
  id: string;
  name: string;
  backend: string;
  selector: string;
}

export interface SessionEvent {
  sequence?: number;
  session_id: string;
  ts: string;
  type: string;
  payload: JsonObject;
}

export interface SessionAuditionRequest {
  expected_generation?: number;
  clip_context?: boolean;
  action: "start" | "cancel" | "stop" | "return" | "preview_start" | "preview_end" | "workspace_start" | "workspace_end";
  gesture_id?: string;
  revision?: number;
  track_ids?: string[];
  arpeggiator_id?: string;
  sequence?: number[];
}
export type PerformanceAuditionStatus = Record<string, { active: boolean; queued: SessionAuditionRequest["action"] | null; preview_gesture?: string; preview_revision?: number; preview_active?: boolean; preview_source_running?: boolean; manual_active_pad?: number; manual_queued_pad?: number | null; workspace_gesture?: string; workspace_revision?: number; workspace_active?: boolean; workspace_queued?: boolean; workspace_sequence?: number[]; workspace_pending_sequence?: number[]; workspace_position?: number | null }>;

export interface SessionLaneOutputRequest { expected_generation?: number; revision: number; lanes: Record<string, { mute: boolean; solo: boolean }> }

export interface PerformanceControllerSnapshot {
  controller_midi_channel?: ControllerMidiChannel;
  resolved_controller_channel?: number;
  channel_revision?: number;
  initial_values?: Record<string, number>;
  live_nodes?: string[];
  initial_revisions?: Record<string, number>;
  configuration_generation?: number;
  values: Record<string, number>;
  midi_ccs: Record<string, number>;
  revisions: Record<string, number>;
  midi_revisions?: Record<string, number>;
}
export interface PerformanceControllerDelta {
  controller_midi_channel?: ControllerMidiChannel;
  channel_revision?: number;
  initial_revisions?: Record<string, number>;
  sequencer_config?: SessionSequencerConfigRequest;
  values?: Record<string, number | null>;
  midi_ccs?: Record<string, number | null>;
  revisions: Record<string, number>;
  midi_revisions?: Record<string, number>;
}
