import { useEffect, useRef, useState, type PointerEvent } from "react";
import { BreakpointEditor, Breakpoint, svgPoint, useBreakpointSurface } from "./BreakpointEditor";
import type { GenNodeConfig as Config, GenXYPoint as Point } from "../lib/genNodeConfig";
import {
  breakpoints,
  clamp,
  curveSamples,
  fit,
  invalidPoints,
  last,
  replaceStroke,
  withPoints
} from "../lib/genDrawing";
import type { GenText } from "../lib/genLabels";

export function NumberField({
  label,
  value,
  onChange,
  disabled = false,
  step = "any"
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  step?: string;
}) {
  // An intermediate prefix (4, 45, 450) may still be left of the previous
  // breakpoint while the user types a valid position such as 4500.
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label>
      {label}
      <input
        type="number"
        step={step}
        disabled={disabled}
        value={text}
        onBlur={() => setText(String(value))}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        onChange={(e) => {
          setText(e.target.value);
          if (Number.isFinite(e.target.valueAsNumber)) onChange(e.target.valueAsNumber);
        }}
      />
    </label>
  );
}
export type PlotProps = {
  draft: Config;
  change: (c: Config) => void;
  t: GenText;
  selected: number;
  select: (i: number) => void;
  height: number;
};
type Tool = "point" | "draw" | "jump";
type Gesture = {
  id: number;
  index: number;
  base: Point[];
  stroke: Point[];
  low: number;
  high: number;
  end: number;
  pending: Point[] | null;
};
export function GenCurve({ draft: c, change, t, selected, select, height }: PlotProps) {
  const { svgRef, width } = useBreakpointSurface();
  const [tool, setTool] = useState<Tool>("point");
  const [unit, setUnit] = useState(false),
    [range, setRange] = useState("auto");
  const [min, setMin] = useState(-1),
    [max, setMax] = useState(1);
  const [div, setDiv] = useState(0),
    [interval, setInterval] = useState(0);
  const [limit, setLimit] = useState(false),
    [cursor, setCursor] = useState<Point | null>(null);
  const drag = useRef<Gesture | null>(null);
  const [temp, setTemp] = useState<Point[] | null>(null);
  const n = c.routineNumber,
    step = n === 17,
    p = temp ?? breakpoints(c),
    i = clamp(selected, 0, p.length - 1);
  const total = last(p).x,
    end = drag.current?.end ?? Math.max(1, c.tableSize, total);
  const valid = !invalidPoints(n, p, c.tableSize),
    values = p.map((v) => v.y);
  const low =
    drag.current?.low ??
    (range === "auto" ? Math.min(0, ...values) : range === "custom" ? min : range === "bi" ? -1 : 0);
  const high = drag.current?.high ?? (range === "auto" ? Math.max(1, ...values) : range === "custom" ? max : 1);
  const w = Math.max(1, width - 76),
    h = height - 50;
  const X = (x: number) => 50 + (x / end) * w,
    Y = (y: number) => 18 + ((high - y) / (high - low)) * h;
  const fmt = (v: number) => Number(v.toPrecision(5));
  const display = (x: number) => (unit ? (x / Math.max(1, c.tableSize)) * 100 : x);
  const removable = (k: number) => k > 0 && (step || k < p.length - 1);
  function commit(next: Point[]) {
    if (next.length > 256) {
      setLimit(true);
      return;
    }
    if (invalidPoints(n, next, c.tableSize)) return;
    setLimit(false);
    change(withPoints(c, next));
  }
  function remove(k: number) {
    if (removable(k)) {
      commit(p.filter((_, j) => k !== j));
      select(k - 1);
    }
  }
  function update(k: number, v: Point) {
    const next = p.slice();
    next[k] = v;
    commit(next);
  }
  function locate(e: PointerEvent<SVGSVGElement>) {
    const pos = svgPoint(e.currentTarget, e, width, height);
    if (!pos) return null;
    let x = ((pos.x - 50) / w) * end,
      y = high - ((pos.y - 18) / h) * (high - low);
    if (!e.shiftKey) {
      if (div && c.tableSize) x = (Math.round((x * div) / c.tableSize) * c.tableSize) / div;
      if (interval) y = Math.round(y / interval) * interval;
    }
    return {
      x: clamp(n === 8 ? +x.toFixed(5) : Math.round(x), 0, step ? c.tableSize - 1 : end),
      y: clamp(+y.toPrecision(7), low, high)
    };
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (!valid || !c.tableSize || e.button !== 0 || drag.current) return;
    const v = locate(e);
    if (!v) return;
    const next = p.slice();
    let k = Number((e.target as Element).getAttribute("data-point") ?? -1);
    if (tool === "draw") {
      k = -1;
    } else if (tool === "jump") {
      const j = p.findIndex((a) => a.x >= v.x);
      if (j <= 0 || p.length + 2 > 256) {
        setLimit(p.length + 2 > 256);
        return;
      }
      const a = p[j - 1],
        b = p[j];
      next.splice(j, 0, { x: v.x, y: a.y + ((b.y - a.y) * (v.x - a.x)) / (b.x - a.x) }, v);
      k = j + 1;
    } else if (k < 0) {
      const existing = p.findIndex((a) => a.x === v.x);
      if (existing >= 0) {
        select(existing);
        return;
      }
      if (p.length >= 256) {
        setLimit(true);
        return;
      }
      k = p.findIndex((a) => a.x > v.x);
      if (k < 0) k = p.length;
      next.splice(k, 0, v);
    }
    // Keep native double-clicks on the handle, including after pointer capture.
    const target = e.target as Element;
    const capture = tool === "point" && target.hasAttribute("data-point") ? target : e.currentTarget;
    capture.setPointerCapture(e.pointerId);
    if (k >= 0) select(k);
    const pending = tool === "draw" ? replaceStroke(p, [v], step, (high - low) / h) : next;
    drag.current = { id: e.pointerId, index: k, base: next, stroke: [v], low, high, end, pending };
    setLimit(!pending);
    setTemp(pending);
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    const v = locate(e);
    setCursor(v);
    const g = drag.current;
    if (!v || !g || g.id !== e.pointerId) return;
    const k = g.index;
    if (k < 0) {
      // Bound the stroke by screen resolution, retaining the most recent sample in each column.
      const column = (a: Point) => Math.round((a.x / end) * w);
      if (column(last(g.stroke)) === column(v)) g.stroke[g.stroke.length - 1] = v;
      else g.stroke.push(v);
      if (g.stroke.length > 4096) g.stroke = g.stroke.filter((_, j) => j % 2 === 0);
      g.pending = replaceStroke(g.base, g.stroke, step, (high - low) / h);
      setLimit(!g.pending);
    } else {
      const base = g.base,
        delta = n === 7 ? 0 : n === 8 ? 0.00001 : 1;
      const x =
        tool === "jump" || !k || (!step && k === base.length - 1)
          ? base[k].x
          : clamp(v.x, base[k - 1].x + delta, base[k + 1] ? base[k + 1].x - delta : c.tableSize - 1);
      g.pending = base.map((a, j) => (j === k ? { x, y: v.y } : a));
    }
    setTemp(g.pending);
  }
  function finish(cancel: boolean) {
    const g = drag.current;
    drag.current = null;
    setTemp(null);
    if (cancel || !g?.pending) return;
    const original = breakpoints(c);
    if (
      g.pending.length !== original.length ||
      g.pending.some((a, j) => a.x !== original[j].x || a.y !== original[j].y)
    )
      commit(g.pending);
  }
  const path = valid
    ? curveSamples(p, n, end, 640)
        .map((v) => X(v.x) + "," + Y(v.y))
        .join(" ")
    : "";
  const ticks = width < 460 ? 2 : 4;
  return (
    <div
      className="space-y-3"
      onKeyDown={(e) => {
        if ((e.target as Element).matches("input,select")) return;
        if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && removable(i)) {
          e.preventDefault();
          update(i, { ...p[i], x: p[i].x + (e.key === "ArrowLeft" ? -1 : 1) });
          return;
        }
        if (e.key === "Delete") {
          e.preventDefault();
          remove(i);
        }
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          select(clamp(i + (e.key === "ArrowLeft" ? -1 : 1), 0, p.length - 1));
        }
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          update(i, { ...p[i], y: p[i].y + (e.key === "ArrowUp" ? 1 : -1) * (interval || (high - low) / 100) });
        }
      }}
    >
      <div className="gen-row">
        {(["point", "draw", "jump"] as const).map((m) =>
          m === "jump" && n !== 7 ? null : (
            <button key={m} aria-pressed={tool === m} onClick={() => setTool(m)}>
              {t(m)}
            </button>
          )
        )}
        <select aria-label={t("position")} value={unit ? "%" : "x"} onChange={(e) => setUnit(e.target.value === "%")}>
          <option value="x">{t("index")}</option>
          <option>%</option>
        </select>
        <select aria-label={t("range")} value={range} onChange={(e) => setRange(e.target.value)}>
          <option value="auto">Auto</option>
          <option value="uni">0 … 1</option>
          <option value="bi">−1 … 1</option>
          <option value="custom">{t("custom")}</option>
        </select>
        {range === "custom" && (
          <>
            <NumberField label="Min" value={min} onChange={(v) => v < max && setMin(v)} />
            <NumberField label="Max" value={max} onChange={(v) => v > min && setMax(v)} />
          </>
        )}
        <NumberField label={t("divisions")} value={div} onChange={(v) => setDiv(clamp(Math.round(v), 0, 1024))} />
        <NumberField label={t("interval")} value={interval} onChange={(v) => setInterval(Math.max(0, v))} />
      </div>
      <BreakpointEditor
        ref={svgRef}
        plotWidth={width}
        plotHeight={height}
        className="gen-plot"
        style={{ height, touchAction: "none" }}
        aria-label={t("help")}
        tabIndex={0}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={(e) => {
          if (e.pointerId === drag.current?.id) finish(false);
        }}
        onPointerCancel={() => finish(true)}
        onLostPointerCapture={() => finish(true)}
        onPointerLeave={() => setCursor(null)}
        onDoubleClick={(e) => {
          const k = (e.target as Element).getAttribute("data-point");
          if (k !== null && tool === "point") remove(+k);
        }}
      >
        {Array.from({ length: 5 }, (_, j) => {
          const y = low + ((high - low) * j) / 4;
          return (
            <g key={j}>
              <line x1={50} x2={width - 26} y1={Y(y)} y2={Y(y)} stroke="#25334a" />
              <text x={43} y={Y(y) + 4} textAnchor="end">
                {fmt(y)}
              </text>
            </g>
          );
        })}
        {low <= 0 && high >= 0 && <line x1={50} x2={width - 26} y1={Y(0)} y2={Y(0)} stroke="#64748b" />}
        {Array.from({ length: ticks + 1 }, (_, j) => {
          const x = (j / ticks) * end;
          return (
            <g key={j}>
              <line x1={X(x)} x2={X(x)} y1={18} y2={18 + h} stroke="#25334a" />
              <text x={X(x)} y={height - 10} textAnchor={j === ticks ? "end" : "middle"}>
                {fmt(display(x))}
                {unit ? "%" : ""}
              </text>
            </g>
          );
        })}
        {div > 0 &&
          div <= 64 &&
          Array.from({ length: div - 1 }, (_, j) => (
            <line
              key={j}
              x1={X(((j + 1) * c.tableSize) / div)}
              x2={X(((j + 1) * c.tableSize) / div)}
              y1={18}
              y2={18 + h}
              stroke="#364358"
              strokeDasharray="2 4"
            />
          ))}
        {valid && (
          <>
            <polyline points={path} fill="none" stroke="#5eead4" strokeWidth={2.5} />
            {p.map((a, j) => (
              <Breakpoint key={j} cx={X(a.x)} cy={Y(a.y)} data-point={j} selected={j === i} removable={removable(j)} />
            ))}
          </>
        )}
      </BreakpointEditor>
      <div className="gen-row text-slate-400">
        <span>{t(tool === "draw" ? "drawHelp" : tool === "jump" ? "jumpHelp" : "help")}</span>
        <output className="ml-auto font-mono text-cyan-200">
          {cursor && `x ${fmt(display(cursor.x))}${unit ? "%" : ""}  y ${fmt(cursor.y)}`}
        </output>
      </div>
      <div className="gen-row">
        <label>
          {t("point")}
          <select value={i} onChange={(e) => select(+e.target.value)}>
            {p.map((_, j) => (
              <option key={j} value={j}>
                {j + 1}
              </option>
            ))}
          </select>
        </label>
        <NumberField
          label={t("position") + (unit ? " (%)" : "")}
          disabled={!i}
          value={display(p[i].x)}
          onChange={(v) => update(i, { ...p[i], x: unit ? (v * c.tableSize) / 100 : v })}
        />
        <NumberField label={t("value")} value={p[i].y} onChange={(y) => update(i, { ...p[i], y })} />
        <button disabled={!removable(i)} onClick={() => remove(i)}>
          {t("remove")}
        </button>
        {!step && <button onClick={() => update(p.length - 1, { ...last(p), y: p[0].y })}>{t("match")}</button>}
      </div>
      {!step && (
        <div className="gen-row">
          <span className={total === c.tableSize ? "text-slate-400" : "text-amber-300"}>
            {t("length")} {total} / {c.tableSize}{" "}
            {total < c.tableSize ? t("short") : total > c.tableSize ? t("long") : ""}
          </span>
          {total !== c.tableSize && (
            <button disabled={!valid || !total} onClick={() => change(fit(c))}>
              {t("fit")}
            </button>
          )}
        </div>
      )}
      {(!valid || limit) && (
        <p role="alert" className="text-amber-300">
          {t(limit ? "limit" : "invalid")}
        </p>
      )}
    </div>
  );
}
