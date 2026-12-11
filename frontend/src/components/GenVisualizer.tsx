import { useState, useEffect, useRef, useMemo } from "react";
import { request, isApiError } from "../api/client";
import { GenCurve, NumberField, type PlotProps } from "./GenCurve";
import { amplitudes, clamp, waveform, type Verification, type Buckets } from "../lib/genDrawing";
import type { GenNodeConfig as Config, GenXYPoint as Point } from "../lib/genNodeConfig";
import type { GenText } from "../lib/genLabels";

function trace(p: Point[], low: number, high: number) {
  return p.map(({ x, y }) => `${x * 1000},${94 - (88 * (y - low)) / (high - low || 1)}`).join(" ");
}
function peaks(b: Buckets) {
  return b.flatMap(([lo, hi], i) => [
    { x: i / Math.max(1, b.length - 1), y: lo },
    { x: i / Math.max(1, b.length - 1), y: hi }
  ]);
}
function Wave({ points, actual, height, label }: { points: Point[]; actual?: Buckets; height: number; label: string }) {
  const verified = actual ? peaks(actual) : [];
  const values = [...points, ...verified].map((p) => p.y);
  const low = Math.min(0, ...values),
    high = Math.max(0, ...values);
  const zero = 94 + (88 * low) / (high - low || 1);
  return (
    <svg
      className="gen-plot"
      role="img"
      aria-label={label}
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      style={{ height }}
    >
      {[125, 250, 375, 500, 625, 750, 875].map((x) => (
        <line key={x} x1={x} x2={x} y2="100" stroke="#223148" />
      ))}
      <line x2="1000" y1={zero} y2={zero} stroke="#465977" />
      <polyline
        points={trace(points, low, high)}
        fill="none"
        stroke="#5eead4"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
      {actual && (
        <polyline
          points={trace(verified, low, high)}
          fill="none"
          stroke="#fbbf24"
          strokeWidth="2"
          strokeDasharray="6 3"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
// Cache only small envelopes made while the audio editor was open.
const thumbnails = new Map<string, Point[]>();
export function GenThumbnail({
  config,
  label,
  edit,
  t
}: {
  config: Config;
  label: string;
  edit: () => void;
  t: GenText;
}) {
  const points = useMemo(() => {
    if (config.routineNumber === 1 && !config.routineName && config.sampleAsset) {
      return thumbnails.get(config.sampleAsset.stored_name + "#" + config.sampleChannel) ?? [];
    }
    return waveform(config, 96);
  }, [config]);
  return (
    <button
      type="button"
      className="block w-full max-w-[220px] rounded-b-lg border border-slate-600 bg-slate-900 p-2 text-left text-[11px] text-slate-200"
      title={t("edit")}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        edit();
      }}
    >
      <span className="block truncate">{label}</span>
      {points.length > 0 ? (
        <Wave points={points} height={34} label={label} />
      ) : (
        <span className="block truncate">
          {(config.routineNumber === 1 ? config.sampleAsset?.original_name : null) ?? "…"}
        </span>
      )}
      <span>
        {config.tableSize || "Auto"} · {config.routineName ? "—" : config.normalize ? t("norm") : t("unscaled")}
      </span>
    </button>
  );
}
function Bars({ draft: c, change, selected, select, t, height }: PlotProps) {
  const bars = amplitudes(c).map((v) => (Number.isFinite(v) ? v : 0));
  const editable = !c.routineName && [2, 10, 19].includes(c.routineNumber);
  const [drag, setDrag] = useState<{ i: number; y: number } | null>(null);
  if (!bars.length) return null;
  const high = Math.max(1, ...bars),
    low = Math.min(-1, ...bars),
    i = clamp(selected, 0, bars.length - 1);
  const y = (v: number) => (100 * (high - v)) / (high - low);
  function setValue(k: number, value: number) {
    if (c.routineNumber === 19)
      change({ ...c, gen19Partials: c.gen19Partials!.map((p, j) => (j === k ? { ...p, strength: value } : p)) });
    else
      change({
        ...c,
        [c.routineNumber === 2 ? "valueList" : "harmonicAmplitudes"]: bars.map((v, j) => (j === k ? value : v))
      });
  }
  const label = !c.routineName && c.routineNumber === 2 ? t("value") : t("bars");
  return (
    <>
      <div className="gen-row">
        <span>{label}</span>
        <span className="text-slate-400">
          {low} … {high}
        </span>
      </div>
      <svg
        className="gen-plot"
        style={{ height: height * 0.55, touchAction: editable ? "none" : "auto" }}
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={label}
        onPointerDown={(e) => {
          if (!editable || e.button !== 0) return;
          const r = e.currentTarget.getBoundingClientRect(),
            k = clamp(Math.floor(((e.clientX - r.left) / r.width) * bars.length), 0, bars.length - 1);
          select(k);
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ i: k, y: bars[k] });
        }}
        onPointerMove={(e) => {
          if (drag) {
            const r = e.currentTarget.getBoundingClientRect();
            setDrag({
              ...drag,
              y: +clamp(high - ((e.clientY - r.top) / r.height) * (high - low), low, high).toFixed(4)
            });
          }
        }}
        onPointerCancel={() => setDrag(null)}
        onPointerUp={() => {
          if (drag) setValue(drag.i, drag.y);
          setDrag(null);
        }}
      >
        <line x2="1000" y1={y(0)} y2={y(0)} stroke="#64748b" />
        {bars.map((v, k) => {
          const a = drag?.i === k ? drag.y : v,
            w = 1000 / bars.length;
          return (
            <rect
              key={k}
              x={(k + 0.5) * w - Math.min(34, 0.43 * w)}
              width={Math.min(68, 0.86 * w)}
              y={Math.min(y(a), y(0))}
              height={Math.max(1, Math.abs(y(a) - y(0)))}
              fill={editable && i === k ? "#fbbf24" : "#5eead4"}
            >
              <title>
                {k + 1} · {a}
              </title>
            </rect>
          );
        })}
      </svg>
      {editable && (
        <div className="gen-row">
          <label>
            {t("index")}
            <select value={i} onChange={(e) => select(+e.target.value)}>
              {bars.map((_, j) => (
                <option key={j} value={j}>
                  {j + (c.routineNumber === 2 ? 0 : 1)}
                </option>
              ))}
            </select>
          </label>
          <NumberField
            label={c.routineNumber === 19 ? t("strength") : t("value")}
            value={drag?.y ?? bars[i]}
            onChange={(v) => setValue(i, v)}
          />
          {c.routineNumber === 19 &&
            c.gen19Partials &&
            (["phase", "offset"] as const).map((field) => (
              <NumberField
                key={field}
                label={field === "phase" ? t("phase") : "DC"}
                value={c.gen19Partials![i][field]}
                onChange={(v) =>
                  change({ ...c, gen19Partials: c.gen19Partials!.map((p, j) => (j === i ? { ...p, [field]: v } : p)) })
                }
              />
            ))}
        </div>
      )}
    </>
  );
}

