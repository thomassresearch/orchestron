import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { laneOutputSuppressed, useLaneOutput } from "../../lib/laneOutput";
import { definitionMap, type ClipLane, type ContentItem } from "../../lib/clipArranger/model";
import { usePerformanceEditorState } from "../sequencer/PerformanceEditorState";

export const foldCopy = {
  english: { collapse: "Collapse all", expand: "Expand all", hint: "Alt/Option-click to expand only this instrument" },
  german: { collapse: "Alle einklappen", expand: "Alle ausklappen", hint: "Alt-/Wahltaste + Klick, um nur dieses Instrument auszuklappen" },
  french: { collapse: "Tout réduire", expand: "Tout développer", hint: "Alt/Option + clic pour développer uniquement cet instrument" },
  spanish: { collapse: "Contraer todo", expand: "Expandir todo", hint: "Alt/Opción + clic para expandir solo este instrumento" },
};

export function useInstrumentFolds(ids: string[], viewport: RefObject<HTMLDivElement>, dragging: boolean) {
  const [folded, setFolded] = usePerformanceEditorState("arranger", "foldedInstruments", () => new Set<string>());
  const anchor = useRef<{ row: HTMLElement; top: number } | null>(null);
  const toggle = (id: string, only: boolean, target: HTMLElement) => {
    const row = target.closest<HTMLElement>("[data-instrument-row]");
    if (row) anchor.current = { row, top: row.getBoundingClientRect().top };
    const next = only ? new Set(ids) : new Set(folded);
    if (only || folded.has(id)) next.delete(id);
    else next.add(id);
    setFolded(next);
  };
  useLayoutEffect(() => {
    const before = anchor.current;
    anchor.current = null;
    if (before && viewport.current) viewport.current.scrollTop += before.row.getBoundingClientRect().top - before.top;
  }, [folded, viewport]);

  const [hover, setHover] = useState<string | null>(null);
  const hoverRow = useCallback((element: Element | null) => {
    const row = element?.closest<HTMLElement>("[data-folded-instrument]");
    setHover(row && viewport.current?.contains(row) ? row.dataset.instrumentRow ?? null : null);
  }, [viewport]);
  useEffect(() => {
    if (!dragging) { setHover(null); return; }
    if (!hover || !folded.has(hover)) return;
    const timer = window.setTimeout(() => {
      const next = new Set(folded);
      next.delete(hover);
      setFolded(next);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [dragging, hover, folded, setFolded]);
  const expand = (id: string) => {
    if (!folded.has(id)) return;
    const next = new Set(folded);
    next.delete(id);
    setFolded(next);
  };
  return { folded, toggle, hoverRow, expand, foldAll: (collapse: boolean) => setFolded(new Set(collapse ? ids : [])) };
}

type Span = { start: number; end: number };
function mergeSpans(spans: Span[]) {
  const result: Span[] = [];
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    const last = result[result.length - 1];
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else result.push({ ...span });
  }
  return result;
}

const SummaryLine = memo(function SummaryLine({ tracks, unit, automation = false }: { tracks: ClipLane[]; unit: number; automation?: boolean }) {
  const { lanes, routes } = useLaneOutput();
  const layers = useMemo(() => {
    const muted: Span[] = [], active: Span[] = [];
    for (const track of tracks) {
      const suppressed = laneOutputSuppressed(track.id, lanes, routes);
      const definitions = definitionMap(track);
      const hasActive = (items: ContentItem[]): boolean => items.some(item => {
        if (!("definitionId" in item) || item.muted) return false;
        const def = definitions.get(item.definitionId);
        return !!def && (def.kind === "pattern" || hasActive(def.children));
      });
      for (const clip of track.clips) {
        const silent = suppressed || (clip.children.some(item => "definitionId" in item) && !hasActive(clip.children));
        (silent ? muted : active).push({ start: clip.start, end: clip.start + clip.length });
      }
    }
    // Active windows cover any muted windows they overlap.
    return [mergeSpans(muted), mergeSpans(active)];
  }, [tracks, lanes, routes]);
  return <span className={automation ? "instrument-automation-line" : "instrument-music-line"}>
    {layers.map((spans, index) => spans.map(({ start, end }) =>
      <i key={index + ":" + start} style={{ left: start * unit, width: Math.max(1, (end - start) * unit), opacity: index ? 1 : .35 }} />))}
  </span>;
});

export function InstrumentOverview({ lanes, automation, unit, name, onExpand, children }: {
  children: ReactNode; lanes: ClipLane[]; automation: ClipLane[]; unit: number; name: string; onExpand: (target: HTMLElement) => void;
}) {
  return <button type="button" data-instrument-overview aria-expanded={false} aria-label={name}
    onClick={event => onExpand(event.currentTarget)}>
    {children}
    <SummaryLine tracks={lanes} unit={unit} />
    <SummaryLine tracks={automation} unit={unit} automation />
  </button>;
}
