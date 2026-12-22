import { AudioWaveform, ChevronUp, ChevronRight, RotateCcw, Spline } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  expressionValue,
  layerValue,
  partLayer,
  projectExpression,
  resetExpressionPart,
  writeExpressionPart,
} from "../../lib/singerExpressionLayers";
import { expressionBounds, type Vocals } from "../../lib/singer";
import {
  defaultVibrato,
  expressionSpans,
  putPoint,
  simplifyCurve,
  withCurve,
  type Control,
  type Point,
} from "../../lib/singerExpression";
import type { Expression } from "../../lib/singerLyrics";
import { scorePitchLabel } from "../../lib/scoreSequencer";
import { usePerformanceEditorState } from "./PerformanceEditorState";
import { supportFor, type ExpressionParts } from "../../lib/singerExpressionCapabilities";
import { VocalCurve, type VocalLane } from "./VocalCurve";

const colors = {
  pitchCents: "#5eead4",
  dynamicsDb: "#7dd3fc",
  vibrato: "#fbbf24",
  breathiness: "#c4b5fd",
  tension: "#f9a8d4",
};

type Props = VocalLane & {
  header: ReactNode;
  children: ReactNode;
  trackId: string;
  noteId?: string;
  selected?: string[];
  controls?: string[];
  layout?: ExpressionParts;
  saveVocals?: (next: Vocals) => boolean;
  disabled: boolean;
  selectNote: (id: string) => void;
  save: (row: Expression, control: Control, noteIds?: string[]) => void;
};

