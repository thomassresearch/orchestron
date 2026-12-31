import type { ScoreNoteState } from "../types";
import { expressionBounds, type PhraseCurve, type Vocals } from "./singer";
import { catmullRom1d } from "./sequencer";
import type { Expression } from "./singerLyrics";

export type Curve = keyof typeof expressionBounds;
export type Control = Curve | "vibrato";
export type Point = [number, number];
export const defaultVibrato = { delay: 0, rateHz: 5, depthCents: 0 };

export function changeExpression(vocals: Vocals, row: Expression, control: Control, noteIds?: string[]): Vocals {
  const next = { ...vocals };
  if (noteIds && control !== "vibrato") {
    const entries = (vocals.phraseExpression ?? []).filter(e => e.control !== control || e.noteIds[0] !== noteIds[0]);
    const points = row[control];
    if (points?.length) entries.push({ noteIds, control, points });
    if (entries.length) next.phraseExpression = entries;
    else delete next.phraseExpression;
  } else {
    const expression = (vocals.expression ?? []).filter(e => e.noteId !== row.noteId);
    if (Object.keys(row).length > 1) expression.push(row);
    next.expression = expression;
  }
  if (vocals.compatibilityChoices) {
    const keep = next.expression?.some(e => e.noteId === row.noteId) ||
      next.phraseExpression?.some(e => e.noteIds[0] === row.noteId);
    next.compatibilityChoices = vocals.compatibilityChoices.filter(c =>
      c.targetId !== row.noteId || c.control === "phones" || (keep && c.control !== control));
  }
  return next;
}

export type ExpressionSpan = {
  noteIds: string[];
  count: number;
  start: number;
  end: number;
  centrePitch: number;
  row: Expression;
};

export function phraseGeometry(members: ScoreNoteState[]) {
  const pitches = members.map(n => n.pitch);
  return {
    start: Math.min(...members.map(n => n.startTicks)),
    end: Math.max(...members.map(n => n.startTicks + n.durationTicks)),
    centrePitch: (Math.min(...pitches) + Math.max(...pitches)) / 2,
  };
}

// Resolve saved membership before suggesting a new range. A change of tempo or
// lyric boundaries must never split an authored curve into independent copies.
export function expressionSpans(notes: ScoreNoteState[], vocals: Vocals, control: Curve,
  selected: readonly string[], secondsPerTick: number) {
  const spans = new Map<string, ExpressionSpan>();
  const silent = new Set(vocals.silentNoteIds);
  const sung = notes.filter(n => !silent.has(n.id));
  const byId = new Map(sung.map(n => [n.id, n]));
  function add(members: ScoreNoteState[], saved?: PhraseCurve) {
    if (!members.length) return;
    const noteIds = saved?.noteIds ?? members.map(n => n.id);
    const row = { noteId: noteIds[0] };
    const span: ExpressionSpan = {
      noteIds, count: members.length, ...phraseGeometry(members),
      row: saved ? withCurve(row, control, saved.points) : row,
    };
    if (saved && "interpolation" in saved && saved.interpolation === "linear") delete span.row.splines;
    for (const note of members) spans.set(note.id, span);
  }
  for (const curve of vocals.phraseExpression ?? []) {
    if (curve.control === control) add(curve.noteIds.flatMap(id => byId.get(id) ?? []), curve);
  }
  const selection = new Set(selected);
  const indices = sung.flatMap((n, i) => selection.has(n.id) ? [i] : []);
  const from = indices[0], to = indices[indices.length - 1];
  const breaks = new Set(vocals.words.filter(w => w.breakBefore).map(w => w.syllables[0].noteIds[0]));
  let members: ScoreNoteState[] = [];
  for (let i = 0; i < sung.length; i++) {
    const note = sung[i];
    const previous = members[members.length - 1];
    const selectedRange = indices.length > 1 && i >= from && i <= to;
    const boundary = indices.length > 1 && (i === from || i === to + 1);
    const gap = previous && (note.startTicks - previous.startTicks - previous.durationTicks) * secondsPerTick;
    const newPhrase = !selectedRange && (breaks.has(note.id) || gap >= 1);
    if (previous && (boundary || spans.has(note.id) || newPhrase)) {
      add(members);
      members = [];
    }
    if (!spans.has(note.id)) members.push(note);
  }
  add(members);
  return spans;
}