type AudioData = { duration: number; channels: number; buckets: Buckets };
function AudioPreview({ draft: c, change, t, height }: PlotProps) {
  const [data, setData] = useState<AudioData | null>(null),
    [failed, setFailed] = useState(false);
  const [marker, setMarker] = useState<number | null>(null);
  const name = c.sampleAsset?.stored_name,
    channel = c.sampleChannel;
  useEffect(() => {
    setData(null);
    setFailed(false);
    if (!name) return;
    const abort = new AbortController();
    request<AudioData>(`/assets/gen-audio/${encodeURIComponent(name)}/waveform?channel=${channel}`, {
      signal: abort.signal
    })
      .then((v) => {
        if (!abort.signal.aborted) {
          const key = name + "#" + channel;
          if (thumbnails.size >= 64) thumbnails.delete(thumbnails.keys().next().value!);
          thumbnails.set(key, peaks(v.buckets.filter((_, i) => i % Math.ceil(v.buckets.length / 96) === 0)));
          setData(v);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [name, channel]);
  if (!name) return null;
  if (!data) return <span role="status">{t(failed ? "failed" : "waiting")}</span>;
  const time = marker ?? c.sampleSkipTime;
  return (
    <>
      <div className="relative">
        <Wave points={peaks(data.buckets)} height={height} label={name} />
        <div
          className="absolute inset-y-0 border-l-2 border-amber-300"
          style={{ left: clamp((time / data.duration) * 100, 0, 100) + "%" }}
        />
        <input
          type="range"
          aria-label={t("skip")}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "ew-resize" }}
          min={0}
          max={data.duration}
          step="any"
          value={time}
          onChange={(e) => {
            const v = +e.target.value;
            if (marker === null) change({ ...c, sampleSkipTime: v });
            else setMarker(v);
          }}
          onPointerDown={() => setMarker(time)}
          onPointerUp={(e) => {
            change({ ...c, sampleSkipTime: +e.currentTarget.value });
            setMarker(null);
          }}
          onPointerCancel={() => setMarker(null)}
        />
      </div>
      <div className="gen-row">
        <label>
          {t("channel")}
          <select value={channel} onChange={(e) => change({ ...c, sampleChannel: +e.target.value })}>
            {Array.from({ length: data.channels + 1 }, (_, j) => (
              <option key={j} value={j}>
                {j || t("all")}
              </option>
            ))}
          </select>
        </label>
        <span>
          {t("skip")} {time.toFixed(3)} / {data.duration.toFixed(3)}
        </span>
      </div>
    </>
  );
}

export function GenVisualizer(props: PlotProps) {
  const { draft: c, t, height } = props;
  const n = c.routineName ? 0 : c.routineNumber,
    curve = [7, 8, 17].includes(n);
  const points = useMemo(() => waveform(c), [c]);
  const peak = points.reduce((a, b) => Math.max(a, Math.abs(b.y)), 0);
  const normalized = c.normalize && !!n && peak > 0;
  const output = normalized ? points.map((p) => ({ ...p, y: p.y / peak })) : points;
  const [check, setCheck] = useState<{ config: Config; result?: Verification; error?: "failed" | "timeout" }>();
  const abort = useRef<AbortController>();
  useEffect(() => () => abort.current?.abort(), [c]);
  const fresh = check?.config === c,
    actual = fresh ? check.result : undefined;
  const busy = fresh && !check.result && !check.error && !abort.current?.signal.aborted;
  async function verify() {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setCheck({ config: c });
    try {
      const result = await request<Verification>("/gen/verify", {
        method: "POST",
        body: JSON.stringify({
          config: { ...c, rawArgsText: "", sampleAsset: null, samplePath: "" },
          resolution: 1024
        }),
        signal: controller.signal
      });
      if (!controller.signal.aborted) setCheck({ config: c, result });
    } catch (e) {
      if (!controller.signal.aborted)
        setCheck({ config: c, error: isApiError(e) && e.status === 504 ? "timeout" : "failed" });
    }
  }
  if (n === 1) return <AudioPreview {...props} />;
  if (!points.length && !curve) return <span className="text-slate-400">{t("raw")}</span>;
  return (
    <>
      {curve ? <GenCurve {...props} /> : <Bars {...props} />}
      {(!curve || actual || (normalized && Math.abs(peak - 1) > 0.00001)) && points.length > 0 && (
        <>
          <div className="gen-row">
            <span className="text-teal-300">━ {t(normalized ? "normalized" : "approx")}</span>
            {actual && (
              <span className="text-amber-300">
                ┄ Csound · {actual.length} · {+actual.minimum.toPrecision(5)} … {+actual.maximum.toPrecision(5)}
              </span>
            )}
          </div>
          <Wave
            label={t("approx")}
            points={output}
            height={curve ? 92 : n === 20 ? height : height * 0.54}
            actual={actual?.buckets}
          />
        </>
      )}
      {n !== 0 && (
        <div className="gen-row">
          <button onClick={verify} disabled={busy || !points.length}>
            {t(busy ? "waiting" : "verify")}
          </button>
          {check && !fresh && <span className="text-amber-300">{t("stale")}</span>}
          {fresh && check.error && (
            <span role="alert" className="text-amber-300">
              {t(check.error)}
            </span>
          )}
          {normalized && Math.abs(peak - 1) > 0.00001 && <span className="text-slate-400">{t("scale")}</span>}
        </div>
      )}
    </>
  );
}
