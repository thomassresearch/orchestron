import { useEffect, useId, useRef, useState } from "react";
import { editableRow, type Chain } from "../../lib/markov";
import { adjust, effective } from "../../lib/markovPresets";
import type { MarkovCopy } from "../../lib/markovCopy";
type Point = { x: number; y: number };
type Props = {
  children: React.ReactNode;
  popupId: string;
  editing?: number;
  labels: string[];
  title: string;
  copy: MarkovCopy;
  chain: Chain;
  source: number;
  page: number;
  levels: number[];
  setLevel: (i: number, value: number, prior?: number) => void;
  off: Set<number>;
  toggle: (i: number) => void;
  choose: (i: number) => void;
  onChange: (i: number, row: number[]) => void;
  playing?: number;
  previous?: number;
  preview: number[];
  open: (i: number, j: number, p: Point, el: SVGGElement) => void;
};
// Bound the number of SVG paths while retaining every source through From.
export const meshPageSize = 16;
const initial = { yaw: 0, tilt: 0, zoom: 1, x: 0, y: 0 };
export function MarkovMesh({
  children,
  popupId,
  editing,
  labels,
  title,
  copy: c,
  chain,
  source,
  page,
  levels,
  setLevel,
  off,
  toggle,
  choose,
  onChange,
  playing,
  previous,
  preview,
  open,
}: Props) {
  const [camera, set] = useState(initial),
    [menu, show] = useState<number>(),
    [matrix, table] = useState(false);
  const draggedNode = useRef(false);
  const plot = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ width: 480, height: 314 });
  useEffect(() => {
    if (!plot.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      // Scale both axes uniformly so the labels stay legible as the window changes.
      const unit = Math.max(1, Math.min(1.55, width / 480, height / 330));
      resize({ width: width / unit, height: height / unit });
    });
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);
  const centerX = size.width / 2,
    centerY = size.height / 2;
  const percent = (point: Point) => ({ x: (100 * point.x) / size.width, y: (100 * point.y) / size.height });
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (menu === undefined) return;
    // A dialog can reclaim focus between pointer-down and click. Keep the
    // action mounted until an explicit dismissal or a completed click.
    const outside = (event: PointerEvent) => {
      if (!menuButton.current?.contains(event.target as Node)) show(undefined);
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault();
      if (event.key === "Escape" || event.key === "Tab") show(undefined);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", dismiss, true);
    };
  }, [menu]);
  const drag = useRef<{
    x: number;
    y: number;
    camera: typeof initial;
    node?: { i: number; value: number };
    edge?: { i: number; j: number; row: number[]; value: number; point: Point };
    moved: boolean;
  }>();
  const id = useId(),
    start = labels.length,
    name = (i: number) => labels[i] ?? c.start;
  const ids = labels
    .slice(page * meshPageSize, (page + 1) * meshPageSize)
    .map((_, k) => page * meshPageSize + k);
  const sources = [...ids, start];
  if (!sources.includes(source)) sources.push(source);
  const points = sources.map((i, k) => {
    const angle = (2 * Math.PI * k) / Math.max(1, ids.length) - Math.PI / 2;
    const x = i === start ? 0 : k >= ids.length ? -0.28 : Math.cos(angle),
      y = i === start ? 0 : k >= ids.length ? 0.25 : Math.sin(angle),
      z = i === start ? -0.1 : 0.43 * Math.sin(angle * 3 + 0.8);
    const { yaw, tilt, zoom } = camera,
      X = x * Math.cos(yaw) + z * Math.sin(yaw),
      Z = z * Math.cos(yaw) - x * Math.sin(yaw),
      Y = y * Math.cos(tilt) - Z * Math.sin(tilt),
      depth = y * Math.sin(tilt) + Z * Math.cos(tilt),
      scale = (zoom * 4) / (4 - depth);
    return {
      i,
      x: centerX + camera.x + X * ((centerX - 34) / 1.08) * scale,
      y: centerY + camera.y + Y * ((centerY - 45) / 1.09) * scale,
      depth,
    };
  });
  const menuPoint = points.find((p) => p.i === menu);
  const near = Math.max(...points.map((p) => p.depth)),
    far = Math.min(...points.map((p) => p.depth));
  const light = (z: number) => 1 - (0.74 * (near - z)) / Math.max(0.65, near - far);
  const edges: React.ReactNode[] = [],
    badges: React.ReactNode[] = [];
  const taken = points.map((p) => ({ x: p.x, y: p.y }));
  const rows = new Map(
    sources.map((i) => [i, i === source ? preview : effective(editableRow(chain[i], start), off, levels)]),
  );
  for (const p of [...points].sort(
    (a, b) => Number(b.i === source) - Number(a.i === source) || b.depth - a.depth,
  )) {
    const i = p.i;
    for (const q of points) {
      const j = q.i;
      if (j === start || off.has(j) || off.has(i) || !ids.includes(j)) continue;
      const v = rows.get(i)![j],
        focus = i === source,
        live = playing === j && previous === i;
      const dx = q.x - p.x,
        dy = q.y - p.y,
        d = Math.hypot(dx, dy) || 1;
      const mx = (p.x + q.x) / 2 - (dy / d) * 38,
        my = (p.y + q.y) / 2 + (dx / d) * 38;
      const loop = i === j,
        sign = p.y < centerY ? -1 : 1;
      // Use the same Bézier for label placement and the arrow tangent.
      const at = (t: number) =>
        loop
          ? { x: p.x + 150 * t * (1 - t) * (2 * t - 1), y: p.y + sign * 147 * t * (1 - t) }
          : {
              x: (1 - t) ** 2 * p.x + 2 * t * (1 - t) * mx + t * t * q.x,
              y: (1 - t) ** 2 * p.y + 2 * t * (1 - t) * my + t * t * q.y,
            };
      const path = loop
        ? "M" + p.x + " " + p.y + "c-50 " + sign * 49 + " 50 " + sign * 49 + " 0 0"
        : "M" + p.x + " " + p.y + "Q" + mx + " " + my + " " + q.x + " " + q.y;
      const key = id + "e" + i + "_" + j,
        color = live ? "#ffcf82" : focus ? "#73dec2" : "#86b7fa";
      let t = 0.98;
      while (t > 0.12 && ((at(t).x - q.x) / 26) ** 2 + ((at(t).y - q.y) / 17) ** 2 < 1) t -= 0.02;
      const tip = at(t),
        prior = at(t - 0.02);
      const desc = name(i) + " → " + name(j) + " · " + Number(v.toFixed(1)) + "%";
      edges.unshift(
        <g key={key} opacity={live || focus ? 1 : v ? 0.57 : 0.13}>
          <linearGradient id={key} gradientUnits="userSpaceOnUse" x1={p.x} y1={p.y} x2={q.x} y2={q.y}>
            <stop stopColor={color} stopOpacity={light(p.depth)} />
            <stop offset="1" stopColor={color} stopOpacity={light(q.depth)} />
          </linearGradient>
          <path
            d={path}
            fill="none"
            stroke={loop ? color : "url(#" + key + ")"}
            opacity={loop ? light(p.depth) : 1}
            strokeWidth={live ? 4 : 1 + v * 0.032}
            strokeDasharray={v ? undefined : "3 4"}
          >
            <title>{desc}</title>
          </path>
          <path
            d="M4 0L-4 -3L-4 3Z"
            transform={
              "translate(" +
              tip.x +
              " " +
              tip.y +
              ") rotate(" +
              (Math.atan2(tip.y - prior.y, tip.x - prior.x) * 180) / Math.PI +
              ")"
            }
            fill={color}
            opacity={light(q.depth)}
          />
        </g>,
      );
      if (!focus && !v) continue;
      const pos = [0.5, 0.32, 0.68, 0.21, 0.79]
        .map(at)
        .find(
          (b) =>
            b.x > 24 &&
            b.x < size.width - 24 &&
            b.y > 10 &&
            b.y < size.height - 10 &&
            !taken.some((a) => Math.abs(a.x - b.x) < 48 && Math.abs(a.y - b.y) < 23),
        );
      if (!pos && !focus) continue;
      const b = pos ?? at(0.5);
      taken.push(b);
      badges.push(
        <g
          key={key}
          data-edge={i + "-" + j}
          role="button"
          tabIndex={0}
          aria-label={desc}
          aria-haspopup="dialog"
          aria-expanded={i === source && editing === j}
          aria-controls={i === source && editing === j ? popupId : undefined}
          style={{ cursor: "ns-resize" }}
          opacity={focus ? 1 : 0.5 + 0.5 * light((p.depth + q.depth) / 2)}
          transform={"translate(" + b.x + " " + b.y + ")"}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.currentTarget.ownerSVGElement!.setPointerCapture(e.pointerId);
            drag.current = {
              x: e.clientX,
              y: e.clientY,
              camera,
              moved: false,
              edge: { i, j, point: b, value: v, row: editableRow(chain[i], start) },
            };
          }}
          onClick={(e) => {
            if (!drag.current?.moved) open(i, j, percent(b), e.currentTarget);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              open(i, j, percent(b), e.currentTarget);
            }
          }}
        >
          <rect
            x="-22"
            y="-10"
            width="44"
            height="20"
            rx="5"
            fill="#101e30"
            stroke={focus ? color : "#384b66"}
          />
          <text y="3.5" fill={color}>
            {Number(v.toFixed(1))}%
          </text>
        </g>,
      );
    }
  }
  function zoom(f: number) {
    set({ ...camera, zoom: Math.min(3, Math.max(0.45, camera.zoom * f)) });
  }
  function context(i: number) {
    if (i !== start && (off.has(i) || off.size < start - 1)) show(i);
  }
  return (
    <>
      <div className="mk-tools mk-camera">
        <button type="button" onClick={() => table(!matrix)}>
          {matrix ? "3D" : c.matrix}
        </button>
        {!matrix && (
          <>
            <button type="button" onClick={() => zoom(0.85)}>
              −
            </button>
            <button type="button" title={c.reset} onClick={() => set(initial)}>
              {Math.round(camera.zoom * 100)}%
            </button>
            <button type="button" onClick={() => zoom(1.18)}>
              +
            </button>
          </>
        )}
      </div>
      <div className="mk-plot" ref={plot}>
        {menu !== undefined && menuPoint && (
          <button
            type="button"
            autoFocus
            ref={menuButton}
            className="mk-node-menu"
            style={{
              position: "absolute",
              zIndex: 4,
              left: "clamp(0px," + percent(menuPoint).x + "%,100% - 145px)",
              top: "clamp(0px," + percent(menuPoint).y + "%,100% - 36px)",
            }}
            disabled={!off.has(menu) && off.size === start - 1}
            onClick={() => {
              toggle(menu);
              show(undefined);
            }}
          >
            {off.has(menu) ? c.enable : c.disable} · {name(menu)}
          </button>
        )}
        {matrix ? (
          <div className="mk-table">
            <table>
              <thead>
                <tr>
                  <th>↓ / →</th>
                  {ids.map((j) => (
                    <th key={j}>{name(j)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sources.map((i) => (
                  <tr key={i}>
                    <th>
                      <button
                        type="button"
                        disabled={i === start || (!off.has(i) && off.size === start - 1)}
                        onClick={() => toggle(i)}
                      >
                        {off.has(i) ? "○" : "●"} {name(i)}
                      </button>
                      {i !== start && (
                        <input
                          type="number"
                          aria-label={c.activity + " · " + name(i)}
                          min={0}
                          max={100}
                          step={0.1}
                          key={levels[i]}
                          defaultValue={levels[i]}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur();
                          }}
                          onBlur={(e) => {
                            const el = e.currentTarget;
                            if (el.validity.valid && el.value !== "") setLevel(i, +el.value);
                            el.value = el.defaultValue;
                          }}
                        />
                      )}
                    </th>
                    {ids.map((j) => (
                      <td key={j}>
                        <input
                          key={rows.get(i)![j]}
                          type="number"
                          aria-label={name(i) + " → " + name(j)}
                          min={0}
                          max={levels[j]}
                          step="any"
                          disabled={off.has(i) || off.has(j) || off.size === start - 1}
                          defaultValue={+rows.get(i)![j].toFixed(2)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") e.currentTarget.blur();
                          }}
                          onBlur={(e) => {
                            const el = e.currentTarget;
                            if (el.validity.valid && el.value !== "" && el.value !== el.defaultValue)
                              onChange(i, adjust(editableRow(chain[i], start), off, j, +el.value, levels));
                            el.value = el.defaultValue;
                          }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${size.width} ${size.height}`}
            aria-label={title}
            role="group"
            style={{ touchAction: "none", cursor: "grab" }}
            ref={(el) => {
              if (el)
                el.onwheel = (e) => {
                  e.preventDefault();
                  zoom(Math.exp(-e.deltaY * 0.002));
                };
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              show(undefined);
              drag.current = { x: e.clientX, y: e.clientY, camera, moved: false };
              e.currentTarget.setPointerCapture?.(e.pointerId);
            }}
            onPointerMove={(e) => {
              const g = drag.current;
              if (!g || !e.buttons) return;
              const x = e.clientX - g.x,
                y = e.clientY - g.y;
              if (!g.moved && Math.hypot(x, y) < 2) return;
              g.moved = true;
              if (g.node) {
                draggedNode.current = true;
                const { i, value } = g.node;
                setLevel(
                  i,
                  Math.max(0, Math.min(100, Math.round((value - y * (e.shiftKey ? 0.1 : 0.5)) * 10) / 10)),
                  value,
                );
              } else if (g.edge) {
                const { i, j, row, value } = g.edge;
                if (source !== i) choose(i);
                onChange(
                  i,
                  adjust(
                    row,
                    off,
                    j,
                    Math.max(0, Math.min(100, Math.round((value - y * (e.shiftKey ? 0.1 : 0.5)) * 10) / 10)),
                    levels,
                  ),
                );
              } else
                set(
                  e.shiftKey
                    ? { ...g.camera, x: g.camera.x + x, y: g.camera.y + y }
                    : { ...g.camera, yaw: g.camera.yaw + x / 140, tilt: g.camera.tilt - y / 140 },
                );
            }}
            onPointerUp={(e) => {
              const g = drag.current;
              if (g?.edge && !g.moved) {
                const { i, j } = g.edge;
                const el = e.currentTarget.querySelector<SVGGElement>('[data-edge="' + i + "-" + j + '"]');
                if (el) open(i, j, percent(g.edge.point), el);
              }
              drag.current = undefined;
            }}
            onPointerCancel={() => {
              drag.current = undefined;
            }}
          >
            {edges}
            {badges}
            {points
              .sort((a, b) => a.depth - b.depth)
              .map(({ i, x, y, depth }) => (
                <g
                  key={i}
                  role="button"
                  tabIndex={0}
                  aria-label={title + " · " + name(i)}
                  aria-pressed={i === source}
                  aria-description={i === start ? undefined : c.activity + " " + levels[i] + "%"}
                  transform={"translate(" + x + " " + y + ") scale(" + (1 + depth * 0.14) + ")"}
                  style={{ cursor: i === start ? "pointer" : "ns-resize" }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggedNode.current = false;
                    if (i === start || e.button !== 0 || e.ctrlKey) return;
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    drag.current = {
                      x: e.clientX,
                      y: e.clientY,
                      camera,
                      moved: false,
                      node: { i, value: levels[i] },
                    };
                  }}
                  onDoubleClick={() => {
                    if (i !== start) setLevel(i, 100);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    context(i);
                  }}
                  onClick={() => {
                    if (!draggedNode.current) choose(i);
                    draggedNode.current = false;
                  }}
                  onKeyDown={(e) => {
                    if (i !== start && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                      e.preventDefault();
                      setLevel(
                        i,
                        Math.max(
                          0,
                          Math.min(100, levels[i] + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 1 : 5)),
                        ),
                      );
                    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                      e.preventDefault();
                      context(i);
                    } else if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      choose(i);
                    }
                  }}
                >
                  <title>
                    {i === start ? name(i) : name(i) + " · " + c.activity + " " + levels[i] + "%"}
                  </title>
                  <rect x="-24" y="-12" width="48" height="24" rx="12" fill="#0c1522" />
                  <g opacity={0.42 + 0.58 * light(depth)}>
                    <rect
                      x="-24"
                      y="-12"
                      width="48"
                      height="24"
                      rx="12"
                      fill={
                        playing === i
                          ? "#ffcf82"
                          : i === start
                            ? "#1b3047"
                            : "hsl(211 " + levels[i] * 0.45 + "% " + (32 - levels[i] * 0.13) + "%)"
                      }
                      stroke={
                        i === start
                          ? "#73dec2"
                          : "hsl(" + (source === i ? 164 : 211) + " " + levels[i] * 0.65 + "% 72%)"
                      }
                      strokeWidth={source === i ? 3 : 1}
                      strokeDasharray={off.has(i) ? "3 3" : undefined}
                    />
                    <text
                      y={i !== start && levels[i] < 100 ? -1 : 4}
                      fill={playing === i ? "#101822" : "white"}
                      textDecoration={off.has(i) ? "line-through" : undefined}
                    >
                      {name(i).length > 7 ? name(i).slice(0, 6) + "…" : name(i)}
                    </text>
                    {i !== start && levels[i] < 100 && (
                      <>
                        <rect
                          x="-24"
                          y="-12"
                          width="48"
                          height="24"
                          rx="12"
                          fill="none"
                          stroke="#7cf3cf"
                          strokeWidth="3"
                          pathLength="100"
                          strokeDasharray={levels[i] + " 100"}
                        />
                        <text y="8" fill={playing === i ? "#101822" : "#e4eef9"} style={{ fontSize: 8 }}>
                          {levels[i]}%
                        </text>
                      </>
                    )}
                  </g>
                </g>
              ))}
          </svg>
        )}
        {children}
      </div>
    </>
  );
}
