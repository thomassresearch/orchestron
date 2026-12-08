import { useLayoutEffect, useRef, useState } from "react";
import { AreaPlugin } from "rete-area-plugin";
import { GraphZoom } from "./GraphZoom";
import type { Point, RoutingNode } from "../lib/routingCanvas";
import { usePerformanceEditorState } from "./sequencer/PerformanceEditorState";

type Transform = Point & { k: number };
type Snapshot = { transform: Transform; ids: Set<string>; overview: Transform | null };
type Navigation = { kind: "fit" } | { kind: "restore"; transform: Transform } | { kind: "reveal"; id: string };

function revealCard(node: RoutingNode, p: Point, current: Transform, host: HTMLElement): Transform {
  const width = host.clientWidth - 24, height = host.clientHeight - 24;
  const k = Math.max(.001, Math.min(current.k, width / node.width, height / node.height));
  // Clamp each axis independently so a visible card stays where it is.
  const x = Math.min(12 - p.x * k + width - node.width * k, Math.max(12 - p.x * k, current.x));
  const y = Math.min(12 - p.y * k + height - node.height * k, Math.max(12 - p.y * k, current.y));
  return { x, y, k };
}

export function useRoutingViewport(nodes: Map<string, RoutingNode>, positions: Record<string, Point>, filtered: boolean) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<AreaPlugin<never>>();
  const [plane, setPlane] = useState<HTMLDivElement | null>(null);
  const [saved, save] = usePerformanceEditorState<Snapshot | null>("mixer", "routingViewport", null);
  const initial = useRef(saved);
  const previous = useRef(saved?.ids);
  const [overview, setOverview] = useState(saved?.overview ?? null);
  const [navigation, navigate] = useState<Navigation | null>(null);
  const lastOverview = useRef(overview);
  lastOverview.current = overview;
  const mounted = useRef(false);
  const lastFilter = useRef("");

  function fit(element: HTMLElement, viewport: AreaPlugin<never>): Transform {
    const bounds = [...nodes.values()].map(n => ({ ...n, ...positions[n.id] }));
    const wires = viewport.area.content.holder.querySelector<SVGSVGElement>(".rc-wires")?.getBBox?.();
    const left = Math.min(wires?.x ?? Infinity, ...bounds.map(n => n.x)) - 24;
    const top = Math.min(wires?.y ?? Infinity, ...bounds.map(n => n.y)) - 24;
    const right = Math.max(wires ? wires.x + wires.width : -Infinity, ...bounds.map(n => n.x + n.width)) + 24;
    const bottom = Math.max(wires ? wires.y + wires.height : -Infinity, ...bounds.map(n => n.y + n.height)) + 24;
    const k = Math.max(.001, Math.min(1.15, (element.clientWidth - 50) / (right - left), (element.clientHeight - 50) / (bottom - top)));
    return { x: (element.clientWidth - (right + left) * k) / 2, y: (element.clientHeight - (bottom + top) * k) / 2, k };
  }
  useLayoutEffect(() => {
    const viewport = new AreaPlugin<never>(host.current!);
    viewport.area.setZoomHandler(new GraphZoom());
    view.current = viewport;
    viewport.addPipe(event => event.type === "zoom" && (event.data.zoom < .001 || event.data.zoom > 3) ? undefined : event);
    const layer = document.createElement("div");
    viewport.area.content.add(layer);
    setPlane(layer);
    return () => {
      if (mounted.current && previous.current) save({ transform: { ...viewport.area.transform }, ids: previous.current, overview: lastOverview.current });
      view.current = undefined;
      viewport.destroy();
      viewport.area.content.holder.remove();
    };
  }, [save]);
  function zoom(factor: number) {
    const viewport = view.current;
    if (!viewport || !host.current) return;
    const { x, y, k } = viewport.area.transform;
    const next = Math.max(.001, Math.min(3, k * factor));
    const delta = 1 - next / k;
    void viewport.area.zoom(next, (host.current.clientWidth / 2 - x) * delta, (host.current.clientHeight / 2 - y) * delta);
  }
  // Measure after the portal, diagnostic details and toolbar have taken their space.
  const filterKey = filtered ? JSON.stringify([...nodes.keys()]) : "";
  useLayoutEffect(() => {
    const viewport = view.current, element = host.current;
    if (!plane || !viewport || !element) return;
    const first = !mounted.current;
    mounted.current = true;
    const oldIds = previous.current;
    previous.current = new Set(nodes.keys());
    const filterChanged = lastFilter.current !== filterKey;
    lastFilter.current = filterKey;
    const restored = first ? initial.current?.transform : undefined;
    const transform = restored ?? viewport.area.transform;
    const addedOutside = oldIds && [...nodes.values()].some(n => {
      if (oldIds.has(n.id)) return false;
      const p = positions[n.id] ?? n;
      const x = transform.x + p.x * transform.k, y = transform.y + p.y * transform.k;
      return x < 0 || y < 0 || x + n.width * transform.k > element.clientWidth || y + n.height * transform.k > element.clientHeight;
    });
    let target = restored;
    if (navigation) navigate(null);
    if (navigation?.kind === "fit" || (!navigation && (filterChanged || !oldIds || addedOutside))) {
      setOverview(null);
      if (nodes.size && element.clientWidth && element.clientHeight) target = fit(element, viewport);
    } else if (navigation?.kind === "restore") {
      target = navigation.transform;
    } else if (navigation?.kind === "reveal") {
      const node = nodes.get(navigation.id);
      if (node && element.clientWidth && element.clientHeight) target = revealCard(node, positions[node.id] ?? node, transform, element);
    }
    if (target) {
      const { x, y, k } = target;
      void viewport.area.zoom(k).then(() => {
        if (view.current === viewport) void viewport.area.translate(x, y);
      });
    }
  }, [plane, nodes, positions, filterKey, navigation]);
  function reveal(id: string) {
    if (!view.current) return;
    setOverview(overview ?? { ...view.current.area.transform });
    navigate({ kind: "reveal", id });
  }
  function back() {
    if (overview) navigate({ kind: "restore", transform: overview });
    setOverview(null);
  }
  function point(client: Point) {
    const rect = host.current!.getBoundingClientRect();
    const { x, y, k } = view.current!.area.transform;
    return { x: (client.x - rect.left - x) / k, y: (client.y - rect.top - y) / k };
  }
  return { host, plane, view, showAll: () => navigate({ kind: "fit" }), zoom, reveal, point, back, canGoBack: !!overview };
}
