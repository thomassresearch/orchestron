import type { SingerConfig } from "./singer";
export type Pin = SingerConfig["voices"][number];

export function voicePin({ bankId, version, digest, adapterRevision }: Pin): Pin {
  return { bankId, version, digest, adapterRevision };
}

export function sizeChange(config: SingerConfig, count: number): SingerConfig {
  count = Math.max(count, config.harmony?.parts.length ?? 1);
  return {
    ...config,
    count,
    mode: count === 1 ? "solo" : config.mode && config.mode !== "solo" ? config.mode : "hybrid",
  };
}

// Mirror singer_harmony.layout. Insertion order is the canonical bank order for credits and reviews.
export function singerLayout(config?: SingerConfig) {
  const count = config?.count ?? 1;
  const voices = config?.voices ?? [];
  const parts = config?.harmony?.parts;
  if (!parts || !voices.length) return { active: voices.slice(0, count), rows: [] as string[][] };
  const active = new Map<string, Pin>();
  const rows = parts.map((): string[] => []);
  const usage = voices.map(() => 0);
  for (let i = 0; i < count; i++) {
    const index = i % parts.length;
    const row = rows[index];
    const cycle = row.slice(row.length - (row.length % voices.length));
    let bank = voices.findIndex((v) => v.digest === parts[index].voiceDigest);
    if (bank < 0) {
      for (let j = 0; j < voices.length; j++) {
        const k = (index + j) % voices.length;
        if (!cycle.includes(voices[k].digest) && (bank < 0 || usage[k] < usage[bank])) bank = k;
      }
    }
    usage[bank]++;
    row.push(voices[bank].digest);
    active.set(voices[bank].digest, voices[bank]);
  }
  return { active: Array.from(active.values()), rows };
}

export function neuralPasses(config: SingerConfig) {
  const count = config.count ?? 1;
  if (config.mode === "independent") return count;
  if (config.harmony)
    return singerLayout(config).rows.reduce(
      (sum, row) => sum + (config.mode === "doubled" ? new Set(row).size : Math.min(row.length, 4)),
      0,
    );
  return Math.min(count, config.mode === "doubled" ? config.voices.length : 4);
}
