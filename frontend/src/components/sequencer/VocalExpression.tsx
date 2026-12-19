import { useRef, useState, type PointerEvent } from "react";
import type { Expression } from "../../lib/singerLyrics";
import type { VocalCopy } from "./vocalCopy";

const ranges = { pitchCents: [-200, 200], dynamicsDb: [-36, 12], breathiness: [-1, 1], tension: [-1, 1] } as const;
type Control = keyof typeof ranges;
type Point = [number, number];

export function VocalExpression({
  row,
  save,
  copy,
  controls,
}: {
  row: Expression;
  save: (r: Expression) => void;
  copy: VocalCopy;
  controls?: string[];
}) {
  const [control, change] = useState<Control>("pitchCents");
  const [lo, hi] = ranges[control];
  const [position, setPosition] = useState(50);
  const [level, setLevel] = useState(0);
  const drawing = useRef<Point[]>();
  const [draft, show] = useState<Point[]>();
  const points = draft ?? row[control] ?? [];
  const vibrato = row.vibrato ?? { delay: 0, rateHz: 5, depthCents: 0 };
  const y = (n: number) => (100 * (hi - n)) / (hi - lo);
  const enabled = !controls || controls.includes(control);
  function trace(e: PointerEvent<SVGSVGElement>) {
    if (!drawing.current) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    const value = Math.max(lo, Math.min(hi, hi - ((hi - lo) * (e.clientY - box.top)) / box.height));
    const next: Point = [Math.round((Math.round(x * 63) * 10000) / 63), Math.round(value * 100) / 100];
    drawing.current = [...drawing.current.filter((p) => p[0] !== next[0]), next].sort((a, b) => a[0] - b[0]);
    show(drawing.current);
  }
  function reset() {
    const next = { ...row };
    delete next[control];
    save(next);
  }
  const line = points.length ? [[0, points[0][1]], ...points, [10000, points[points.length - 1][1]]] : [];
  return (
    <details>
      <summary>
        {copy("expression")} · {copy(control)}
      </summary>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={copy("expression")}
          value={control}
          onChange={(e) => {
            change(e.target.value as Control);
            setLevel(0);
          }}
        >
          {(Object.keys(ranges) as Control[]).map((c) => (
            <option key={c} value={c}>
              {copy(c)}
            </option>
          ))}
        </select>
        <span>
          {copy("offset")} · {lo} … {hi}
        </span>
        <button onClick={reset}>{copy("reset")}</button>
      </div>
      <svg
        className="my-1 w-full touch-none rounded bg-slate-950"
        height={100}
        viewBox="0 0 400 100"
        preserveAspectRatio="none"
        aria-label={copy("offset")}
        onPointerDown={(e) => {
          if (enabled && e.button === 0) {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawing.current = [];
            trace(e);
          }
        }}
        onPointerMove={trace}
        onPointerCancel={() => {
          drawing.current = undefined;
          show(undefined);
        }}
        onPointerUp={() => {
          if (drawing.current) save({ ...row, [control]: drawing.current });
          drawing.current = undefined;
          show(undefined);
        }}
      >
        <line x2={400} y1={y(0)} y2={y(0)} stroke="#94a3b8" strokeDasharray="4 4" />
        <polyline
          fill="none"
          stroke="#2dd4bf"
          strokeWidth={2}
          points={line.map(([x, v]) => `${x / 25},${y(v)}`).join(" ")}
        />
        {points.map(([x, v]) => (
          <circle key={x} cx={x / 25} cy={y(v)} r="2.5" fill="#99f6e4">
            <title>
              {x / 100}% · {v}
            </title>
          </circle>
        ))}
      </svg>
      <div className="flex flex-wrap items-center gap-2">
        <label>
          %{" "}
          <input
            type="number"
            min={0}
            max={100}
            value={position}
            onChange={(e) => setPosition(Number(e.target.value))}
          />
        </label>
        <label>
          {copy(control)}{" "}
          <input
            type="number"
            step="any"
            min={lo}
            max={hi}
            value={level}
            onChange={(e) => setLevel(Number(e.target.value))}
          />
        </label>
        <button
          disabled={!enabled || position < 0 || position > 100 || level < lo || level > hi || points.length >= 64}
          onClick={() => {
            const x = Math.round(position * 100);
            save({
              ...row,
              [control]: [...points.filter((p) => p[0] !== x), [x, level] as Point].sort((a, b) => a[0] - b[0]),
            });
          }}
        >
          {copy("point")}
        </button>
      </div>
      <form
        className="mt-2 flex flex-wrap items-center gap-2"
        key={JSON.stringify(row.vibrato)}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          save({
            ...row,
            vibrato: {
              delay: Math.round(Number(f.get("delay")) * 100),
              depthCents: Number(f.get("depth")),
              rateHz: Number(f.get("hz")),
            },
          });
        }}
      >
        Vibrato
        <label>
          {copy("delay")}{" "}
          <input
            name="delay"
            required
            type="number"
            min={0}
            max={100}
            step={0.01}
            defaultValue={vibrato.delay / 100}
          />
        </label>
        <label>
          Hz <input name="hz" required type="number" min={3} max={9} step="any" defaultValue={vibrato.rateHz} />
        </label>
        <label>
          {copy("depth")}{" "}
          <input name="depth" required type="number" min={0} max={100} step="any" defaultValue={vibrato.depthCents} />
        </label>
        <button disabled={!!controls && !controls.includes("vibrato")}>{copy("accept")}</button>
        <button
          type="button"
          onClick={() => {
            const next = { ...row };
            delete next.vibrato;
            save(next);
          }}
        >
          {copy("reset")}
        </button>
      </form>
    </details>
  );
}
