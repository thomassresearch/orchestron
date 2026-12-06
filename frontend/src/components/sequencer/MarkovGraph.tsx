import { MarkovMesh, meshPageSize } from "./MarkovMesh";
import { effective, adjust } from "../../lib/markovPresets";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { editableRow, type Chain } from "../../lib/markov";
import type { MarkovCopy } from "../../lib/markovCopy";

export const graphColors = [
  "#73dec2",
  "#87b8ff",
  "#efa6c6",
  "#ecc782",
  "#b9a3ee",
  "#88d7e0",
  "#aace84",
  "#eca993",
  "#b7bbc8",
];

export function MarkovGraph({
  levels,
  setLevel,
  off,
  toggle,
  title,
  labels,
  chain,
  onChange,
  playing,
  previous,
  copy,
  phrase,
  children,
}: {
  levels: number[];
  setLevel: (i: number, value: number, prior?: number) => void;
  off: Set<number>;
  toggle: (i: number) => void;
  title: string;
  labels: string[];
  chain: Chain;
  onChange: (from: number, weights: number[]) => void;
  playing?: number;
  previous?: number;
  copy: MarkovCopy;
  phrase: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = useId(),
    start = labels.length;
  const [source, select] = useState(start),
    [page, setPage] = useState(0);
  const [edit, setEdit] = useState<{
    anchor: { x: number; y: number };
    edge: number;
    value: string;
    original: number[];
  } | null>(null);
  const trigger = useRef<SVGGElement | null>(null);
  const popup = useRef<HTMLFormElement>(null);
  const editingEdge = edit?.edge;
  useEffect(() => {
    const form = popup.current;
    if (editingEdge === undefined || !form) return;
    const dialog = form.closest("dialog");
    form.querySelector<HTMLElement>("input:not(:disabled), button")?.focus({ preventScroll: true });
    let pressed: Element | null = null;
    const dismissOutside = (target: Node) => {
      if (!form.contains(target) && !trigger.current?.contains(target)) setEdit(null);
    };
    const pointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      pressed = form.contains(target) ? target : null;
      dismissOutside(target);
    };
    const pointerEnd = () => {
      pressed = null;
    };
    const focusIn = (event: FocusEvent) => {
      // WebKit focuses the enclosing dialog on mouse-down, even on a native
      // range thumb. Keep its control mounted and focused for the whole drag.
      if (pressed && event.target === dialog) {
        pressed.closest<HTMLElement>("input:enabled, button:enabled")?.focus({ preventScroll: true });
        return;
      }
      dismissOutside(event.target as Node);
    };
    document.addEventListener("pointerdown", pointerDown, true);
    document.addEventListener("pointerup", pointerEnd, true);
    document.addEventListener("pointercancel", pointerEnd, true);
    document.addEventListener("focusin", focusIn, true);
    return () => {
      document.removeEventListener("pointerdown", pointerDown, true);
      document.removeEventListener("pointerup", pointerEnd, true);
      document.removeEventListener("pointercancel", pointerEnd, true);
      document.removeEventListener("focusin", focusIn, true);
    };
  }, [editingEdge]);
  function dismiss() {
    setEdit(null);
    trigger.current?.focus({ preventScroll: true });
  }
  const name = (i: number) => labels[i] ?? copy.start;
  const original = useMemo(() => editableRow(chain[source], labels.length), [chain, source, labels.length]);
  const raw =
    edit && edit.value !== "" ? adjust(edit.original, off, edit.edge, Number(edit.value), levels) : original;
  const row = effective(raw, off, levels);
  const anchor = edit?.anchor;
  const locked = labels.length - off.size <= 1 || !row.some(Boolean);
  const choose = (i: number) => {
    select(i);
    setEdit(null);
  };
  function apply() {
    if (!edit || edit.value === "") return;
    onChange(source, raw);
    dismiss();
  }
  return (
    <section className="mk-graph" aria-label={title}>
      <header>
        <h3>{title}</h3>
        {phrase}
        <label className="mk-from">
          {copy.from}{" "}
          <select
            aria-label={title + " · " + copy.from}
            value={source}
            onChange={(e) => choose(+e.target.value)}
          >
            <option value={start}>{copy.start}</option>
            {labels.map((l, i) => (
              <option key={i} value={i}>
                {l}
              </option>
            ))}
          </select>
        </label>
      </header>
      {children}
      <MarkovMesh
        {...{
          levels,
          setLevel,
          off,
          toggle,
          title,
          labels,
          copy,
          source,
          page,
          chain,
          playing,
          previous,
          choose,
          onChange,
        }}
        popupId={id + "-weight"}
        editing={editingEdge}
        preview={row}
        open={(i, j, point, el) => {
          const values = editableRow(chain[i], labels.length);
          trigger.current = el;
          select(i);
          setEdit({
            edge: j,
            anchor: point,
            value: String(Number(effective(values, off, levels)[j].toFixed(2))),
            original: values,
          });
        }}
      >
        {edit && anchor && (
          <form
            ref={popup}
            id={id + "-weight"}
            role="dialog"
            aria-label={name(source) + " → " + name(edit.edge)}
            className="mk-edge"
            style={{
              left: `clamp(0px, calc(${anchor.x}% - var(--mk-popup-width) / 2), calc(100% - var(--mk-popup-width)))`,
              ...(anchor.y < 50
                ? { top: `calc(${anchor.y}% + var(--mk-badge-gap))` }
                : { bottom: `calc(${100 - anchor.y}% + var(--mk-badge-gap))` }),
            }}
            onSubmit={(e) => {
              e.preventDefault();
              apply();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                dismiss();
              }
            }}
          >
            <strong>
              {name(source)} → {name(edit.edge)}
            </strong>
            <input
              aria-label={copy.chance}
              type="range"
              disabled={locked}
              min="0"
              max={levels[edit.edge]}
              step=".1"
              value={Number(row[edit.edge].toFixed(1))}
              onChange={(e) => setEdit({ ...edit, value: e.target.value })}
            />
            <label className="mk-percent">
              <input
                aria-label={copy.chance + " %"}
                type="number"
                disabled={locked}
                min="0"
                max={levels[edit.edge]}
                step="any"
                value={edit.value}
                onChange={(e) =>
                  setEdit({
                    ...edit,
                    value:
                      e.target.value === ""
                        ? ""
                        : String(Math.max(0, Math.min(levels[edit.edge], +e.target.value))),
                  })
                }
              />{" "}
              %
            </label>
            <div className="mk-edge-actions">
              <button type="submit" disabled={edit.value === ""}>
                {copy.apply}
              </button>
              <button type="button" onClick={dismiss}>
                {copy.cancel}
              </button>
            </div>
          </form>
        )}
      </MarkovMesh>
      {labels.length > meshPageSize && (
        <div className="mk-pages">
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            {copy.prev}
          </button>{" "}
          {page + 1}/{Math.ceil(labels.length / meshPageSize)}{" "}
          <button disabled={(page + 1) * meshPageSize >= labels.length} onClick={() => setPage(page + 1)}>
            {copy.next}
          </button>
        </div>
      )}
    </section>
  );
}
