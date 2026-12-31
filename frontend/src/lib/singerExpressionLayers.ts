import type { ScoreNoteState } from "../types";
import type { ExpressionControls, ExpressionLayer, PhraseCurve, Vocals } from "./singer";
import type { Expression } from "./singerLyrics";
import { curveAt, defaultVibrato, phraseGeometry, sampleSpline, type Control, type Point } from "./singerExpression";

type Value = ExpressionControls[Control];

export function expressionValue(row: Expression, key: Control, create = false): Value {
  if (key === "vibrato")
    return row.vibrato || create ? { mode: "override", ...(row.vibrato ?? defaultVibrato) } : undefined;
  const points = row[key] ?? (create ? [[0, 0] as Point] : undefined);
  return points && { mode: "override", points, interpolation: row.splines?.includes(key) ? "spline" : "linear" };
}

export function partLayer(v: Vocals, partId: string) {
  return v.expressionOverrides?.layers.find((layer) => layer.target.partId === partId);
}

export function layerValue(layer: ExpressionLayer | undefined, key: Control, id: string, phrase: boolean) {
  return phrase
    ? layer?.phrases?.find((p) => p.control === key && p.noteIds.includes(id))?.value
    : layer?.notes?.find((n) => n.noteId === id)?.controls[key];
}

export function resetExpressionPart(v: Vocals, partId: string): Vocals {
  const next = { ...v };
  const layers = v.expressionOverrides?.layers.filter((layer) => layer.target.partId !== partId);
  if (layers?.length) next.expressionOverrides = { ...v.expressionOverrides!, layers };
  else delete next.expressionOverrides;
  return next;
}

// One write owns exactly one note control or one complete phrase membership.
export function writeExpressionPart(
  v: Vocals,
  lineupId: string,
  partId: string,
  key: Control,
  noteId: string,
  ids: string[] | undefined,
  value: Value,
): Vocals {
  const owner = (v.expressionOverrides ?? v.harmonyEdits)?.lineupId;
  if (owner && owner !== lineupId) throw Error("different_singer_lineup");
  const next = resetExpressionPart(v, partId);
  const layer: ExpressionLayer = { ...partLayer(v, partId), target: { kind: "part", partId } };
  if (ids) {
    if (key === "vibrato" || !ids.length || (value && "delay" in value)) throw Error("invalid_expression_range");
    const members = new Set(ids);
    const phrases = (layer.phrases ?? []).filter((p) => {
      if (p.control !== key || !p.noteIds.some((id) => members.has(id))) return true;
      if (p.noteIds.length !== members.size || !p.noteIds.every((id) => members.has(id)))
        throw Error("overlapping_expression");
      return false;
    });
    if (value) phrases.push({ noteIds: ids, control: key, value });
    if (phrases.length) layer.phrases = phrases;
    else delete layer.phrases;
  } else {
    const notes = (layer.notes ?? []).filter((n) => n.noteId !== noteId);
    const controls = { ...layer.notes?.find((n) => n.noteId === noteId)?.controls };
    if (value) Object.assign(controls, { [key]: value });
    else delete controls[key];
    if (Object.keys(controls).length) notes.push({ noteId, controls });
    if (notes.length) layer.notes = notes;
    else delete layer.notes;
  }
  if (layer.notes || layer.phrases) {
    next.expressionOverrides = { version: 1, lineupId, layers: [...(next.expressionOverrides?.layers ?? []), layer] };
  }
  return next;
}

// This is a view only. Never persist a projected parent or an empty Off curve.
type DisplayPhrase = PhraseCurve & { interpolation?: "linear" | "spline" };
export function phraseSamples(curve: DisplayPhrase) {
  return curve.interpolation === "linear" ? curve.points : sampleSpline(curve.points, curve.control, true);
}

function crop(parent: DisplayPhrase, all: ScoreNoteState[], members: ScoreNoteState[]): DisplayPhrase {
  if (all.length === members.length) return parent;
  const full = phraseGeometry(all),
    slice = phraseGeometry(members);
  const from = ((slice.start - full.start) * 10000) / (full.end - full.start);
  const scale = (slice.end - slice.start) / (full.end - full.start);
  const samples = phraseSamples(parent);
  const times = new Set([0, 10000]);
  for (const [x] of samples) {
    const at = Math.round((x - from) / scale);
    if (at > 0 && at < 10000 && times.size < 64) times.add(at);
  }
  return {
    control: parent.control,
    noteIds: members.map((n) => n.id),
    interpolation: "linear",
    points: [...times].sort((a, b) => a - b).map((t) => [t, curveAt(samples, from + t * scale)]),
  };
}

export function projectExpression(
  v: Vocals,
  layer: ExpressionLayer | undefined,
  notes: ScoreNoteState[],
  selected: string[],
): Vocals {
  const rows = new Map(v.expression?.map((row) => [row.noteId, row]));
  for (const { noteId, controls } of layer?.notes ?? []) {
    const row: Expression = { ...rows.get(noteId), noteId };
    for (const key of Object.keys(controls) as Control[]) {
      const value = controls[key]!;
      delete row[key];
      row.splines = row.splines?.filter((k) => k !== key);
      if (value.mode === "off") continue;
      if ("delay" in value) row.vibrato = { delay: value.delay, rateHz: value.rateHz, depthCents: value.depthCents };
      else if (key !== "vibrato") {
        row[key] = value.points;
        if (value.interpolation === "spline") (row.splines ??= []).push(key);
      }
    }
    rows.set(noteId, row);
  }
  const phrases: DisplayPhrase[] = [];
  const covered = new Map<Control, Set<string>>();
  for (const { control, noteIds, value } of layer?.phrases ?? []) {
    const ids = covered.get(control) ?? new Set<string>();
    for (const id of noteIds) ids.add(id);
    covered.set(control, ids);
    phrases.push({
      control,
      noteIds,
      points: value.mode === "off" ? [] : value.points,
      interpolation: value.mode === "off" ? "linear" : value.interpolation,
    });
  }
  const silent = new Set(v.silentNoteIds);
  const byId = new Map(notes.filter((n) => !silent.has(n.id)).map((n) => [n.id, n]));
  const chosen = selected.flatMap((id) => byId.get(id)?.startTicks ?? []);
  const first = Math.min(...chosen),
    last = Math.max(...chosen);
  const inside = (n: ScoreNoteState) => chosen.length > 1 && first <= n.startTicks && n.startTicks <= last;
  for (const parent of v.phraseExpression ?? []) {
    const all = parent.noteIds.flatMap((id) => byId.get(id) ?? []).sort((a, b) => a.startTicks - b.startTicks);
    let run: ScoreNoteState[] = [];
    for (const note of all) {
      const skip = covered.get(parent.control)?.has(note.id);
      if (run.length && (skip || inside(run[0]) !== inside(note))) {
        phrases.push(crop(parent, all, run));
        run = [];
      }
      if (!skip) run.push(note);
    }
    if (run.length) phrases.push(crop(parent, all, run));
  }
  return { ...v, expression: [...rows.values()], phraseExpression: phrases };
}