export function withCurve(row: Expression, control: Curve, points: Point[]): Expression {
  const next = { ...row };
  const splines = (row.splines ?? []).filter(key => key !== control);
  if (points.length) {
    next[control] = points;
    if (points.length > 1) splines.push(control);
  } else delete next[control];
  if (splines.length) next.splines = splines;
  else delete next.splines;
  return next;
}

// Always edit the original anchors for the gesture, never a previous preview.
export function putPoint(points: Point[], [at, value]: Point, index?: number): Point[] {
  if (index === undefined) {
    const existing = points.findIndex(p => p[0] === at);
    if (existing === -1) {
      if (points.length >= 64) return points;
      const next = points.slice();
      next.push([at, value]);
      return next.sort((a, b) => a[0] - b[0]);
    }
    index = existing;
  }
  const position = Math.max((points[index - 1]?.[0] ?? -1) + 1, Math.min((points[index + 1]?.[0] ?? 10001) - 1, at));
  if (points[index][0] === position && points[index][1] === value) return points;
  const next = points.slice();
  next[index] = [position, value];
  return next;
}

// Match singer_phrases._spline so the preview includes the renderer's exact
// time grid. Only the original anchors are editable and stored in the Score.
export function sampleSpline(points: Point[], control: Curve, shared = false): Point[] {
  if (points.length < 2) return points;
  const [low, high] = expressionBounds[control];
  const spans = points.length - 1;
  const result = [points[0]];
  for (let i = 0; i < spans; i++) {
    const [x, b] = points[i], [end, c] = points[i + 1];
    const a = points[i - 1]?.[1] ?? b, d = points[i + 2]?.[1] ?? c;
    const count = Math.min(shared ? 24 : 12, end - x, Math.floor((i + 1) * 63 / spans) - Math.floor(i * 63 / spans));
    for (let j = 1; j < count; j++) {
      const offset = Math.round(j * (end - x) / count);
      const value = catmullRom1d(a, b, c, d, offset / (end - x));
      result.push([x + offset, Math.max(low, Math.min(high, value))]);
    }
    result.push(points[i + 1]);
  }
  return result;
}

// Project the shared curve onto this note for the dashed preview. Use elapsed
// ticks so long and short notes occupy their actual fraction of the phrase.
export function combinedSamples(note: ScoreNoteState, span: ExpressionSpan, control: Curve,
  local: Point[], shared: Point[]): Point[] {
  const offset = (note.startTicks - span.start) * 10000 / (span.end - span.start);
  const ratio = note.durationTicks / (span.end - span.start);
  const times = new Set([0, 10000, ...local.map(([at]) => at)]);
  for (const [at] of shared) {
    const position = (at - offset) / ratio;
    if (position > 0 && position < 10000) times.add(position);
  }
  const [lo, hi] = expressionBounds[control];
  return [...times].sort((a, b) => a - b).map(at => {
    const value = curveAt(local, at) + curveAt(shared, offset + at * ratio);
    return [at, Math.min(hi, Math.max(lo, value))];
  });
}

// Recover a few handles from an old pencil stroke. Keep the ends and add
// the most audible deviations from the fitted curve first.
export function simplifyCurve(points: Point[], control: Curve): Point[] {
  if (points.length < 3) return points;
  const [low, high] = expressionBounds[control];
  let anchors = [points[0], points[points.length - 1]];
  while (anchors.length < 8) {
    const samples = sampleSpline(anchors, control);
    let worst: Point | undefined, error = (high - low) * 0.005;
    for (const point of points) {
      const delta = Math.abs(curveAt(samples, point[0]) - point[1]);
      if (delta > error) { error = delta; worst = point; }
    }
    if (!worst) break;
    anchors = putPoint(anchors, worst);
  }
  return anchors;
}

export function curveAt(points: Point[], at: number) {
  const next = points.findIndex(([x]) => x >= at);
  if (next < 0) return points[points.length - 1]?.[1] ?? 0;
  if (!next || points[next][0] === at) return points[next][1];
  const [x, value] = points[next - 1], [end, to] = points[next];
  return value + (to - value) * (at - x) / (end - x);
}

// Visual guide in note time. The rendered phoneme lengths and pitch prediction
// are determined later by the voice. Match the renderer's 55 ms vibrato ramp.
export function vibratoAt(v: NonNullable<Expression["vibrato"]>, at: number, seconds: number, attack: number) {
  const elapsed = seconds * (at - Math.max(attack, v.delay)) / 10000;
  const phase = 2 * Math.PI * v.rateHz * seconds * (at - attack) / 10000;
  return Math.sin(phase) * v.depthCents * Math.max(0, Math.min(1, elapsed / 0.055));
}
