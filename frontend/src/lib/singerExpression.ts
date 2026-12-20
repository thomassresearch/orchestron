import { expressionBounds, type Vocals } from "./singer";
import type { Expression } from "./singerLyrics";

export type Curve = keyof typeof expressionBounds;
export type Control = Curve | "vibrato";
export type Point = [number, number];
export const defaultVibrato = { delay: 0, rateHz: 5, depthCents: 0 };

export function changeExpression(vocals: Vocals, row: Expression, control: Control): Vocals {
  const expression = (vocals.expression ?? []).filter(e => e.noteId !== row.noteId);
  const keep = Object.keys(row).length > 1;
  if (keep) expression.push(row);
  const next = { ...vocals, expression };
  if (vocals.compatibilityChoices) {
    next.compatibilityChoices = vocals.compatibilityChoices.filter(c =>
      c.targetId !== row.noteId || c.control === "phones" || (keep && c.control !== control));
  }
  return next;
}

// A stroke owns only the interval under the pencil. Preserve exact time/value
// pairs outside it, even when the curve reaches Singer's 64-point limit.
export function paintCurve(original: Point[], stroke: Point[]): Point[] {
  if (!stroke.length) return original;
  const start = stroke[0][0], end = stroke[stroke.length - 1][0];
  const before = original.filter(p => p[0] < start);
  const after = original.filter(p => p[0] > end);
  const count = Math.min(stroke.length, 64 - before.length - after.length);
  if (count <= 0) return original;
  const inside = Array.from({ length: count }, (_, i) =>
    stroke[Math.round(i * (stroke.length - 1) / Math.max(1, count - 1))]);
  return [...before, ...inside, ...after];
}

export function curveAt(points: Point[], at: number) {
  const next = points.findIndex(([x]) => x >= at);
  if (next < 0) return points[points.length - 1]?.[1] ?? 0;
  if (!next) return points[0][1];
  const [x, value] = points[next - 1], [end, to] = points[next];
  return value + (to - value) * (at - x) / (end - x);
}

// Visual guide in note time. The rendered phoneme lengths and pitch prediction
// are determined later by the voice. Match the renderer's 55 ms vibrato ramp.
export function vibratoAt(v: NonNullable<Expression["vibrato"]>, at: number, seconds: number, attack: number) {
  const elapsed = seconds * (at - Math.max(attack, v.delay)) / 10000;
  const phase = 2 * Math.PI * v.rateHz * seconds * (at - attack) / 10000;
  return Math.sin(phase) * v.depthCents * Math.max(0, Math.min(1, elapsed / 0.055));
}
