import type { GenNodeConfig as Config, GenXYPoint as Point } from "./genNodeConfig";
export type Buckets = [number, number][];
export type Verification = {
  length: number;
  minimum: number;
  maximum: number;
  buckets: Buckets;
  diagnostics: string[];
};
export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(x, b));
export const last = <T>(a: T[]) => a[a.length - 1];

export function breakpoints(c: Config): Point[] {
  if (c.routineNumber === 17) return c.gen17Pairs;
  let x = 0;
  return [{ x, y: c.segmentStartValue }, ...c.segments.map((s) => ({ x: (x += s.length), y: s.value }))];
}
export function withPoints(c: Config, p: Point[]): Config {
  if (c.routineNumber === 17) return { ...c, gen17Pairs: p };
  return {
    ...c,
    segmentStartValue: p[0].y,
    segments: p.slice(1).map(({ x, y }, i) => ({ length: x - p[i].x, value: y }))
  };
}
export function invalidPoints(n: number, p: Point[], size: number) {
  return (
    p[0].x !== 0 ||
    p.some(({ x }, i) => (n === 17 && x >= size) || (i > 0 && (n === 7 ? x < p[i - 1].x : x <= p[i - 1].x)))
  );
}
export function fit(c: Config) {
  const p = breakpoints(c),
    end = last(p).x;
  if (end <= 0) return c;
  return withPoints(
    c,
    p.map(({ x, y }) => ({
      x: c.routineNumber === 7 ? Math.round((x / end) * c.tableSize) : (x / end) * c.tableSize,
      y
    }))
  );
}

// Keep both ends and iteratively split the interval with the largest vertical error.
export function replaceStroke(before: Point[], stroke: Point[], step: boolean, tolerance: number): Point[] | null {
  if (!stroke.length) return before;
  const samples = Array.from(new Map(stroke.map((p) => [p.x, p])).values()).sort((a, b) => a.x - b.x);
  const left = before.filter((p) => p.x < samples[0].x),
    right = before.filter((p) => p.x > last(samples).x);
  const capacity = 256 - left.length - right.length;
  const keep = [0];
  if (samples.length > 1) keep.push(samples.length - 1);
  if (keep.length > capacity) return null;
  while (keep.length < capacity) {
    let best = tolerance,
      index = -1,
      slot = 0;
    for (let k = 1; k < keep.length; k++) {
      const a = samples[keep[k - 1]],
        b = samples[keep[k]];
      for (let j = keep[k - 1] + 1; j < keep[k]; j++) {
        const p = samples[j],
          error = Math.abs(p.y - (step ? a.y : a.y + ((b.y - a.y) * (p.x - a.x)) / (b.x - a.x)));
        if (error > best) {
          best = error;
          index = j;
          slot = k;
        }
      }
    }
    if (index < 0) break;
    keep.splice(slot, 0, index);
  }
  return [...left, ...keep.map((i) => samples[i]), ...right];
}

