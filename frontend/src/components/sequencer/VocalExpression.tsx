import { AudioWaveform, ChevronUp, ChevronRight, RotateCcw, Spline } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { expressionBounds } from "../../lib/singer";
import { defaultVibrato, expressionSpans, putPoint, simplifyCurve, withCurve, type Control, type Point } from "../../lib/singerExpression";
import type { Expression } from "../../lib/singerLyrics";
import { scorePitchLabel } from "../../lib/scoreSequencer";
import { usePerformanceEditorState } from "./PerformanceEditorState";
import { supportFor, type ExpressionParts } from "../../lib/singerExpressionCapabilities";
import { VocalCurve, type VocalLane } from "./VocalCurve";

const colors = {
  pitchCents: "#5eead4", dynamicsDb: "#7dd3fc", vibrato: "#fbbf24", breathiness: "#c4b5fd", tension: "#f9a8d4",
};

type Props = VocalLane & {
  header: ReactNode;
  children: ReactNode;
  trackId: string;
  noteId?: string;
  selected?: string[];
  controls?: string[];
  layout?: ExpressionParts;
  disabled: boolean;
  selectNote: (id: string) => void;
  save: (row: Expression, control: Control, noteIds?: string[]) => void;
};

export function VocalExpression({ header, children, trackId, noteId, selected, controls, layout, disabled, save, selectNote, ...lane }: Props) {
  const { copy, notes, vocals, roll, secondsPerTick } = lane;
  const [preferred, choose] = usePerformanceEditorState<Control>(`device:${trackId}`, "expressionControl", "pitchCents");
  const [phraseMode, setPhraseMode] = usePerformanceEditorState(`device:${trackId}`, "phraseExpression", false);
  const { editing, toggle } = roll;
  const parts = layout?.parts;
  function support(key: Control) {
    if (!parts) return;
    const state = supportFor(parts, key);
    const { status, total, supported } = state;
    const count = status === "unknown" ? "?" : supported + "/" + total;
    const message = status === "none" ? copy("noSupport") : status === "unknown" ? copy("unknownSupport")
      : copy("partialSupport") + " " + count;
    const detail = state.groups.map(({part, bank, symbol, count}) =>
      symbol + " " + (part.label ?? (part.ordinal ? copy("part") + " " + (part.ordinal + 1) : copy("melody"))) + " · " + bank + " ×" + count);
    return {status, count, message, detail};
  }
  const available = useMemo(() => (Object.keys(colors) as Control[]).filter(k => parts
    ? supportFor(parts, k).status !== "none" || vocals.expression?.some(e => e[k]) || vocals.phraseExpression?.some(e => e.control === k)
    : !controls || controls.includes(k)), [controls, parts, vocals]);
  const control = available.includes(preferred) ? preferred : available[0];
  const info = control && support(control);
  const inactive = info?.status === "none";
  const open = editing && !disabled && !!control && !!notes.length;
  useLayoutEffect(() => {
    if (editing && !open) toggle(false);
  }, [editing, open, toggle]);
  const spans = useMemo(() => open && control !== "vibrato"
    ? expressionSpans(notes, vocals, control, selected ?? [], secondsPerTick) : undefined,
    [open, notes, vocals, control, selected, secondsPerTick]);
  const active = useMemo(() => {
    const silent = new Set(vocals.silentNoteIds);
    return notes.find(n => n.id === noteId && !silent.has(n.id)) ??
      notes.find(n => selected?.includes(n.id) && !silent.has(n.id)) ?? notes.find(n => !silent.has(n.id));
  }, [notes, vocals.silentNoteIds, noteId, selected]);
  const span = active && spans?.get(active.id);
  const phrase = phraseMode ? span : undefined;
  const combined = control !== "vibrato" && span && (phrase
    ? vocals.expression?.some(e => e[control] && spans?.get(e.noteId) === phrase)
    : span.row[control]);
  const hint = control === "vibrato" ? "vibratoHelp" : combined ? "combinedHelp" : phrase ? "phraseHelp" : "curveHelp";
  const row = phrase?.row ?? (active && (vocals.expression?.find(e => e.noteId === active.id) ?? { noteId: active.id }));
  const id = useId();
  const [picked, pick] = useState<Point>();
  const index = picked && row && control !== "vibrato" ? row[control]?.indexOf(picked) : undefined;
  const point = index !== undefined && index >= 0 ? index : undefined;
  const commit = (next: Expression) => {
    pick(undefined);
    if (phrase) save(next, control, phrase.noteIds);
    else save(next, control);
  };
  const Arrow = open ? ChevronUp : ChevronRight;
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
            {available.map(key => {
              const hint = support(key);
              return (
              <button key={key} title={hint?.detail.join("\n")} disabled={disabled} aria-pressed={open && key === control} aria-controls={id}
                onClick={() => { choose(key); toggle(true); }}>
                <span style={{ backgroundColor: colors[key] }} />{copy(key)}{hint && hint.status !== "full" && <small>{hint.count}</small>}
              </button>
            );})}
          </div>
          {open && control !== "vibrato" && <div className="singer-scope" role="group" aria-label={copy("scope")}>
            <button aria-pressed={!phraseMode} onClick={() => { pick(undefined); setPhraseMode(false); }}>{copy("singleNote")}</button>
            <button aria-pressed={phraseMode} title={copy("phraseRange")} disabled={!span} onClick={() => { pick(undefined); setPhraseMode(true); }}>
              {copy("wholePhrase") + (span ? " · " + span.count : "")}
            </button>
          </div>}
        </>}
      </div>
      {children}
      {open && <section className="singer-expression" id={id} aria-label={copy("expression")} style={{ color: colors[control] }}>
        {info && info.status !== "full" && <details className="text-amber-200">
          <summary>{copy(control)} · {info.message}</summary>
          {info.detail.map((line, i) => <div key={i}>{line}</div>)}
        </details>}
        {roll.layer && createPortal(
          <VocalCurve {...lane} colors={inactive ? {...colors,[control]:"#94a3b8"} : colors} available={available} active={active?.id} control={control} commit={inactive ? () => {} : commit} spans={spans} phrase={phrase}
            picked={point === undefined ? undefined : picked} pick={(note, anchor) => {
              if (!phrase || !phrase.noteIds.includes(note)) selectNote(note);
              pick(anchor);
            }} />,
          roll.layer,
        )}
        {row && active &&
          <div className="singer-row singer-values">
            <strong style={{ color: colors[control] }}>{phrase ? copy("wholePhrase") : scorePitchLabel(active.pitch)}</strong>
            {!inactive && <Values key={JSON.stringify([row.noteId, !!phrase, control, row[control], point])} row={row} control={control}
              copy={copy} commit={commit} index={point} clear={() => pick(undefined)} />}
            <button className="singer-reset" disabled={!row[control]} onClick={() => {
              const next = control === "vibrato" ? { ...row } : withCurve(row, control, []);
              if (control === "vibrato") delete next.vibrato;
              commit(next);
            }}><RotateCcw size={12} aria-hidden="true" />{copy(phrase ? "resetPhrase" : "reset")}</button>
            <span className="singer-curve-hint">{copy(hint)}</span>
          </div>}
      </section>}
    </>
  );
}

