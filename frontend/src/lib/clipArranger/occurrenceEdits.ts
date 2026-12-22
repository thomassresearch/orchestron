import { retainLyrics } from "../singer";
import { reconcileClipGroups } from "./clipGroups";
import { buildSequencerChordOptions, buildSequencerStepChordMidiNotes } from "../sequencer";
import { ClipError, contentLength, newClipId, validateArrangement, type ClipArrangement, type Definition, type LaneTiming, type OccurrenceTarget, type PatternDefinition } from "./model";
import { clipFor, definitionAt, isolatePass, laneFor, writableOccurrence } from "./operations";
import { transposePlans } from "./transposeModel";
import { addOffsets, offsetAt, transposePitch, type PitchOffset } from "./transposition";

const startsWithPath = (path: string[], prefix: string[]) => prefix.every((id, i) => path[i] === id);

function localReference(model: ClipArrangement, target: OccurrenceTarget, timings: LaneTiming) {
  const next = structuredClone(model);
  const lane = laneFor(next, target.laneId);
  if (lane.cycleTicks !== null) throw new ClipError("invalid", "Convert the repeating lane to song clips first.");
  const original = clipFor(lane, target.clipId);
  const origins = new Map<string, string>();
  const clip = isolatePass(lane, original, target, timings[lane.id], newClipId, origins);
  reconcileClipGroups(model, next, origins, timings);
  if (next.version >= 3 && original.mode === "loop") clip.repeatIndexBase = (original.repeatIndexBase ?? 0) + target.pass;
  const { item, path } = writableOccurrence(lane, clip, target);
  next.revision++;
  return { next, lane, clip, item, path };
}

export function fitsOccurrence(candidate: Definition, parentKind: Definition["kind"] | undefined, ticks: number, replace?: { id: string; ticks: number }) {
  const fitsParent = !parentKind || candidate.kind === "pattern" || parentKind === "supergroup" && candidate.kind === "group";
  return fitsParent && (!replace || ticks === replace.ticks && candidate.id !== replace.id);
}

export function replaceOccurrence(model: ClipArrangement, target: OccurrenceTarget, replacementId: string, timings: LaneTiming) {
  const { next, lane, clip, item, path } = localReference(model, target, timings);
  const parentKind = path.length > 1 ? definitionAt(lane, { ...target, path: path.slice(0, -1) }).kind : undefined;
  const definition = lane.definitions.find(d => d.id === replacementId);
  const duration = (id: string) => contentLength(lane, [{id: "duration", definitionId: id}], timings[lane.id]);
  if (!definition || !fitsOccurrence(definition, parentKind, duration(replacementId), {id: item.definitionId, ticks: duration(item.definitionId)})) {
    throw new ClipError("invalid", "Choose other content of the same length that fits this container.");
  }
  item.definitionId = replacementId;
  // The placement stays in the same slot. Paths inside the outgoing container belong to its children.
  if (clip.transposePlacements) clip.transposePlacements = clip.transposePlacements.filter(p => p.path.length <= path.length || !startsWithPath(p.path, path));
  validateArrangement(next, timings);
  return next;
}

const signed = (n: number) => n > 0 ? `+${n}` : String(n);

export class UnrepresentableStepChord extends Error {
  constructor() { super("This transposed chord cannot be stored with the same pitches and timing in a melodic step."); }
}

function transposedPattern(source: PatternDefinition, offset: PitchOffset) {
  const copy = structuredClone(source);
  if (copy.source !== "score" && copy.source !== "sequencer") throw new ClipError("invalid", "Select a pattern with stored notes.");
  const { scaleRoot, mode } = copy.payload;
  const pitch = (note: number) => transposePitch(note, scaleRoot, mode, offset);
  if (copy.source === "score") {
    copy.payload.notes = copy.payload.notes.flatMap(note => {
      const transposed = pitch(note.pitch);
      return transposed === null ? [] : [{ ...note, pitch: transposed }];
    });
    copy.payload = retainLyrics(copy.payload);
    for(const edit of copy.payload.vocals?.harmonyEdits?.edits??[]) for(const segment of "segments" in edit ? edit.segments : edit.overrides){
      if(segment.pitch===undefined)continue;
      const shifted=pitch(segment.pitch);
      if(shifted===null)throw new ClipError("invalid","Singer harmony outside MIDI 0–127");
      segment.pitch=shifted;
    }
  } else {
    copy.payload.steps = copy.payload.steps.map(step => {
      if (step.note === null) return step;
      const original = buildSequencerStepChordMidiNotes(step.note, step.chord, scaleRoot, mode);
      const notes = original.map(pitch).filter(n => n !== null);
      const strummed = step.strumDirection && step.strumDirection !== "off" && step.strumSpreadPercent;
      if (strummed && notes.length && notes.length !== original.length) throw new UnrepresentableStepChord();
      const note = notes[0];
      if (!notes.length) return { ...step, note: null, chord: "none" };
      const sameNotes = (candidate: number[]) => notes.length === candidate.length && notes.every((n, i) => n === candidate[i]);
      if (sameNotes(buildSequencerStepChordMidiNotes(note, step.chord, scaleRoot, mode))) return { ...step, note };
      const match = buildSequencerChordOptions(note, scaleRoot, mode).find(option => sameNotes(option.notes));
      if (!match) throw new UnrepresentableStepChord();
      return { ...step, note, chord: match.value };
    });
  }
  const { diatonicSteps: d, chromaticSemitones: c } = offset;
  const suffix = " trans " + (d && c ? `${signed(d)}D ${signed(c)}` : signed(d || c));
  copy.name = copy.name.slice(0, 128 - suffix.length).trimEnd() + suffix;
  copy.id = newClipId();
  copy.revision = 0;
  delete copy.transposeProfileId;
  return copy;
}

export function applyOccurrenceTransposition(model: ClipArrangement, target: OccurrenceTarget, timings: LaneTiming) {
  const sourceLane = laneFor(model, target.laneId), original = clipFor(sourceLane, target.clipId);
  const source = definitionAt(sourceLane, target);
  if (source.kind !== "pattern") throw new ClipError("invalid", "Select a pattern with stored notes.");
  const effective = (path: string[]) => addOffsets(transposePlans(sourceLane, original, path, target.loopIteration)
    .map(plan => offsetAt(plan, (original.repeatIndexBase ?? 0) + target.pass)));
  const offset = effective(target.path);
  if (!offset.diatonicSteps && !offset.chromaticSemitones) return model;
  const pattern = transposedPattern(source, offset);
  const { next, lane, clip, item, path } = localReference(model, target, timings);
  lane.definitions.push(pattern);
  item.definitionId = pattern.id;
  delete item.transpose;
  if (clip.transposePlacements) clip.transposePlacements = clip.transposePlacements.filter(p => !startsWithPath(p.path, path));
  // Enclosing offsets still belong to the siblings. Cancel their current sum only at this leaf.
  const inherited = effective(target.path.slice(0, -1));
  if (inherited.diatonicSteps || inherited.chromaticSemitones) {
    (clip.transposePlacements ??= []).push({ path, plan: { base: {
      diatonicSteps: -inherited.diatonicSteps, chromaticSemitones: -inherited.chromaticSemitones
    }, repetitions: [] } });
  }
  validateArrangement(next, timings);
  return next;
}
