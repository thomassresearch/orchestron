// Start has an outgoing row but is never a destination. Limits are per destination,
// in percent. A short row is intentionally left short so the generator can flag it.
export function activityRow(base: number[], levels: number[]): number[] {
  // Keep zero-level donors in the same calculation for a continuous fade to zero.
  const total = base.reduce((a, b) => a + b, 0);
  if (!total) return base;
  const capacity = base.reduce((sum, v, i) => sum + (v > 0 ? levels[i] : 0), 0);
  if (capacity <= 100) return base.map((v, i) => (v > 0 ? levels[i] : 0));
  const scaled = base.map((v) => (v * 100) / total);
  const result = scaled.map((v, i) => (v * levels[i]) / 100);
  // Each dimmed state distributes its released share to the OTHER allowed
  // destinations. Sum the proportional factors once instead of visiting all pairs.
  const factors = scaled.map((v, i) => {
    if (!v || levels[i] === 100) return 0;
    // Avoid cancellation when the source strongly prefers a single destination.
    const others = v > 99 ? scaled.reduce((sum, x, j) => (j === i ? sum : sum + x), 0) : 100 - v;
    return others > 0 ? (v - result[i]) / others : 0;
  });
  const pool = factors.reduce((a, b) => a + b, 0);
  for (let i = 0; i < result.length; i++) {
    result[i] = Math.min(levels[i], result[i] + scaled[i] * (pool - factors[i]));
  }
  // Water-fill any overflow, taking saturated destinations out of the pool.
  let remaining = 100 - result.reduce((a, b) => a + b, 0);
  if (remaining > 1e-8) {
    const eligible = scaled.map((_, i) => i).filter((i) => scaled[i] > 0 && result[i] < levels[i]);
    const room = (i: number) => (levels[i] - result[i]) / scaled[i];
    eligible.sort((a, b) => room(a) - room(b));
    let mass = eligible.reduce((sum, i) => sum + scaled[i], 0);
    for (const i of eligible) {
      if (mass <= 0) break;
      const extra = Math.min(levels[i] - result[i], (remaining * scaled[i]) / mass);
      result[i] += extra;
      remaining -= extra;
      mass -= scaled[i];
    }
  }
  return result;
}