export function curveSamples(p: Point[], n: number, end: number, count: number) {
  if (n === 17) return [...p.flatMap((v, i) => (i ? [{ x: v.x, y: p[i - 1].y }, v] : [v])), { x: end, y: last(p).y }];
  if (n === 7) return p;
  // Cubic Hermite preview with horizontal end tangents.
  const slope = p.map((v, i) => {
    if (!i || i === p.length - 1) return 0;
    const prev = p[i - 1],
      next = p[i + 1],
      left = v.x - prev.x,
      right = next.x - v.x;
    return (((v.y - prev.y) * right) / left + ((next.y - v.y) * left) / right) / (left + right);
  });
  return [
    p[0],
    ...p.slice(1).flatMap((b, i) => {
      const a = p[i],
        dx = b.x - a.x,
        steps = clamp(Math.ceil((dx / Math.max(1, end)) * count), 1, count);
      return Array.from({ length: steps }, (_, j) => {
        const t = (j + 1) / steps;
        return {
          x: a.x + dx * t,
          y: a.y + (b.y - a.y) * t * t * (3 - 2 * t) + dx * t * (1 - t) * ((1 - t) * slope[i] - t * slope[i + 1])
        };
      });
    })
  ];
}
export function amplitudes(c: Config): number[] {
  if (c.routineName) {
    if (c.routineName !== "padsynth") return [];
    const tokens = c.rawArgsText
      .split(/[,\n]/)
      .map((v) => v.trim())
      .filter(Boolean)
      .map(Number);
    return tokens.every(Number.isFinite) ? tokens.slice(6, 518) : [];
  }
  switch (c.routineNumber) {
    case 2:
      return c.valueList;
    case 10:
      return c.harmonicAmplitudes;
    case 11:
      return Array.from({ length: Math.min(512, c.gen11HarmonicCount) }, (_, i) => c.gen11Multiplier ** i);
    case 19:
      return c.gen19Partials?.map((v) => v.strength) ?? [];
    default:
      return [];
  }
}
function i0(x: number) {
  let sum = 1,
    term = 1;
  for (let k = 1; k <= 24; k++) {
    term *= (x * x) / (4 * k * k);
    sum += term;
  }
  return sum;
}
function windowValue(c: Config, t: number) {
  const a = t * 2 * Math.PI,
    z = 2 * t - 1,
    opt = c.gen20Opt;
  switch (c.gen20WindowType) {
    case 1:
      return 0.54 - 0.46 * Math.cos(a);
    case 2:
      return 0.5 - 0.5 * Math.cos(a);
    case 3:
      return 1 - Math.abs(z);
    case 4:
      return 0.42 - 0.5 * Math.cos(a) + 0.08 * Math.cos(2 * a);
    case 5:
      return 0.35875 - 0.48829 * Math.cos(a) + 0.14128 * Math.cos(2 * a) - 0.01168 * Math.cos(3 * a);
    case 6:
      return Math.exp(-0.5 * ((6 * z) / (opt || 1)) ** 2);
    case 7:
      return i0(opt * Math.sqrt(1 - z * z)) / i0(opt);
    case 8:
      return 1;
    case 9: {
      const u = z * Math.PI * opt;
      return u ? Math.sin(u) / u : 1;
    }
    default:
      return 0;
  }
}
export function waveform(c: Config, count = 512): Point[] {
  const n = c.routineNumber,
    bars = amplitudes(c);
  if (c.routineName) {
    if (!bars.length) return [];
    // Relative spectral density, not a phase-dependent audio waveform.
    const [fundamental, cents, scale, stretch, shape, parameter] = c.rawArgsText
      .split(/[,\n]/)
      .filter((s) => s.trim())
      .map(Number);
    if (!(fundamental > 0) || cents < 0 || ![1, 2, 3].includes(shape)) return [];
    const partials = bars.map((amp, i) => {
      const harmonic = 1 + i * stretch,
        center = harmonic * fundamental;
      const width = (2 ** (cents / 1200) - 1) * fundamental * harmonic ** scale;
      return { center, width, amp };
    });
    const top = Math.max(...partials.map((v) => v.center + 2 * v.width), fundamental * 1.1);
    if (!Number.isFinite(top)) return [];
    return Array.from({ length: count + 1 }, (_, i) => {
      const x = i / count;
      const y = partials.reduce((sum, v) => {
        const d = Math.abs(x * top - v.center) / Math.max(top / count, v.width);
        const profile =
          shape === 2 ? Number(d <= 0.5) : shape === 3 ? Math.exp(-Math.abs(parameter) * d) : Math.exp(-d * d);
        return sum + Math.abs(v.amp) * profile;
      }, 0);
      return { x, y };
    });
  }
  if ([7, 8, 17].includes(n)) {
    const p = breakpoints(c),
      end = Math.max(1, c.tableSize, last(p).x);
    if (invalidPoints(n, p, c.tableSize)) return [];
    const result = curveSamples(p, n, end, count);
    if (n === 7 && last(p).x < c.tableSize) result.push({ x: last(p).x, y: 0 }, { x: c.tableSize, y: 0 });
    const size = Math.max(1, c.tableSize);
    const cut = result.findIndex((v) => v.x > size);
    if (cut > 0) {
      const a = result[cut - 1],
        b = result[cut];
      result.splice(cut, result.length - cut, { x: size, y: a.y + ((b.y - a.y) * (size - a.x)) / (b.x - a.x) });
    }
    return result.map(({ x, y }) => ({ x: x / size, y }));
  }
  if (n === 2) {
    const size = Math.max(1, c.tableSize);
    const out = bars.slice(0, size).flatMap((y, i) => [
      { x: i / size, y },
      { x: (i + 1) / size, y }
    ]);
    if (bars.length < size) out.push({ x: bars.length / size, y: 0 }, { x: 1, y: 0 });
    return out;
  }
  if (![10, 11, 19, 20].includes(n) || (n === 19 && !c.gen19Partials)) return [];
  return Array.from({ length: count + 1 }, (_, j) => {
    const x = j / count,
      a = x * 2 * Math.PI;
    let y = 0;
    if (n === 20) y = windowValue(c, x) * c.gen20Max;
    else if (n === 19)
      y = c.gen19Partials!.reduce(
        (s, p) => s + p.strength * Math.sin(a * p.partial + (p.phase * Math.PI) / 180) + p.offset,
        0
      );
    else
      y = bars.reduce(
        (s, v, i) => s + v * (n === 10 ? Math.sin(a * (i + 1)) : Math.cos(a * (i + c.gen11LowestHarmonic))),
        0
      );
    return { x, y: Number.isFinite(y) ? y : 0 };
  });
}
