import type {
  DrummerSequencerPadState,
  ScorePadState,
  SequencerPadState,
  SequencerTimingConfig,
} from "../types";
import type { Observations } from "./markov";
import { buildSequencerStepChordMidiNotes, MODE_INTERVALS, SEQUENCER_SCALE_ROOTS } from "./sequencer";
import { scoreBeatTicks } from "./scoreTiming";
export { writeMarkovPattern } from "./markovWrite";

export type GeneratedPattern =
  | { source: "sequencer"; payload: SequencerPadState }
  | { source: "score"; payload: ScorePadState }
  | { source: "drummer"; payload: DrummerSequencerPadState };
export type PadAudition = { deviceId: string; pattern: GeneratedPattern };

export function scalePitches(pad: Pick<SequencerPadState, "scaleRoot" | "mode">, octave: number) {
  const root = SEQUENCER_SCALE_ROOTS.find((r) => r.value === pad.scaleRoot)!;
  return [...MODE_INTERVALS[pad.mode], 12].map((interval) => (octave + 1) * 12 + root.pitchClass + interval);
}

export const drumHitKey = (group: string[]) => JSON.stringify([...group].sort());

/** Read audible onsets in time order. Simultaneous voices belong to the same onset. */
export function patternVocabulary(
  pattern: GeneratedPattern,
  timing: SequencerTimingConfig,
  selectedRows?: string[],
) {
  const steps = pattern.payload.lengthBeats * timing.stepsPerBeat;
  const pitches = new Set<number>();
  const durations = new Set<number>();
  const drumRows = new Set<string>();
  const combinations = new Map<string, string[]>();
  const pitchEvents: Observations = [];
  const durationEvents: Observations = [];
  let unitsPerStep = 1;
  let soundingUntil = 0;
  function addOnset(at: number, notes: number[], lengths: number[]) {
    if (at > soundingUntil) pitchEvents.push(["rest"]);
    pitchEvents.push(notes);
    durationEvents.push(lengths);
    for (const note of notes) pitches.add(note);
    for (const length of lengths) {
      durations.add(length);
      soundingUntil = Math.max(soundingUntil, at + length);
    }
  }
  if (pattern.source === "sequencer") {
    const pad = pattern.payload;
    for (let i = 0; i < steps; i++) {
      const cell = pad.steps[i];
      if (cell?.note == null || !cell.velocity) continue;
      let length = 1;
      while (i + length < steps && pad.steps[i + length]?.hold && pad.steps[i + length].note == null) length++;
      addOnset(i, buildSequencerStepChordMidiNotes(cell.note, cell.chord, pad.scaleRoot, pad.mode), [length]);
    }
  } else if (pattern.source === "score") {
    unitsPerStep = scoreBeatTicks(timing) / timing.stepsPerBeat;
    const onsets = new Map<number, typeof pattern.payload.notes>();
    for (const note of pattern.payload.notes) {
      if (!note.velocity || note.startTicks >= steps * unitsPerStep) continue;
      const group = onsets.get(note.startTicks);
      if (group) group.push(note);
      else onsets.set(note.startTicks, [note]);
    }
    for (const [at, notes] of [...onsets].sort(([a], [b]) => a - b)) {
      addOnset(
        at,
        notes.map((n) => n.pitch).sort((a, b) => a - b),
        notes.map((n) => n.durationTicks).sort((a, b) => a - b),
      );
    }
  } else {
    const rows = pattern.payload.rows.filter((row) => !selectedRows || selectedRows.includes(row.rowId));
    const attacks: number[] = [];
    for (let i = 0; i < steps; i++) {
      const group = rows
        .filter((row) => row.steps[i]?.active && row.steps[i].velocity > 0)
        .map((row) => row.rowId);
      if (!group.length) continue;
      attacks.push(i);
      pitchEvents.push([drumHitKey(group)]);
      for (const row of group) drumRows.add(row);
      if (group.length > 1) combinations.set(drumHitKey(group), group);
    }
    attacks.forEach((at, i) => {
      const spacing = (attacks[i + 1] ?? steps + attacks[0]) - at;
      durations.add(spacing);
      durationEvents.push([spacing]);
    });
  }
  // A gap across the loop boundary is a single Rest, even if it straddles step zero.
  if (
    pattern.source !== "drummer" &&
    pitchEvents.length &&
    soundingUntil < steps * unitsPerStep &&
    pitchEvents[0][0] !== "rest"
  )
    pitchEvents.push(["rest"]);
  return {
    pitches: [...pitches].sort((a, b) => a - b),
    drumRows,
    combinations: [...combinations.values()],
    durations: [...durations].sort((a, b) => a - b),
    unitsPerStep,
    pitchEvents,
    durationEvents,
  };
}