function Values({ row, control, copy, commit, index, clear }: {
  row: Expression; control: Control; copy: VocalLane["copy"]; commit: (next: Expression) => void;
  index?: number; clear: () => void;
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
  const anchor = index === undefined ? undefined : points[index];
  const min = index === undefined ? 0 : (points[index - 1]?.[0] ?? -1) + 1;
  const max = index === undefined ? 10000 : (points[index + 1]?.[0] ?? 10001) - 1;
  const simplified = points.length > 8 ? simplifyCurve(points, control) : undefined;
  return (
    <form onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const at = Math.round(Number(data.get("at")) * 100);
      const next = putPoint(points, [at, Number(data.get("value"))], index);
      if (next !== points) commit(withCurve(row, control, next));
      else clear();
    }}>
      <label>{copy("atPercent")} <input name="at" required type="number" min={min / 100} max={max / 100}
        step={0.01} defaultValue={anchor ? anchor[0] / 100 : 50} /></label>
      <label>{copy(control)} <input name="value" required type="number" min={lo} max={hi} step="any" defaultValue={anchor?.[1] ?? 0} /></label>
      <button className="singer-action" disabled={!anchor && points.length >= 64}>{copy(anchor ? "updatePoint" : "point")}</button>
      {anchor && <>
        <button type="button" onClick={() => commit(withCurve(row, control, points.filter(p => p !== anchor)))}>{copy("removePoint")}</button>
        <button type="button" onClick={clear}>{copy("cancel")}</button>
      </>}
      {simplified && <button className="singer-simplify" type="button" onClick={() => commit(withCurve(row, control, simplified))}>
        <Spline size={14} aria-hidden="true" />{copy("simplify")} · {points.length} → {simplified.length}
      </button>}
    </form>
  );
}
