import { AudioWaveform, ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { useId, type ReactNode } from "react";
import { expressionBounds } from "../../lib/singer";
import { defaultVibrato, paintCurve, type Control } from "../../lib/singerExpression";
import type { Expression } from "../../lib/singerLyrics";
import { scorePitchLabel } from "../../lib/scoreSequencer";
import { usePerformanceEditorState } from "./PerformanceEditorState";
import { VocalCurve, type VocalLane } from "./VocalCurve";

const colors = {
  pitchCents: "#5eead4", dynamicsDb: "#7dd3fc", vibrato: "#fbbf24", breathiness: "#c4b5fd", tension: "#f9a8d4",
};

type Props = VocalLane & {
  header: ReactNode;
  children: ReactNode;
  trackId: string;
  noteId?: string;
  controls?: string[];
  disabled: boolean;
  save: (row: Expression, control: Control) => void;
};

export function VocalExpression({ header, children, trackId, noteId, controls, disabled, save, ...lane }: Props) {
  const { copy, notes, vocals } = lane;
  const [preferred, choose] = usePerformanceEditorState<Control>(`device:${trackId}`, "expressionControl", "pitchCents");
  const [expanded, toggle] = usePerformanceEditorState(`device:${trackId}`, "expressionOpen", !!vocals.expression?.length);
  const available = (Object.keys(colors) as Control[]).filter(k => !controls || controls.includes(k));
  const control = available.includes(preferred) ? preferred : available[0];
  const open = expanded && !disabled && !!control && !!notes.length;
  const active = notes.find(n => n.id === noteId) ?? notes.find(n => !vocals.silentNoteIds?.includes(n.id));
  const row = active && (vocals.expression?.find(e => e.noteId === active.id) ?? { noteId: active.id });
  const id = useId();
  const commit = (next: Expression) => save(next, control);
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <>
      <div className="singer-row singer-lane-tools">
        {header}
        {!!notes.length && !!available.length && <>
          <button className="singer-expression-toggle" aria-expanded={open} aria-controls={id} disabled={disabled}
            onClick={() => toggle(!open)}>
            <AudioWaveform size={15} aria-hidden="true" />{copy("expression")}<Arrow size={14} aria-hidden="true" />
          </button>
          <div className="singer-parameters" role="group" aria-label={copy("expression")}>
            {available.map(key => (
              <button key={key} disabled={disabled} aria-pressed={open && key === control} aria-controls={id}
                onClick={() => { choose(key); toggle(true); }}>
                <span style={{ backgroundColor: colors[key] }} />{copy(key)}
              </button>
            ))}
          </div>
        </>}
      </div>
      {children}
      {open && <section className="singer-expression" id={id} aria-label={copy("expression")} style={{ color: colors[control] }}>
        <VocalCurve {...lane} active={active?.id} control={control} commit={commit} />
        {row && active && !vocals.silentNoteIds?.includes(active.id) &&
          <div className="singer-row singer-values">
            <strong style={{ color: colors[control] }}>{scorePitchLabel(active.pitch)}</strong>
            <Values key={JSON.stringify([row.noteId, control, row[control]])} row={row} control={control} copy={copy} commit={commit} />
            <button className="singer-reset" disabled={!row[control]} onClick={() => {
              const next = { ...row };
              delete next[control];
              commit(next);
            }}><RotateCcw size={12} aria-hidden="true" />{copy("reset")}</button>
            <span className="singer-curve-hint">{copy(control === "vibrato" ? "vibratoHelp" : "curveHelp")}</span>
          </div>}
      </section>}
    </>
  );
}

function Values({ row, control, copy, commit }: {
  row: Expression; control: Control; copy: VocalLane["copy"]; commit: (next: Expression) => void;
}) {
  if (control === "vibrato") {
    const v = row.vibrato ?? defaultVibrato;
    return (
      <form onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        commit({ ...row, vibrato: { delay: Math.round(Number(data.get("delay")) * 100),
          depthCents: Number(data.get("depth")), rateHz: Number(data.get("rate")) } });
      }}>
        <label>{copy("delay")} <input name="delay" required type="number" min={0} max={100} step={0.01} defaultValue={v.delay / 100} /></label>
        <label>{copy("rate")} <input name="rate" required type="number" min={3} max={9} step="any" defaultValue={v.rateHz} /></label>
        <label>{copy("depth")} <input name="depth" required type="number" min={0} max={100} step="any" defaultValue={v.depthCents} /></label>
        <button className="singer-action" aria-label={copy("applyVibrato")}>{copy("accept")}</button>
      </form>
    );
  }
  const [lo, hi] = expressionBounds[control];
  const points = row[control] ?? [];
  return (
    <form onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const at = Math.round(Number(data.get("at")) * 100);
      const next = paintCurve(points, [[at, Number(data.get("value"))]]);
      if (next !== points) commit({ ...row, [control]: next });
    }}>
      <label>{copy("atPercent")} <input name="at" required type="number" min={0} max={100} step={0.01} defaultValue={50} /></label>
      <label>{copy(control)} <input name="value" required type="number" min={lo} max={hi} step="any" defaultValue={0} /></label>
      <button className="singer-action" disabled={points.length >= 64}>{copy("point")}</button>
    </form>
  );
}