export function VocalExpression({
  header,
  children,
  trackId,
  noteId,
  selected,
  controls,
  layout,
  disabled,
  saveVocals,
  save,
  selectNote,
  ...lane
}: Props) {
  const { copy, notes, vocals: original, roll, secondsPerTick } = lane;
  const [fallback, setFallback] = useState("");
  const [compare, showParent] = useState(true);
  const [overlap, setOverlap] = useState(false);
  const owner = (original.expressionOverrides ?? original.harmonyEdits)?.lineupId;
  const mismatch = owner && layout && layout.lineupId !== owner;
  const target = !mismatch ? layout?.parts.find((p) => p.partId === (roll.target ?? fallback)) : undefined;
  const layer = target && partLayer(original, target.partId);
  const vocals = useMemo(
    () => (target ? projectExpression(original, layer, notes, selected ?? []) : original),
    [target, original, layer, notes, selected],
  );
  function partName(part: ExpressionParts["parts"][number]) {
    const name = part.label ?? (part.ordinal ? copy("part") + " " + (part.ordinal + 1) : copy("melody"));
    return name + " · " + [...new Set(part.slots.map((s) => s.bank))].join(" + ") + " ×" + part.slots.length;
  }
  const [preferred, choose] = usePerformanceEditorState<Control>(
    `device:${trackId}`,
    "expressionControl",
    "pitchCents",
  );
  const [phraseMode, setPhraseMode] = usePerformanceEditorState(`device:${trackId}`, "phraseExpression", false);
  const { editing, toggle } = roll;
  const parts = useMemo(() => (target ? [target] : layout?.parts), [target, layout]);
  const targeting = !!layout && !!saveVocals && (layout.parts.length > 1 || !!original.expressionOverrides || !!target);
  function support(key: Control) {
    if (!parts) return;
    const state = supportFor(parts, key);
    const { status, total, supported } = state;
    const count = status === "unknown" ? "?" : supported + "/" + total;
    const message =
      status === "none"
        ? copy("noSupport")
        : status === "unknown"
          ? copy("unknownSupport")
          : copy("partialSupport") + " " + count;
    const detail = state.groups.map(
      ({ part, bank, symbol, count }) =>
        symbol +
        " " +
        (part.label ?? (part.ordinal ? copy("part") + " " + (part.ordinal + 1) : copy("melody"))) +
        " · " +
        bank +
        " ×" +
        count,
    );
    return { status, count, message, detail };
  }
  const available = useMemo(
    () =>
      (Object.keys(colors) as Control[]).filter((k) =>
        parts
          ? supportFor(layout!.parts, k).status !== "none" ||
            !!original.expressionOverrides?.layers.some(
              (l) => l.notes?.some((n) => n.controls[k]) || l.phrases?.some((p) => p.control === k),
            ) ||
            vocals.expression?.some((e) => e[k]) ||
            vocals.phraseExpression?.some((e) => e.control === k)
          : !controls || controls.includes(k),
      ),
    [controls, parts, vocals, original, layout],
  );
  const control = available.includes(preferred) ? preferred : available[0];
  const info = control && support(control);
  const inactive = info?.status === "none";
  const open = editing && !disabled && !!control && !!notes.length;
  useLayoutEffect(() => {
    if (editing && !open) toggle(false);
  }, [editing, open, toggle]);
  const spans = useMemo(
    () =>
      open && control !== "vibrato"
        ? expressionSpans(notes, vocals, control, selected ?? [], secondsPerTick)
        : undefined,
    [open, notes, vocals, control, selected, secondsPerTick],
  );
  const active = useMemo(() => {
    const silent = new Set(vocals.silentNoteIds);
    return (
      notes.find((n) => n.id === noteId && !silent.has(n.id)) ??
      notes.find((n) => selected?.includes(n.id) && !silent.has(n.id)) ??
      notes.find((n) => !silent.has(n.id))
    );
  }, [notes, vocals.silentNoteIds, noteId, selected]);
  const span = active && spans?.get(active.id);
  const phrase = phraseMode ? span : undefined;
  const combined =
    control !== "vibrato" &&
    span &&
    (phrase ? vocals.expression?.some((e) => e[control] && spans?.get(e.noteId) === phrase) : span.row[control]);
  const hint = control === "vibrato" ? "vibratoHelp" : combined ? "combinedHelp" : phrase ? "phraseHelp" : "curveHelp";
  const row =
    phrase?.row ?? (active && (vocals.expression?.find((e) => e.noteId === active.id) ?? { noteId: active.id }));
  const id = useId();
  const [picked, pick] = useState<Point>();
  const index = picked && row && control !== "vibrato" ? row[control]?.indexOf(picked) : undefined;
  const point = index !== undefined && index >= 0 ? index : undefined;
  const local = row && layerValue(layer, control, row.noteId, !!phrase);
  function write(partId: string, next: Expression, value: ReturnType<typeof expressionValue>) {
    if (!layout || !saveVocals) return;
    pick(undefined);
    setOverlap(false);
    let edited: Vocals;
    try {
      edited = writeExpressionPart(original, layout.lineupId, partId, control, next.noteId, phrase?.noteIds, value);
    } catch (e) {
      if (e instanceof Error && e.message === "overlapping_expression") return setOverlap(true);
      throw e;
    }
    if (saveVocals(edited) && !phrase) selectNote(next.noteId);
  }
  const commit = (next: Expression) => {
    if (target) return write(target.partId, next, expressionValue(next, control) ?? { mode: "off" });
    pick(undefined);
    if (phrase) save(next, control, phrase.noteIds);
    else save(next, control);
  };
  const Arrow = open ? ChevronUp : ChevronRight;
  return (
    <>
      <div className="singer-row singer-lane-tools">
        {header}
        {!!notes.length && !!available.length && (
          <>
            <button
              className="singer-expression-toggle"
              aria-expanded={open}
              aria-controls={id}
              disabled={disabled}
              onClick={() => toggle(!open)}
            >
              <AudioWaveform size={15} aria-hidden="true" />
              {copy("expression")}
              <Arrow size={14} aria-hidden="true" />
            </button>
            <div className="singer-parameters" role="group" aria-label={copy("expression")}>
              {available.map((key) => {
                const hint = support(key);
                return (
                  <button
                    key={key}
                    title={hint?.detail.join("\n")}
                    disabled={disabled}
                    aria-pressed={open && key === control}
                    aria-controls={id}
                    onClick={() => {
                      choose(key);
                      toggle(true);
                    }}
                  >
                    <span style={{ backgroundColor: colors[key] }} />
                    {copy(key)}
                    {hint && hint.status !== "full" && <small>{hint.count}</small>}
                  </button>
                );
              })}
            </div>
            {open && control !== "vibrato" && (
              <div className="singer-scope" role="group" aria-label={copy("scope")}>
                <button
                  aria-pressed={!phraseMode}
                  onClick={() => {
                    pick(undefined);
                    setPhraseMode(false);
                  }}
                >
                  {copy("singleNote")}
                </button>
                <button
                  aria-pressed={phraseMode}
                  title={copy("phraseRange")}
                  disabled={!span}
                  onClick={() => {
                    pick(undefined);
                    setPhraseMode(true);
                  }}
                >
                  {copy("wholePhrase") + (span ? " · " + span.count : "")}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {children}
      {open && (
        <section
          className="singer-expression"
          id={id}
          aria-label={copy("expression")}
          style={{ color: colors[control] }}
        >
          {mismatch && <div className="text-amber-200">{copy("remapExpression")}</div>}
          {targeting && !mismatch && row && (
            <div className="singer-row singer-values">
              <label>
                {copy("expressionTarget")}{" "}
                <select
                  value={target?.partId ?? ""}
                  style={{ color: target?.color ?? "#99f6e4" }}
                  onChange={(e) => {
                    pick(undefined);
                    setOverlap(false);
                    (roll.setTarget ?? setFallback)(e.target.value);
                  }}
                >
                  <option value="">{copy("allSingers")}</option>
                  {layout.parts.map((p) => (
                    <option key={p.partId} value={p.partId}>
                      {partName(p)}
                    </option>
                  ))}
                </select>
              </label>
              {target && (
                <>
                  <div className="singer-scope" role="group" aria-label={copy("editExpression")}>
                    <button
                      aria-pressed={!local}
                      disabled={!local}
                      onClick={() => write(target.partId, row, undefined)}
                    >
                      {copy("inherited")}
                    </button>
                    <button
                      aria-pressed={local?.mode === "override"}
                      disabled={inactive || local?.mode === "override"}
                      onClick={() => write(target.partId, row, expressionValue(row, control, true))}
                    >
                      {copy("overrideCurve")}
                    </button>
                    <button
                      aria-pressed={local?.mode === "off"}
                      disabled={inactive || local?.mode === "off"}
                      onClick={() => write(target.partId, row, { mode: "off" })}
                    >
                      {copy("offCurve")}
                    </button>
                  </div>
                  <label>
                    <input type="checkbox" checked={compare} onChange={(e) => showParent(e.target.checked)} />{" "}
                    {copy("showParent")}
                  </label>
                </>
              )}
              {layout.parts.some((p) => p !== target) && (
                <select
                  aria-label={copy("copyCurve")}
                  disabled={!row[control] && !local}
                  value=""
                  onChange={(e) => {
                    const id = e.target.value;
                    if (id && window.confirm(copy("replaceCurve")))
                      write(id, row, local ?? expressionValue(row, control));
                  }}
                >
                  <option value="">{copy("copyCurve")}</option>
                  {layout.parts
                    .filter((p) => p !== target)
                    .map((p) => (
                      <option key={p.partId} value={p.partId}>
                        {partName(p)}
                      </option>
                    ))}
                </select>
              )}
              {target && layer && (
                <button
                  className="singer-reset"
                  onClick={() => {
                    if (window.confirm(copy("resetLayerConfirm")))
                      saveVocals(resetExpressionPart(original, target.partId));
                  }}
                >
                  {copy("resetLayer")}
                </button>
              )}
              {overlap && <span role="alert">{copy("overlapCurve")}</span>}
            </div>
          )}
          {info && info.status !== "full" && (
            <details key={target?.partId ?? ""} className="text-amber-200">
              <summary>
                {copy(control)} · {info.message}
              </summary>
              {info.detail.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </details>
          )}
          {roll.layer &&
            createPortal(
              <VocalCurve
                key={target?.partId ?? ""}
                {...lane}
                vocals={vocals}
                inactive={inactive}
                inherited={!!target}
                overrides={layer}
                parent={target && compare ? original : undefined}
                colors={inactive ? { ...colors, [control]: "#94a3b8" } : colors}
                available={available}
                active={active?.id}
                control={control}
                commit={inactive ? () => {} : commit}
                spans={spans}
                phrase={phrase}
                picked={point === undefined ? undefined : picked}
                pick={(note, anchor) => {
                  if (!phrase || !phrase.noteIds.includes(note)) selectNote(note);
                  pick(anchor);
                }}
              />,
              roll.layer,
            )}
          {row && active && (
            <div className="singer-row singer-values">
              <strong style={{ color: colors[control] }}>
                {phrase ? copy("wholePhrase") : scorePitchLabel(active.pitch)}
              </strong>
              {!inactive && (
                <Values
                  key={JSON.stringify([target?.partId, row.noteId, !!phrase, control, row[control], point])}
                  row={row}
                  control={control}
                  copy={copy}
                  commit={commit}
                  index={point}
                  clear={() => pick(undefined)}
                />
              )}
              {!target && (
                <button
                  className="singer-reset"
                  disabled={!row[control]}
                  onClick={() => {
                    const next = control === "vibrato" ? { ...row } : withCurve(row, control, []);
                    if (control === "vibrato") delete next.vibrato;
                    commit(next);
                  }}
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  {copy(phrase ? "resetPhrase" : "reset")}
                </button>
              )}
              <span className="singer-curve-hint">{copy(hint)}</span>
            </div>
          )}
        </section>
      )}
    </>
  );
}

function Values({
  row,
  control,
  copy,
  commit,
  index,
  clear,
}: {
  row: Expression;
  control: Control;
  copy: VocalLane["copy"];
  commit: (next: Expression) => void;
  index?: number;
  clear: () => void;
}) {
  if (control === "vibrato") {
    const v = row.vibrato ?? defaultVibrato;
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          commit({
            ...row,
            vibrato: {
              delay: Math.round(Number(data.get("delay")) * 100),
              depthCents: Number(data.get("depth")),
              rateHz: Number(data.get("rate")),
            },
          });
        }}
      >
        <label>
          {copy("delay")}{" "}
          <input name="delay" required type="number" min={0} max={100} step={0.01} defaultValue={v.delay / 100} />
        </label>
        <label>
          {copy("rate")} <input name="rate" required type="number" min={3} max={9} step="any" defaultValue={v.rateHz} />
        </label>
        <label>
          {copy("depth")}{" "}
          <input name="depth" required type="number" min={0} max={100} step="any" defaultValue={v.depthCents} />
        </label>
        <button className="singer-action" aria-label={copy("applyVibrato")}>
          {copy("accept")}
        </button>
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
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const at = Math.round(Number(data.get("at")) * 100);
        const next = putPoint(points, [at, Number(data.get("value"))], index);
        if (next !== points) commit(withCurve(row, control, next));
        else clear();
      }}
    >
      <label>
        {copy("atPercent")}{" "}
        <input
          name="at"
          required
          type="number"
          min={min / 100}
          max={max / 100}
          step={0.01}
          defaultValue={anchor ? anchor[0] / 100 : 50}
        />
      </label>
      <label>
        {copy(control)}{" "}
        <input name="value" required type="number" min={lo} max={hi} step="any" defaultValue={anchor?.[1] ?? 0} />
      </label>
      <button className="singer-action" disabled={!anchor && points.length >= 64}>
        {copy(anchor ? "updatePoint" : "point")}
      </button>
      {anchor && (
        <>
          <button
            type="button"
            onClick={() =>
              commit(
                withCurve(
                  row,
                  control,
                  points.filter((p) => p !== anchor),
                ),
              )
            }
          >
            {copy("removePoint")}
          </button>
          <button type="button" onClick={clear}>
            {copy("cancel")}
          </button>
        </>
      )}
      {simplified && (
        <button className="singer-simplify" type="button" onClick={() => commit(withCurve(row, control, simplified))}>
          <Spline size={14} aria-hidden="true" />
          {copy("simplify")} · {points.length} → {simplified.length}
        </button>
      )}
    </form>
  );
}
