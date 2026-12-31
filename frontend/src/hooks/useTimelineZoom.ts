import { useLayoutEffect, useRef, type RefObject } from "react";

type ZoomBy = (factor: number, clientX: number) => void;
type WebKitGesture = Event & { scale: number; clientX?: number };

// Keep browser zoom available outside the timeline. The listener must be
// non-passive even at the zoom limits, where the view itself won't change.
export function useTimelineZoom(viewport: RefObject<HTMLElement>, zoomBy: ZoomBy, {
  ruler, cancelTouchEdit,
}: { ruler?: string; cancelTouchEdit?: () => void }) {
  const zoom = useRef(zoomBy);
  const cancel = useRef(cancelTouchEdit);
  useLayoutEffect(() => { zoom.current = zoomBy; cancel.current = cancelTouchEdit; });

  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    // On the Score's touch-action:none surface the first finger may have
    // started a note or curve edit. Transfer capture to the grid on pinch.
    const touches = new Map<number, PointerEvent>();
    let undoFirstTouch: (() => void) | undefined;
    let pinch: { distance: number; x: number } | undefined;
    const distance = () => {
      const [a, b] = touches.values();
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    };
    const down = (event: PointerEvent) => {
      if (!cancel.current || event.pointerType !== "touch" ||
          (event.target instanceof Element && event.target.closest("[data-keyboard]"))) return;
      touches.set(event.pointerId, event);
      if (touches.size === 1) {
        undoFirstTouch = cancel.current;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (touches.size !== 2) return;
      undoFirstTouch?.();
      const [a, b] = touches.values();
      pinch = { distance: distance(), x: (a.clientX + b.clientX) / 2 };
      node.setPointerCapture(a.pointerId);
      node.setPointerCapture(b.pointerId);
    };
    const move = (event: PointerEvent) => {
      if (!touches.has(event.pointerId)) return;
      touches.set(event.pointerId, event);
      if (!pinch || touches.size !== 2) return;
      const next = distance();
      if (next && pinch.distance) zoom.current(next / pinch.distance, pinch.x);
      pinch.distance = next;
    };
    const up = (event: PointerEvent) => {
      if (touches.delete(event.pointerId) && touches.size < 2) {
        pinch = undefined;
        undoFirstTouch = undefined;
      }
    };
    let gestureScale = 0;
    let gestureX = 0;
    const wheel = (event: WheelEvent) => {
      if (event.defaultPrevented || event.shiftKey || event.altKey || event.metaKey) return;
      const mode = event.deltaMode;
      if (!event.ctrlKey && !(ruler && event.target instanceof Element && event.target.closest(ruler)
        && Math.abs(event.deltaY) > Math.abs(event.deltaX))) return;
      event.preventDefault();
      if (gestureScale || pinch || !event.deltaY) return;
      const unit = mode === WheelEvent.DOM_DELTA_LINE ? 16 : mode === WheelEvent.DOM_DELTA_PAGE ? node.clientHeight : 1;
      const delta = event.deltaY * unit;
      // Trackpad pinches send small Ctrl+wheel deltas. Limit the extra
      // sensitivity so a single physical wheel notch doesn't triple the zoom.
      const fine = event.ctrlKey ? Math.max(-16, Math.min(16, delta)) : 0;
      zoom.current(Math.exp(-(delta + 4 * fine) / 500), event.clientX);
    };
    // WebKit reports cumulative magnification from the start of the pinch.
    const start = (event: Event) => {
      event.preventDefault();
      gestureScale = 1;
      gestureX = (event as WebKitGesture).clientX ?? node.getBoundingClientRect().left + node.clientWidth / 2;
    };
    const change = (event: Event) => {
      event.preventDefault();
      const { scale } = event as WebKitGesture;
      if (pinch || !gestureScale || !Number.isFinite(scale) || scale <= 0) return;
      zoom.current(scale / gestureScale, gestureX);
      gestureScale = scale;
    };
    const end = (event: Event) => {
      event.preventDefault();
      gestureScale = 0;
    };
    if (cancel.current) {
      node.addEventListener("pointerdown", down, true);
      node.addEventListener("pointermove", move, true);
      node.addEventListener("pointerup", up, true);
      node.addEventListener("pointercancel", up, true);
    }
    node.addEventListener("wheel", wheel, { passive: false });
    node.addEventListener("gesturestart", start, { passive: false });
    node.addEventListener("gesturechange", change, { passive: false });
    node.addEventListener("gestureend", end, { passive: false });
    return () => {
      node.removeEventListener("pointerdown", down, true);
      node.removeEventListener("pointermove", move, true);
      node.removeEventListener("pointerup", up, true);
      node.removeEventListener("pointercancel", up, true);
      node.removeEventListener("wheel", wheel);
      node.removeEventListener("gesturestart", start);
      node.removeEventListener("gesturechange", change);
      node.removeEventListener("gestureend", end);
    };
  }, [viewport, ruler]);
}
