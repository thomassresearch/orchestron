import { MODE_INTERVALS } from '../sequencer';
import type { Clip, ClipLane, Definition, OccurrenceTarget } from './model';
import { transposeContributions } from './transposeModel';
import { addOffsets, offsetAt, ZERO_OFFSET, type PitchOffset } from './transposition';

export const hasPitch = (p: PitchOffset) => !!(p.diatonicSteps || p.chromaticSemitones);
export const signed = (n: number) => n > 0 ? '+' + n : String(n);

export function transposeLevels(lane: ClipLane, clip: Clip, target: OccurrenceTarget) {
  const levels = target.path.map(() => ({ ...ZERO_OFFSET }));
  for (const entry of transposeContributions(lane, clip, target.path)) {
    const index = entry.repeatIndex ?? (entry.scope === 'loop' ? target.loopIteration ?? 0 : (clip.repeatIndexBase ?? 0) + target.pass);
    levels[entry.depth] = addOffsets([levels[entry.depth], offsetAt(entry.plan, index)]);
  }
  return levels;
}

// Measure from degree zero (the configured tonic). Working in relative intervals
// cancels the root pitch class and avoids clipping distant totals to MIDI 0–127.
export function rootDisplay(offset: PitchOffset, definition: Definition): PitchOffset {
  if (definition.kind !== 'pattern' || !('scaleRoot' in definition.payload)) return offset;
  const intervals = MODE_INTERVALS[definition.payload.mode];
  const octave = Math.floor(offset.diatonicSteps / 7);
  const distance = octave * 12 + intervals[offset.diatonicSteps - octave * 7] + offset.chromaticSemitones;
  const octaves = Math.floor(distance / 12);
  const degree = intervals.indexOf(distance - octaves * 12);
  return degree < 0 ? {diatonicSteps: 0, chromaticSemitones: distance}
    : {diatonicSteps: octaves * 7 + degree, chromaticSemitones: 0};
}
