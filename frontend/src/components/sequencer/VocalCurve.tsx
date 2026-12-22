import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { expressionBounds, type Vocals } from "../../lib/singer";
import { combinedSamples, curveAt, defaultVibrato, phraseGeometry, putPoint, sampleSpline, vibratoAt, withCurve, type Control, type ExpressionSpan, type Point } from "../../lib/singerExpression";
import { layerValue, phraseSamples } from "../../lib/singerExpressionLayers";
import type { ExpressionLayer } from "../../lib/singer";
import type { Expression, LyricLink } from "../../lib/singerLyrics";
import { scorePitchLabel } from "../../lib/scoreSequencer";
import type { ScoreNoteState } from "../../types";
import { Breakpoint } from "../BreakpointEditor";
import type { VocalCopy } from "./vocalCopy";

export type VocalRoll = {
  target?: string;
  setTarget?: (id: string) => void;
  layer: SVGGElement | null;
  top: number;
  height: number;
  row: number;
  editing: boolean;
  toggle: (open: boolean) => void;
};

export type VocalLane = {
  notes: ScoreNoteState[];
  vocals: Vocals;
  labels: Map<string, LyricLink[]>;
  left: number;
  width: number;
  pixels: number;
  roll: VocalRoll;
  secondsPerTick: number;
  copy: VocalCopy;
};

type Segment = { note: ScoreNoteState; row: Expression; x: number; span: number; centre: number; words: LyricLink[] };
type Gesture = { id: number; segment: Segment; point?: number; startX: number; startY: number; moved?: boolean; preview?: Expression };
type Props = VocalLane & {
  inherited?: boolean;
  parent?: Vocals;
  overrides?: ExpressionLayer;
  inactive?: boolean;
  control: Control;
  colors: Record<Control, string>;
  available: Control[];
  active?: string;
  phrase?: ExpressionSpan;
  spans?: Map<string, ExpressionSpan>;
  picked?: Point;
  pick: (note: string, point?: Point) => void;
  commit: (row: Expression) => void;
};

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const signed = (value: number) => (value > 0 ? "+" : "") + value;
const centreY = (pitch: number, row: number, top: number) => (127.5 - pitch) * row + 2 - top;

function curveScale(control: Control, row: number, height: number, phrase: boolean) {
  if (control === "pitchCents" && !phrase) return row / 100;
  const [lo, hi] = control === "vibrato" ? [-100, 100] : expressionBounds[control];
  return Math.max(1, height / 2 - 14) / Math.max(hi, -lo);
}

function curveLine(samples: Point[], x: number, span: number, baseline: number, scale: number) {
  if (!samples.length) return "";
  return [[0, samples[0][1]], ...samples, [10000, samples[samples.length - 1][1]]]
    .map(([at, value]) => (x + span * at / 10000) + "," + (baseline - value * scale)).join(" ");
}

function vibratoLine({ note, x, span, words, centre }: Segment, v: NonNullable<Expression["vibrato"]>,
  plot: number, secondsPerTick: number, scale: number, pitch: Point[] = []) {
  const a = Math.max(0, x), b = Math.min(x + span, plot);
  const count = Math.max(1, Math.ceil(b - a));
  let attack = 0, index = 0;
  return Array.from({ length: count + 1 }, (_, i) => {
    const screenX = a + i * (b - a) / count;
    const at = (screenX - x) / span * 10000;
    while (index < words.length && words[index].position <= at) attack = words[index++].position;
    const value = curveAt(pitch, at) + vibratoAt(v, at, note.durationTicks * secondsPerTick, attack);
    return screenX + "," + (centre - value * scale);
  }).join(" ");
}

// A nested SVG's bounding box includes offscreen notes and clipped handles.
// Use the viewport transform so a drag stays in the piano roll's coordinates.
function localPoint(e: PointerEvent<SVGSVGElement>) {
  const matrix = e.currentTarget.getScreenCTM?.();
  return matrix ? new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse()) : { x: e.clientX, y: e.clientY };
}

