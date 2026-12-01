import { useRef, useState, type PointerEvent } from "react";

type Point = { x: number; y: number };
type Box = { left: number; top: number; width: number; height: number };
type Hit = { laneId: string; clipId: string };
type Marquee = { box: Box; hits: Hit[] };

export function useClipMarquee(onSelect: (hits: Hit[]) => void, suppressClick: () => void) {
  const canvas = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    id: number; origin: Point; active: boolean; boxes: Map<string, Box & Hit>;
  } | null>(null);
  const [preview, setPreview] = useState<Marquee | null>(null);
  const localPoint = (event: PointerEvent, bounds: DOMRect) =>
    ({ x: event.clientX - bounds.left, y: event.clientY - bounds.top });

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.button !== 0 || event.pointerType === "touch" || gesture.current) return;
    const origin = localPoint(event, canvas.current!.getBoundingClientRect());
    gesture.current = { id: event.pointerId, origin, active: false, boxes: new Map() };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function measure(event: PointerEvent) {
    const drag = gesture.current;
    if (!drag || event.pointerId !== drag.id) return null;
    const bounds = canvas.current!.getBoundingClientRect();
    const { x, y } = localPoint(event, bounds);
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
    const hits = Array.from(drag.boxes.values()).filter(r => r.left < left + width && r.left + r.width > left &&
      r.top < top + height && r.top + r.height > top);
    return { box: { left, top, width, height }, hits };
  }

  function move(event: PointerEvent) {
    if (!gesture.current) return;
    const result = measure(event);
    if (result) setPreview(result);
  }
  function cancel() {
    if (gesture.current?.active) suppressClick();
    gesture.current = null;
    setPreview(null);
  }
  function end(event: PointerEvent) {
    if (gesture.current?.id !== event.pointerId) return;
    const result = measure(event);
    cancel();
    if (result) onSelect(result.hits);
  }
  function lost(event: PointerEvent) {
    if (gesture.current?.id === event.pointerId) cancel();
  }
  return { canvas, preview, start, move, end, cancel, lost };
}
