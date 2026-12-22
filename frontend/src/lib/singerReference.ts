import { normalizeMidiVelocity } from "../appOrchestration";
import type {
  ScorePadState,
  SequencerPadState,
  SequencerState,
  SequencerInstrumentBinding,
  SessionSequencerConfigRequest,
  SessionSequencerPadConfig,
} from "../types";
import type { SingerReference } from "./singer";
import { livePadHasContent, livePatternHasContent } from "./livePads";
import { buildSequencerStepChordMidiNotes } from "./sequencer";
import { instrumentPlaybackState, scoreBinding } from "./clipArranger/instrumentLanes";

// Share the chord expansion and timing fields with the sequencer wire format.
export function stepPadConfig(pad: SequencerPadState, padIndex: number): SessionSequencerPadConfig {
  return {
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
  };
}

// Give only referenced clip patterns a stable identity on the runtime wire.
// A missing definition must never fall through to a different slot after reordering.
export function identifyGuidePatterns(
  state: SequencerState,
  bindings: SequencerInstrumentBinding[],
  config: SessionSequencerConfigRequest,
) {
  for (const b of bindings) {
    const r = b.singer?.harmony?.reference;
    if (!r?.patternId) continue;
    const lane = state.clipArrangement?.lanes.find((l) => l.id === r.trackId && l.source === r.kind);
    const index = lane?.definitions
      .filter((d) => d.kind === "pattern")
      .findIndex((d) => d.id === r.patternId);
    if (index == null || index < 0) continue;
    const tracks = r.kind === "score" ? config.score_tracks : config.tracks;
    const pad = tracks?.find((t) => t.track_id === r.trackId)?.pads[index];
    if (pad) pad.pattern_id = r.patternId;
  }
}

type Choice = {
  name: string;
  kind: SingerReference["kind"];
  id: string;
  patterns: {
    name: string;
    hasNotes: boolean;
    slot: { patternId: string } | { padIndex: number };
    pad: ScorePadState | SequencerPadState;
  }[];
};

export function guideChoices(state: SequencerState, bindings: SequencerInstrumentBinding[], owner: string) {
  const view = instrumentPlaybackState(state, bindings);
  const result: Choice[] = [];
  for (const kind of ["score", "sequencer"] as const) {
    for (const track of kind === "score" ? view.scoreTracks : view.tracks) {
      if (kind === "score" && scoreBinding(track.id, view, bindings)?.id === owner) continue;
      const lane = view.clipArrangement?.lanes.find((l) => l.id === track.id);
      const patterns = lane
        ? lane.definitions
            .filter((d) => d.kind === "pattern")
            .map((d, i) => ({
              name: d.name || "#" + (i + 1),
              hasNotes: livePatternHasContent(d, track),
              slot: { patternId: d.id },
              pad: d.payload as ScorePadState | SequencerPadState,
            }))
        : track.pads.map((pad, padIndex) => ({
            name: "#" + (padIndex + 1),
            hasNotes: livePadHasContent(track, padIndex),
            slot: { padIndex },
            pad,
          }));
      if (patterns.length) result.push({ name: track.name || track.id, kind, id: track.id, patterns });
    }
  }
  return result;
}

export function selectedGuide(choices: Choice[], ref?: SingerReference) {
  const track = choices.find((c) => c.id === ref?.trackId && c.kind === ref.kind);
  const pattern = track?.patterns.find((p) =>
    "patternId" in p.slot ? p.slot.patternId === ref?.patternId : p.slot.padIndex === ref?.padIndex,
  );
  return { track, pattern };
}

// Send a single note-only guide to the standalone Prepare endpoint.
// No instrument assignment, playback state, lyrics or generated voices travel with it.
export function guidePayload(
  state: SequencerState,
  bindings: SequencerInstrumentBinding[],
  owner: string,
  ref: SingerReference,
) {
  const { pattern } = selectedGuide(guideChoices(state, bindings, owner), ref);
  const track = (ref.kind === "score" ? state.scoreTracks : state.tracks).find((t) => t.id === ref.trackId);
  if (!pattern || !track) return null;
  const t = track.timing;
  const pad = pattern.pad;
  const base = {
    track_id: track.id,
    active_pad: ref.padIndex ?? 0,
    enabled: false,
    length_beats: pad.lengthBeats,
    timing: {
      tempo_bpm: t.tempoBPM,
      meter_numerator: t.meterNumerator,
      meter_denominator: t.meterDenominator,
      steps_per_beat: t.stepsPerBeat,
      beat_rate_numerator: t.beatRateNumerator,
      beat_rate_denominator: t.beatRateDenominator,
      beat_unit: "meter",
    },
  };
  const slot = { pad_index: base.active_pad, pattern_id: ref.patternId };
  if ("notes" in pad) {
    return {
      reference_score: {
        ...base,
        pads: [
          {
            ...slot,
            length_beats: pad.lengthBeats,
            notes: pad.notes.map((n) => ({
              id: n.id,
              pitch: n.pitch,
              velocity: n.velocity,
              start_ticks: n.startTicks,
              duration_ticks: n.durationTicks,
            })),
          },
        ],
      },
    };
  }
  return { reference_track: { ...base, pads: [{ ...stepPadConfig(pad, base.active_pad), ...slot }] } };
}
