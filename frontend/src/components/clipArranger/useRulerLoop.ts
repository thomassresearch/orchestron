import { useRef, useState, type PointerEvent } from "react";
import { sequencerTransportSubunitsPerStep } from "../../lib/sequencer";
import type { ArrangerLoopSelection } from "../../types";

export function useRulerLoop(pixelsPerTick: number, songEnd: number,
  commit: ((range: ArrangerLoopSelection) => void) | undefined, suppressClick: () => void) {
  const gesture = useRef<{ pointerId: number; x: number; tick: number; moved: boolean } | null>(null);
  const [preview, setPreview] = useState<ArrangerLoopSelection | null>(null);

  function tickAt(event: PointerEvent<HTMLDivElement>) {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    return Math.max(0, Math.min(songEnd, Math.round(x / pixelsPerTick)));
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!commit || gesture.current || event.button !== 0) return;
    gesture.current = { pointerId: event.pointerId, x: event.clientX, tick: tickAt(event), moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function rangeAt(event: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current;
    if (!drag || drag.pointerId !== event.pointerId) return null;
    if (Math.abs(event.clientX - drag.x) >= 4) drag.moved = true;
    const tick = tickAt(event);
    if (!drag.moved || tick === drag.tick) return null;
    const ticksPerStep = sequencerTransportSubunitsPerStep();
    return { startStep: Math.min(drag.tick, tick) / ticksPerStep, endStep: Math.max(drag.tick, tick) / ticksPerStep };
  }

  function cancel() {
    if (gesture.current?.moved) suppressClick();
    gesture.current = null;
    setPreview(null);
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current?.pointerId !== event.pointerId) return;
    const range = rangeAt(event);
    cancel();
    if (range) commit?.(range);
  }

  function lost(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current?.pointerId === event.pointerId) cancel();
  }

  return { gesture, preview, cancel, handlers: {
    onPointerDown: start,
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (gesture.current?.pointerId === event.pointerId) setPreview(rangeAt(event));
    },
    onPointerUp: end, onLostPointerCapture: lost, onPointerCancel: lost
  } };
}
