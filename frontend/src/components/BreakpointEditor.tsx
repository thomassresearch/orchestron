import { forwardRef, useEffect, useRef, useState, type SVGProps } from "react";
import { clamp } from "../lib/genDrawing";

export function svgPoint(
  svg: SVGSVGElement,
  event: { clientX: number; clientY: number },
  width: number,
  height: number
) {
  const r = svg.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return {
    x: clamp(((event.clientX - r.left) * width) / r.width, 0, width),
    y: clamp(((event.clientY - r.top) * height) / r.height, 0, height)
  };
}
export function useBreakpointSurface() {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [width, setWidth] = useState(960);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const resize = () => setWidth(Math.max(1, Math.round(svg.clientWidth || svg.getBoundingClientRect().width || 960)));
    resize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resize);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  return { svgRef, width };
}
export const BreakpointEditor = forwardRef<
  SVGSVGElement,
  SVGProps<SVGSVGElement> & { plotWidth: number; plotHeight: number }
>(function BreakpointEditor({ plotWidth, plotHeight, ...props }, ref) {
  return <svg ref={ref} viewBox={`0 0 ${plotWidth} ${plotHeight}`} preserveAspectRatio="none" role="img" {...props} />;
});
export function Breakpoint({
  removable,
  selected,
  ...props
}: SVGProps<SVGCircleElement> & { removable: boolean; selected?: boolean }) {
  return (
    <circle
      r={selected ? 7 : removable ? 5 : 4}
      fill={selected ? "#fcd34d" : removable ? "#ccfbf1" : "#94a3b8"}
      stroke={removable ? "#14b8a6" : "#475569"}
      strokeWidth={2}
      className={removable ? "cursor-move" : "cursor-ns-resize"}
      {...props}
    />
  );
}
