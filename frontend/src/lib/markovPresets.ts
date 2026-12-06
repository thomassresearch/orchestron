import { activityRow } from "./markovActivity";
import { editableRow, redistribute, type Chain } from "./markov";
export type Bank = "melody" | "duration";
export type Preset = { activity?: number[]; name: string; keys: string[]; off: string[]; rows: number[][] };
export type Banks = Record<Bank, (Preset | null)[]>;
// MIDI has 128 pitches plus Rest. Bound dense preset storage even for large Score vocabularies.
export const maxStates = 129;
export function readBanks(raw: unknown): Banks | undefined {
  if (raw === undefined) return;
  const banks = raw as Banks;
  if (!banks || Object.keys(banks).length !== 2) throw Error("Invalid Markov banks");
  for (const id of ["melody", "duration"] as const) {
    const slots = banks?.[id];
    if (!Array.isArray(slots) || slots.length !== 10) throw Error("Invalid Markov bank");
    for (const p of slots) {
      if (p === null) continue;
      const n = p?.keys?.length;
      if (
        typeof p?.name !== "string" ||
        !p.name.trim() ||
        p.name.length > 64 ||
        !Array.isArray(p.keys) ||
        !n ||
        n > maxStates ||
        new Set(p.keys).size !== n ||
        !p.keys.every((k) => typeof k === "string" && k.length && k.length <= 2048) ||
        !Array.isArray(p.off) ||
        p.off.length >= n ||
        new Set(p.off).size !== p.off.length ||
        !p.off.every((k) => p.keys.includes(k)) ||
        (p.activity !== undefined &&
          (!Array.isArray(p.activity) ||
            p.activity.length !== n ||
            !p.activity.every((a) => Number.isFinite(a) && a > 0 && a <= 100))) ||
        !Array.isArray(p.rows) ||
        p.rows.length !== n + 1 ||
        !p.rows.every(
          (r) =>
            Array.isArray(r) &&
            r.length === n &&
            r.every((x) => Number.isFinite(x) && x >= 0 && x <= 100.000001) &&
            Math.abs(r.reduce((a, b) => a + b, 0) - 100) < 0.001,
        )
      )
        throw Error("Invalid Markov preset");
    }
  }
  return structuredClone(banks);
}
// Reduced fraction of a whole note, independent of grid resolution and tempo.
export function durationIdentity(units: number, perStep: number, steps: number, denominator: number) {
  let a = units,
    b = perStep * steps * denominator;
  while (b) [a, b] = [b, a % b];
  return "time:" + units / a + "/" + (perStep * steps * denominator) / a;
}
export function recall(p: Preset, keys: string[]) {
  const order = keys.map((k) => p.keys.indexOf(k));
  if (keys.length !== p.keys.length || order.includes(-1)) return null;
  return [...order, keys.length].map((i) => order.map((j) => p.rows[i][j]));
}
export function capture(
  name: string,
  keys: string[],
  off: string[],
  chain: Chain,
  activity?: number[],
): Preset {
  return { name, keys, off, activity, rows: chain.map((r) => editableRow(r, keys.length).slice()) };
}
export function effective(row: number[], off: Set<number>, levels?: number[]) {
  if (levels?.some((v) => v > 0 && v < 100)) return activityRow(row, levels);
  if (!off.size) return row;
  const mass = row.reduce((a, v, i) => a + (off.has(i) ? 0 : v), 0);
  return row.map((v, i) => (!mass || off.has(i) ? 0 : (v * 100) / mass));
}
// Edit only the mass left after reserving disabled destinations.
export function adjust(row: number[], off: Set<number>, edge: number, value: number, levels?: number[]) {
  if (!levels?.some((v) => v > 0 && v < 100)) return adjustBase(row, off, edge, value);
  // Invert the displayed probability while preserving the ratios of the other
  // authored edges. Leave the original intact when the requested value is capped.
  const target = Math.min(value, levels[edge]);
  const before = activityRow(row, levels);
  let best = row,
    delta =
      before.reduce((a, b) => a + b, 0) < 99.999999 && value > 0 ? Infinity : Math.abs(before[edge] - target);
  let lo = 0,
    hi = 100;
  for (let step = 0; step < 32 && delta > 1e-8; step++) {
    const mid = step === 0 ? 0 : step === 1 ? 100 : (lo + hi) / 2;
    const candidate = adjustBase(row, off, edge, mid);
    const projected = activityRow(candidate, levels);
    const actual = projected[edge];
    if (Math.abs(actual - target) < delta && projected.reduce((a, b) => a + b, 0) >= 99.999999) {
      best = candidate;
      delta = Math.abs(actual - target);
    }
    if (step >= 2) {
      if (actual < target) lo = mid;
      else hi = mid;
    }
  }
  return best;
}
function adjustBase(row: number[], off: Set<number>, edge: number, value: number) {
  if (!off.size) return redistribute(row, edge, value);
  const active = row.map((_, i) => i).filter((i) => !off.has(i));
  const mass = active.reduce((a, i) => a + row[i], 0);
  if (!mass || off.has(edge) || active.length < 2) return row;
  const next = redistribute(
    active.map((i) => row[i]),
    active.indexOf(edge),
    value,
  );
  const result = row.slice();
  active.forEach((i, j) => (result[i] = (next[j] * mass) / 100));
  return result;
}
