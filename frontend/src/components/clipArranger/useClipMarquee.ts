import { useEffect, useRef, useState, type PointerEvent } from "react";

type Point = { x: number; y: number; hitX: number };
type Box = { left: number; top: number; width: number; height: number };
type Hit = { laneId: string; clipId: string };
type Marquee = { box: Box; hits: Hit[] };

const interactiveTargets = [
  "[data-arranger-clip]", "[data-clip-group]", "[data-arranger-ruler]", "[data-arranger-cut]", "[data-clip-inline-editor]",
  "button", "input", "select", "textarea", "label", "a[href]", "summary", "dialog", "[role=dialog]", "[role=menu]",
  "[role=button]", "[role=slider]", "[role=separator]", "[contenteditable]:not([contenteditable=false])"
].join(",");

export function useClipMarquee(laneHeaderWidth: number, onSelect: (hits: Hit[]) => void, suppressClick: () => void) {
  const canvas = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    id: number; origin: Point; active: boolean; clientX: number; clientY: number; boxes: Map<string, Box & Hit>;
  } | null>(null);
  const [preview, setPreview] = useState<Marquee | null>(null);
  const frame = useRef<number | null>(null);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);

  function localPoint(event: { clientX: number; clientY: number }, bounds: DOMRect, viewport: Element): Point {
    const x = event.clientX - bounds.left;
    // Draw from the pointer, but start hitting clips at the visible edge of the timeline.
    return { x, y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)), hitX: Math.max(x, viewport.scrollLeft + laneHeaderWidth) };
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.pointerType === "touch" || gesture.current || event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof Element) || !canvas.current?.contains(target) || (target.closest(interactiveTargets) && !target.closest("[data-instrument-toggle]"))) return;
    const origin = localPoint(event, canvas.current.getBoundingClientRect(), event.currentTarget);
    gesture.current = { id: event.pointerId, origin, clientX: event.clientX, clientY: event.clientY, active: false, boxes: new Map() };
    event.preventDefault(); // Dragging from an instrument name should not select its text.
    event.currentTarget.focus({ preventScroll: true });
    target.setPointerCapture(event.pointerId); // Keep background double-clicks on the original lane.
  }

  function measure(event: { clientX: number; clientY: number }, viewport: Element) {
    const drag = gesture.current;
    if (!drag || !canvas.current) return null;
    const bounds = canvas.current!.getBoundingClientRect();
    const { x, y, hitX } = localPoint(event, bounds, viewport);
    const width = Math.abs(x - drag.origin.x), height = Math.abs(y - drag.origin.y);
    if (!drag.active && Math.max(width, height) < 3) return null;
    drag.active = true;
    const left = Math.min(x, drag.origin.x), top = Math.min(y, drag.origin.y);
    // Keep earlier windows in canvas coordinates if scrolling virtualizes them away.
    for (const el of canvas.current!.querySelectorAll<HTMLElement>("[data-arranger-clip]")) {
      const clipId = el.dataset.arrangerClip!;
      const rect = el.getBoundingClientRect();
      drag.boxes.set(clipId, { clipId, laneId: el.closest<HTMLElement>("[data-clip-lane]")!.dataset.clipLane!,
        left: rect.left - bounds.left, top: rect.top - bounds.top, width: rect.width, height: rect.height });
    }
    const hitLeft = Math.min(drag.origin.hitX, hitX), hitRight = Math.max(drag.origin.hitX, hitX);
    const hits = drag.origin.x < drag.origin.hitX && x < hitX ? [] : Array.from(drag.boxes.values()).filter(r =>
      r.left < hitRight && r.left + r.width > hitLeft && r.top < top + height && r.top + r.height > top);
    return { box: { left, top, width, height }, hits };
  }

  function move(event: PointerEvent) {
    const drag = gesture.current;
    if (!drag || event.pointerId !== drag.id) return;
    const viewport = event.currentTarget;
    drag.clientX = event.clientX;
    drag.clientY = event.clientY;
    const result = measure(drag, viewport);
    if (!result) return;
    setPreview(result);
    if (frame.current !== null) return;

    let previous = performance.now();
    function scroll(now: number) {
      frame.current = null;
      if (gesture.current !== drag || !drag) return;
      const bounds = viewport.getBoundingClientRect();
      const zone = Math.min(44, viewport.clientHeight / 3);
      if (!zone) return;
      const bottom = bounds.top + viewport.clientHeight;
      const speed = Math.min(1, Math.max(0, (drag.clientY - bottom + zone) / zone))
        - Math.min(1, Math.max(0, (bounds.top + zone - drag.clientY) / zone));
      if (!speed) return;
      const before = viewport.scrollTop;
      viewport.scrollTop += Math.sign(speed) * Math.max(1, Math.abs(speed) * Math.min(50, now - previous) * 0.6);
      if (viewport.scrollTop === before) return;
      previous = now;
      setPreview(measure(drag, viewport));
      frame.current = requestAnimationFrame(scroll);
    }
    frame.current = requestAnimationFrame(scroll);
  }
  function cancel() {
    if (gesture.current?.active) suppressClick();
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    gesture.current = null;
    setPreview(null);
  }
  function end(event: PointerEvent) {
    if (gesture.current?.id !== event.pointerId) return;
    const result = measure(event, event.currentTarget);
    cancel();
    if (result) onSelect(result.hits);
  }
  function lost(event: PointerEvent) {
    if (gesture.current?.id === event.pointerId) cancel();
  }
  return { canvas, preview, start, move, end, cancel, lost };
}
