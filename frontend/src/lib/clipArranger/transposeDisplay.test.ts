import { expect, it } from 'vitest';
import fixture from '../../../../backend/tests/fixtures/clip_transposition/performance.json';
import type { ClipArrangement, OccurrenceTarget } from './model';
import { rootDisplay, transposeLevels } from './transposeDisplay';
import { addOffsets, transposePitch } from './transposition';
import { saveTransposeEdits, transposeFingerprint } from './transposeEdits';
import { MODE_INTERVALS } from '../sequencer';
import type { SequencerMode } from '../../types';

const model = () => structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
const pair = (diatonicSteps: number, chromaticSemitones: number) => ({diatonicSteps, chromaticSemitones});
it('uses the tonic in all modes, across negative octaves and beyond the MIDI range', () => {
  const pattern = model().lanes[0].definitions[0];
  if (pattern.kind !== 'pattern' || pattern.source !== 'score') throw Error('Expected score');
  pattern.payload.scaleRoot = 'Eb';
  for (const mode of Object.keys(MODE_INTERVALS) as SequencerMode[]) {
    pattern.payload.mode = mode;
    for (let d = -8; d <= 8; d++) for (let c = -12; c <= 12; c++) {
      const source = pair(d,c);
      const display = rootDisplay(source,pattern);
      const pitch = transposePitch(63,'Eb',mode,source)!;
      expect(transposePitch(63,'Eb',mode,display)).toBe(pitch);
      expect(display.chromaticSemitones === 0).toBe(MODE_INTERVALS[mode].includes(((pitch-63)%12+12)%12));
      expect(source).toEqual(pair(d,c));
    }
  }
  expect(rootDisplay(pair(-140,0),pattern)).toEqual(pair(-140,0));
});
it('keeps the underlying chromatic interval even when the root displays a scale degree',()=>{
  const pattern = model().lanes[0].definitions[0];
  const authored = pair(0,2);
  expect(rootDisplay(authored,pattern)).toEqual(pair(1,0));
  expect(transposePitch(64,'C','ionian',authored)).toBe(66);
  expect(transposePitch(64,'C','ionian',rootDisplay(authored,pattern))).toBe(65);
});
it('isolates the middle placement when a compact repeat pins the same index on every pass',()=>{
  const original = model(), lane = original.lanes[0], clip = lane.clips[0];
  original.version=10;
  clip.placementCount=4;
  Object.assign(clip.children[0],{repeatIndex:0});
  const target:OccurrenceTarget={laneId:lane.id,clipId:clip.id,path:['as','sg','gp'],pass:1};
  const before = structuredClone(original);
  const next=saveTransposeEdits(original,target,[{scope:'placement',occurrenceOnly:true,
    plan:{base:pair(0,12),repetitions:[{index:0,offset:pair(0,-4)}]},fingerprint:transposeFingerprint(original,target)}]);
  expect(original).toEqual(before);
  const edited=next.lanes[0];
  const parts=edited.clips.slice(0,-1);
  expect(parts.map(p=>p.length)).toEqual([40320,40320,80640]);
  expect(parts.map((p,pass)=>addOffsets(transposeLevels(edited,p,{...target,pass,clipId:p.id,path:[p.children[0].id,'sg','gp']}))))
    .toEqual([pair(1,24),pair(1,8),pair(1,24)]);
});
