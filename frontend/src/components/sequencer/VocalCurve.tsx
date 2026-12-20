import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { expressionBounds, type Vocals } from "../../lib/singer";
import { curveAt, defaultVibrato, paintCurve, vibratoAt, type Control, type Point } from "../../lib/singerExpression";
import type { Expression, LyricLink } from "../../lib/singerLyrics";
import { scorePitchLabel } from "../../lib/scoreSequencer";
import type { ScoreNoteState } from "../../types";
import type { VocalCopy } from "./vocalCopy";

export type VocalLane = {
  notes: ScoreNoteState[];
  vocals: Vocals;
  labels: Map<string, LyricLink[]>;
  left: number;
  width: number;
  pixels: number;
  beatWidth: number;
  secondsPerTick: number;
  copy: VocalCopy;
};

type Segment = { note: ScoreNoteState; row: Expression; x: number; span: number; breaks: number[] };
type Gesture = { id: number; segment: Segment; point?: number; stroke: Point[]; preview?: Expression };
type Props = VocalLane & {
  control: Control;
  active?: string;
  commit: (row: Expression) => void;
};

const height = 90, padding = 9;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function VocalCurve({ notes, vocals, labels, active, control, copy, left, width, pixels, beatWidth, secondsPerTick, commit }: Props) {
  const [lo, hi] = control === "vibrato" ? [-100, 100] : expressionBounds[control];
  const y = (value: number) => padding + (hi - value) / (hi - lo) * (height - 2 * padding);
  const drag = useRef<Gesture>();
  const [preview, show] = useState<{ row: Expression; pitch: number; position: number; value: number }>();
  const segments = useMemo(() => {
    const rows = new Map(vocals.expression?.map(r => [r.noteId, r]));
    const silent = new Set(vocals.silentNoteIds);
    const visible: Segment[] = [];
    for (const note of notes) {
      const x = note.startTicks * pixels - left, span = note.durationTicks * pixels;
      if (x >= width - 64 || visible.length >= 256) break;
      if (x + span <= 0 || silent.has(note.id)) continue;
      const breaks = (labels.get(note.id) ?? []).map(l => l.position).filter(t => t > 0);
      visible.push({ note, x, span, breaks, row: rows.get(note.id) ?? { noteId: note.id } });
    }
    return visible;
  }, [notes, vocals, labels, left, width, pixels]);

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
  }, [segments, active, control, secondsPerTick]);

  function trace(e: PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (!current || current.id !== e.pointerId) return;
    const { segment: { row, x, span }, point } = current;
    const box = e.currentTarget.getBoundingClientRect();
    let position = Math.round(clamp((e.clientX - box.left - x) / span, 0, 1) * 10000);
    const fraction = clamp((e.clientY - box.top - padding) / (height - 2 * padding), 0, 1);
    const value = Math.round((hi - (hi - lo) * fraction) * 100) / 100;
    if (control === "vibrato") {
      current.preview = { ...row, vibrato: { ...(row.vibrato ?? defaultVibrato), delay: position, depthCents: Math.abs(value) } };
    } else {
      const old = row[control] ?? [];
      if (point !== undefined) {
        const moved = old.slice();
        position = clamp(position, (old[point - 1]?.[0] ?? -1) + 1, (old[point + 1]?.[0] ?? 10001) - 1);
        moved[point] = [position, value];
        current.preview = { ...row, [control]: moved };
      } else {
        const stroke = current.stroke.filter(([at]) => at !== position);
        stroke.push([position, value]);
        current.stroke = stroke.sort((a, b) => a[0] - b[0]);
        const points = paintCurve(old, current.stroke);
        if (points === old) return;
        current.preview = { ...row, [control]: points };
      }
    }
    show({ row: current.preview, pitch: current.segment.note.pitch, position, value });
  }

  function draw({ note, x, span, breaks, row: saved }: Segment) {
    const row = preview?.row.noteId === note.id ? preview.row : saved;
    const selected = (preview?.row.noteId ?? active) === note.id;
    const points = control === "vibrato" ? [] : row[control] ?? [];
    const px = (at: number) => x + span * at / 10000;
    const curve = [[0, points[0]?.[1] ?? 0], ...points, [10000, points[points.length - 1]?.[1] ?? 0]]
      .map(([at, v]) => px(at) + "," + y(v)).join(" ");
    const v = row.vibrato;
    let wave = "";
    if (v && (control === "pitchCents" || control === "vibrato")) {
      const a = Math.max(0, x), b = Math.min(x + span, width - 64);
      const count = Math.max(1, Math.ceil(b - a));
      let attack = 0, index = 0;
      wave = Array.from({ length: count + 1 }, (_, i) => {
        const screenX = a + i * (b - a) / count;
        const at = (screenX - x) / span * 10000;
        while (breaks[index] <= at) attack = breaks[index++];
        const value = curveAt(points, at) + vibratoAt(v, at, note.durationTicks * secondsPerTick, attack);
        return screenX + "," + y(value);
      }).join(" ");
    }
    return (
      <g key={note.id} data-vocal-note={note.id} data-current={selected}>
        <rect x={x} width={span} height={height} fill="currentColor" fillOpacity={selected ? 0.11 : 0.035} />
        <path d={`M${x} 0v${height} M${x + span} 0v${height}`} stroke="#475569" />
        {breaks.map(at => <path key={at} d={`M${px(at)} 0v${height}`} stroke="#eab54a" strokeOpacity=".6" strokeDasharray="3 4" />)}
        {points.length > 0 && <>
          <polygon points={`${x},${y(0)} ${curve} ${x + span},${y(0)}`} fill="currentColor" fillOpacity=".13" />
          <polyline points={curve} fill="none" stroke="currentColor" strokeWidth="2" />
        </>}
        {wave && <polyline points={wave} fill="none" stroke="#fbbf24" strokeWidth={control === "vibrato" ? 1.7 : 1.2} />}
        {control === "vibrato" && v && <>
          <path d={`M${px(v.delay)} 0v${height} M${px(v.delay)} ${y(v.depthCents)}H${x + span}`} stroke="currentColor" strokeDasharray="4 3" />
          <circle cx={px(v.delay)} cy={y(v.depthCents)} r="4" fill="currentColor" />
        </>}
        {points.map(([at, value], i) => (
          <circle key={i} data-point={i} cx={px(at)} cy={y(value)} r={points.length > 16 ? 2 : 3.5}
            fill="#0f172a" stroke="currentColor" strokeWidth={1.5}>
            <title>{at / 100}% · {value}</title>
          </circle>
        ))}
      </g>
    );
  }

  return (
    <div className="singer-curve">
      <div className="singer-axis" aria-hidden="true">
        {[hi, 0, lo].map(value => <span key={value} style={{ top: y(value) }}>{value > 0 ? "+" : ""}{value}</span>)}
      </div>
      <svg height={height} width="100%" aria-label={control === "vibrato" ? copy("vibratoHelp") : copy("offset")}
        style={{ backgroundSize: beatWidth + "px 100%", backgroundPositionX: -left }}
        onPointerDown={e => {
          if (drag.current || e.button !== 0) return;
          const target = e.target as SVGElement;
          const id = target.closest("g")?.getAttribute("data-vocal-note");
          const segment = segments.find(s => s.note.id === id);
          if (!segment) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, segment, stroke: [],
            point: target.dataset.point === undefined ? undefined : Number(target.dataset.point) };
          trace(e);
        }}
        onPointerMove={trace}
        onPointerUp={e => {
          if (drag.current?.id !== e.pointerId) return;
          trace(e);
          const next = drag.current.preview;
          cancel();
          if (next) commit(next);
        }}
        onPointerCancel={e => { if (drag.current?.id === e.pointerId) cancel(); }}
        onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) cancel(); }}
        onContextMenu={e => {
          const target = e.target as SVGElement;
          if (control === "vibrato" || target.dataset.point === undefined) return;
          e.preventDefault();
          const row = segments.find(s => s.note.id === target.closest("g")?.getAttribute("data-vocal-note"))?.row;
          if (!row) return;
          const next = { ...row };
          const remaining = row[control]?.filter((_, i) => i !== Number(target.dataset.point));
          if (remaining?.length) next[control] = remaining;
          else delete next[control];
          commit(next);
        }}>
        <line x2="100%" y1={y(0)} y2={y(0)} stroke="#94a3b8" strokeDasharray="5 4" />
        {segments.map(draw)}
      </svg>
      {preview && <output>{scorePitchLabel(preview.pitch)} · {preview.position / 100}% · {control === "vibrato" ? Math.abs(preview.value) : preview.value}</output>}
    </div>
  );
}
