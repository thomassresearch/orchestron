import type { SingerConfig } from "./singer";
export type Pin = SingerConfig["voices"][number];

export function voicePin({ bankId, version, digest, adapterRevision }: Pin): Pin {
  return { bankId, version, digest, adapterRevision };
}

export function sizeChange(config: SingerConfig, count: number): SingerConfig {
  return {
    ...config,
    count,
    mode: count === 1 ? "solo" : config.mode && config.mode !== "solo" ? config.mode : "hybrid",
  };
}

export function neuralPasses(config: SingerConfig) {
  const count = config.count ?? 1;
  if (config.mode === "independent") return count;
  return Math.min(count, config.mode === "doubled" ? config.voices.length : 4);
}