export function VocalCurve({ parent, overrides, inherited, inactive, notes, vocals, labels, active, phrase, spans, control, colors, available, copy, left, width, pixels, roll, secondsPerTick, commit, picked, pick }: Props) {
  const [lo, hi] = control === "vibrato" ? [-100, 100] : expressionBounds[control];
  // The nested viewport starts after the fixed piano keys and bar ruler.
  const plot = Math.max(1, width - 64), height = Math.max(1, roll.height - 26);
  const pitch = control === "pitchCents" && !phrase;
  // Zero follows the note. Leave room for the longer side of asymmetric
  // ranges (dynamics reaches -36 dB) when the note is centred.
  const scale = curveScale(control, roll.row, height, !!phrase);
  const guides = control === "dynamicsDb" && height > 150 ? [hi, 0, -12, -24, lo] : [hi, 0, lo];
  const drag = useRef<Gesture>();
  const [preview, show] = useState<{ row: Expression; pitch: number; position: number; value: number; x: number; y: number }>();
  const segments = useMemo(() => {
    const rows = new Map(vocals.expression?.map(r => [r.noteId, r]));
    const silent = new Set(vocals.silentNoteIds);
    const visible: Segment[] = [];
    for (const note of notes) {
      const x = note.startTicks * pixels - left, span = note.durationTicks * pixels;
      if (x >= plot || visible.length >= 256) break;
      if (x + span <= 0 || silent.has(note.id)) continue;
      const centre = centreY(note.pitch, roll.row, roll.top);
      visible.push({ note, x, span, centre, words: labels.get(note.id) ?? [], row: rows.get(note.id) ?? { noteId: note.id } });
    }
    return visible;
  }, [notes, vocals, labels, left, plot, pixels, roll.row, roll.top]);
  const shared = useMemo<Segment | undefined>(() => {
    if (!phrase) return;
    const note = notes.find(n => n.id === active);
    if (!note) return;
    return { note, row: phrase.row, words: [], centre: centreY(phrase.centrePitch, roll.row, roll.top),
      x: phrase.start * pixels - left, span: (phrase.end - phrase.start) * pixels };
  }, [phrase, notes, active, pixels, left, roll.row, roll.top]);

  const ranges = useMemo(() => {
    if (!vocals.phraseExpression?.length && !parent?.phraseExpression?.length) return [];
    const silent = new Set(vocals.silentNoteIds);
    const byId = new Map(notes.filter(n => !silent.has(n.id)).map(n => [n.id, n]));
    const curves = [...new Set([...vocals.phraseExpression ?? [], ...parent?.phraseExpression?.filter(c => c.control === control) ?? []])];
    return curves.flatMap(curve => {
      if (!curve.points.length) return [];
      const members = curve.noteIds.flatMap(id => byId.get(id) ?? []);
      return members.length ? [{ ...curve, comparison:parent?.phraseExpression?.includes(curve), ...phraseGeometry(members) }] : [];
    });
  }, [notes, vocals, parent, control]);
  // Draw only authored lines behind the active editor. Keep their scales
  // independent of the selected control and reuse them during pointer movement.
  const references = useMemo(() => {
    const lines = [];
    for (const range of ranges) {
      const key = range.control;
      if (!available.includes(key) || (!range.comparison && key === control && range.noteIds === phrase?.noteIds)) continue;
      const x = range.start * pixels - left, span = (range.end - range.start) * pixels;
      if (x >= plot || x + span <= 0) continue;
      const points = curveLine(phraseSamples(range), x, span,
        centreY(range.centrePitch, roll.row, roll.top), curveScale(key, roll.row, height, true));
      lines.push(<polyline key={(range.comparison ? "parent:" : "") + key + ":" + range.noteIds[0]} strokeDasharray={range.comparison ? "2 4" : undefined} data-reference-phrase={key}
        stroke={colors[key]} points={points} />);
    }
    const parents = new Map(parent?.expression?.map(r => [r.noteId, r]));
    for (const segment of segments) {
      const { row, centre, x, span } = segment;
      const source = parents.get(row.noteId);
      if (!phrase && source?.[control]) {
        const points = control === "vibrato"
          ? vibratoLine(segment, source.vibrato!, plot, secondsPerTick, scale)
          : curveLine(source.splines?.includes(control) ? sampleSpline(source[control]!, control) : source[control]!, x, span, centre, scale);
        lines.push(<polyline key={"parent:" + row.noteId} strokeDasharray="2 4" stroke={colors[control]} points={points}/>);
      }
      for (const key of available) {
        if (!row[key] || (key === control && !phrase) || (pitch && key === "vibrato")) continue;
        const unit = curveScale(key, roll.row, height, false);
        const points = key === "vibrato"
          ? vibratoLine(segment, row.vibrato!, plot, secondsPerTick, unit)
          : curveLine(row.splines?.includes(key) ? sampleSpline(row[key]!, key) : row[key]!, x, span, centre, unit);
        lines.push(<polyline key={row.noteId + ":" + key} data-reference-note={key}
          stroke={colors[key]} points={points} />);
      }
    }
    return lines;
  }, [ranges, segments, parent, scale, available, colors, control, phrase, pitch, pixels, left, plot, height, roll.row, roll.top, secondsPerTick]);

  function cancel() {
    drag.current = undefined;
    show(undefined);
  }
  useEffect(() => {
    cancel();
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drag.current) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
    };
  }, [segments, shared, active, control, secondsPerTick]);

  function trace(e: PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (!current || current.id !== e.pointerId) return;
    const { segment, point } = current;
    const { row, x, span } = segment;
    const pointer = localPoint(e);
    let position = (pointer.x - x) / span * 10000;
    let value = (segment.centre - pointer.y) / scale;
    if (control !== "vibrato" && point !== undefined) {
      // Grab anywhere on a handle without nudging its exact value on a click.
      const dx = pointer.x - current.startX, dy = pointer.y - current.startY;
      if (!current.moved && Math.hypot(dx, dy) < 3) return;
      current.moved = true;
      const anchor = row[control]![point];
      position = anchor[0] + dx / span * 10000;
      value = anchor[1] - dy / scale;
    }
    position = Math.round(clamp(position, 0, 10000));
    value = Math.round(clamp(value, lo, hi) * 100) / 100;
    if (control === "vibrato") {
      value = Math.abs(value);
      current.preview = { ...row, vibrato: { ...(row.vibrato ?? defaultVibrato), delay: position, depthCents: value } };
    } else {
      const old = row[control] ?? [];
      if (point !== undefined && current.startY === pointer.y) value = old[point][1];
      const points = putPoint(old, [position, value], point);
      if (point !== undefined) position = points[point][0];
      current.preview = points === old ? undefined : withCurve(row, control, points);
    }
    show(current.preview && { row: current.preview, pitch: segment.note.pitch, position, value,
      x: clamp(pointer.x, 0, plot), y: clamp(pointer.y, 0, height) });
  }

  // One sampled curve per visible phrase, even during pointer movement.
  const sampled = new Map<ExpressionSpan, Point[]>();
  function sharedSamples(range: ExpressionSpan) {
    const cached = sampled.get(range);
    if (cached) return cached;
    const row = range === phrase && preview ? preview.row : range.row;
    const points = control === "vibrato" ? [] : row.splines?.includes(control) ? sampleSpline(row[control] ?? [], control, true) : row[control] ?? [];
    sampled.set(range, points);
    return points;
  }

  function draw(segment: Segment) {
    const { note, x, span, centre, words, row: saved } = segment;
    if (pitch && (centre + 3 * roll.row < 0 || centre - 3 * roll.row > height)) return null;
    const overlay = segment === shared;
    const editable = !shared || overlay;
    const dash = inherited && !layerValue(overrides, control, note.id, overlay) && preview?.row.noteId !== saved.noteId ? "9 3" : undefined;
    const range = spans?.get(note.id);
    const row = editable && preview?.row.noteId === saved.noteId ? preview.row : saved;
    const selected = shared ? overlay || range === phrase : (preview?.row.noteId ?? active) === note.id;
    const points = control === "vibrato" ? [] : row[control] ?? [];
    const samples = overlay && phrase ? sharedSamples(phrase) :
      control !== "vibrato" && row.splines?.includes(control) ? sampleSpline(points, control) : points;
    const px = (at: number) => x + span * at / 10000;
    // Keep the dashed sum on the same scale as the continuous phrase curve.
    const baseline = shared && range ? centreY(range.centrePitch, roll.row, roll.top) : centre;
    const y = (value: number) => baseline - value * scale;
    const curve = curveLine(samples, x, span, baseline, scale);
    // The solid line and handles always belong to the current layer. A thin
    // dashed line shows the audible sum when the other layer contributes.
    let combined = "";
    let heard = samples;
    if (!overlay && range && control !== "vibrato") {
      const other = sharedSamples(range);
      if (shared ? points.length || (!selected && other.length) : other.length) {
        heard = combinedSamples(note, range, control, samples, other);
        combined = heard.map(([at, v]) => px(at) + "," + y(v)).join(" ");
      }
    }
    const v = row.vibrato;
    const wave = v && (control === "vibrato" || (pitch && available.includes("vibrato")))
      ? vibratoLine(segment, v, plot, secondsPerTick, scale, heard) : "";
    const top = Math.min(y(hi) - 5, centre - roll.row / 2);
    const bottom = Math.max(y(lo) + 5, centre + roll.row / 2);
    const scaleX = clamp(x + span, 36, plot) - 10;
    return (
      <g key={note.id} data-vocal-note={overlay ? undefined : note.id} data-vocal-phrase={overlay || undefined} data-current={selected}>
        <rect className="singer-hit" x={x} y={top} width={span} height={bottom - top}
          fill="currentColor" fillOpacity={selected ? overlay ? 0.04 : 0.09 : 0.015} />
        <path d={`M${x} ${top}V${bottom} M${x + span} ${top}V${bottom}`} stroke={overlay ? "currentColor" : "#64748b"} strokeOpacity=".6" />
        {!pitch && editable && guides.map(value => (
          <g key={value} pointerEvents="none">
            <line x1={x} x2={x + span} y1={y(value)} y2={y(value)} stroke={value ? "#64748b" : "#cbd5e1"} strokeDasharray={value ? "2 5" : "6 4"} />
            {selected && <text className="singer-scale" textAnchor="end" x={scaleX} y={y(value) - 7}>{signed(value)}</text>}
          </g>
        ))}
        {words.map(({ part, position, held }, i) => {
          const space = px(words[i + 1]?.position ?? 10000) - px(position);
          const label = held ? "+" : part.text;
          const capacity = Math.floor((space - 10) / 7);
          return <g key={part.id} pointerEvents="none">
            {position > 0 && <path d={`M${px(position)} ${top}V${bottom}`} stroke="#fbbf24" strokeOpacity=".75" strokeDasharray="3 4" />}
            {capacity >= 2 && <text className="singer-note-label" x={px(position) + 5} y={centre - roll.row / 2 - 5}>
              {label.length > capacity ? label.slice(0, capacity - 1) + "…" : label}
            </text>}
          </g>;
        })}
        {pitch && <line x1={x} x2={x + span} y1={centre} y2={centre} stroke="#e2e8f0" strokeDasharray="5 4" />}
        {combined && <polyline className="singer-combined" points={combined} fill="none" stroke="#f1f5f9" strokeWidth="1.6" strokeDasharray="4 4" />}
        {editable && points.length > 0 && <>
          <polygon points={`${x},${y(0)} ${curve} ${x + span},${y(0)}`} fill="currentColor" fillOpacity=".14" />
          <polyline className="singer-line-curve" strokeDasharray={dash} points={curve} fill="none" stroke="currentColor" strokeWidth="2.5" />
        </>}
        {wave && <polyline className="singer-line-curve" strokeDasharray={dash} points={wave} fill="none" stroke={colors.vibrato}
          data-reference-note={pitch ? "vibrato" : undefined} pointerEvents="none" strokeWidth={pitch ? 1.5 : 2} />}
        {control === "vibrato" && v && <>
          <path d={`M${px(v.delay)} ${top}V${bottom} M${px(v.delay)} ${y(v.depthCents)}H${x + span}`} stroke="currentColor" strokeDasharray="4 3" />
          <circle cx={px(v.delay)} cy={y(v.depthCents)} r="5" fill="currentColor" />
        </>}
        {editable && points.map(([at, value], i) => (
          <Breakpoint key={i} removable data-point={i} cx={px(at)} cy={y(value)} r={points.length > 16 ? 3 : 5}
            fill={points[i] === picked ? "currentColor" : "#0f172a"} stroke={points[i] === picked ? "#fff" : "currentColor"}>
            <title>{at / 100}% · {signed(value)}</title>
          </Breakpoint>
        ))}
      </g>
    );
  }

  return (
    <svg className="singer-curve" x={left + 64} y={roll.top + 26} width={plot} height={height}
      style={{ color: colors[control] }} aria-label={control === "vibrato" ? copy("vibratoHelp") : copy("offset")}
      onPointerDown={e => {
        if (inactive || drag.current || e.button !== 0) return;
        const target = e.target as SVGElement;
        const id = target.closest("[data-vocal-note]")?.getAttribute("data-vocal-note");
        if (shared && id && spans?.get(id) !== phrase) {
          pick(id);
          return;
        }
        const segment = shared ?? segments.find(s => s.note.id === id);
        if (shared && !id && !target.closest("[data-vocal-phrase]")) return;
        if (!segment) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const start = localPoint(e);
        drag.current = { id: e.pointerId, segment, startX: start.x, startY: start.y,
          point: target.dataset.point === undefined ? undefined : Number(target.dataset.point) };
        trace(e);
      }}
      onPointerMove={trace}
      onPointerUp={e => {
        if (drag.current?.id !== e.pointerId) return;
        trace(e);
        const { preview: next, point, segment } = drag.current;
        cancel();
        if (next) commit(next);
        else if (control !== "vibrato") pick(segment.note.id, point === undefined ? undefined : segment.row[control]?.[point]);
      }}
      onPointerCancel={e => { if (drag.current?.id === e.pointerId) cancel(); }}
      onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) cancel(); }}
      onContextMenu={e => {
        e.preventDefault();
        const target = e.target as SVGElement;
        if (inactive || control === "vibrato" || target.dataset.point === undefined) return;
        const row = shared?.row ?? segments.find(s => s.note.id === target.closest("[data-vocal-note]")?.getAttribute("data-vocal-note"))?.row;
        if (!row) return;
        commit(withCurve(row, control, row[control]!.filter((_, i) => i !== Number(target.dataset.point))));
      }}>
      <rect width="100%" height="100%" fill="transparent" />
      <g aria-hidden="true" pointerEvents="none" fill="none" strokeWidth="1.6" strokeLinejoin="round">
        {references}
      </g>
      {segments.map(draw)}
      {shared && draw(shared)}
      {preview && <text className="singer-readout" x={clamp(preview.x, Math.min(plot / 2, 124), Math.max(plot / 2, plot - 124))}
        y={preview.y < 32 ? preview.y + 24 : preview.y - 14} textAnchor="middle" pointerEvents="none">
        {shared ? copy("wholePhrase") : scorePitchLabel(preview.pitch)} · {preview.position / 100}% · {copy(control === "vibrato" ? "depth" : control)} {signed(preview.value)}
      </text>}
    </svg>
  );
}
