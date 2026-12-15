import { isRecord } from "./isRecord";
import { parseSampleAsset } from "./audioAsset";
import type { GenAudioAssetRef, JsonObject, JsonValue } from "../types";

export const SFLOAD_NODES_LAYOUT_KEY = "sfload_nodes";

export interface SfloadNodeConfig {
  sampleAsset: GenAudioAssetRef | null;
  samplePath: string;
}

type SfloadNodeConfigMap = Record<string, SfloadNodeConfig>;

export function defaultSfloadNodeConfig(): SfloadNodeConfig {
  return {
    sampleAsset: null,
    samplePath: ""
  };
}

export function normalizeSfloadNodeConfig(raw: unknown): SfloadNodeConfig {
  if (!isRecord(raw)) {
    return defaultSfloadNodeConfig();
  }

  return {
    sampleAsset: parseSampleAsset(raw.sampleAsset, "sfload"),
    samplePath: typeof raw.samplePath === "string" ? raw.samplePath : ""
  };
}

export function readSfloadNodeConfigMap(uiLayout: JsonObject, layoutKey = SFLOAD_NODES_LAYOUT_KEY): SfloadNodeConfigMap {
  const raw = uiLayout[layoutKey];
  if (!isRecord(raw)) {
    return {};
  }

  const result: SfloadNodeConfigMap = {};
  for (const [nodeId, value] of Object.entries(raw)) {
    if (!nodeId.trim()) {
      continue;
    }
    result[nodeId] = normalizeSfloadNodeConfig(value);
  }
  return result;
}

export function getSfloadNodeConfig(uiLayout: JsonObject, nodeId: string, layoutKey = SFLOAD_NODES_LAYOUT_KEY): SfloadNodeConfig {
  const map = readSfloadNodeConfigMap(uiLayout, layoutKey);
  return map[nodeId] ? normalizeSfloadNodeConfig(map[nodeId]) : defaultSfloadNodeConfig();
}

export function writeSfloadNodeConfigMap(uiLayout: JsonObject, map: SfloadNodeConfigMap, layoutKey = SFLOAD_NODES_LAYOUT_KEY): JsonObject {
  const nextLayout: JsonObject = { ...uiLayout };
  const entries = Object.entries(map);
  if (entries.length === 0) {
    delete nextLayout[layoutKey];
    return nextLayout;
  }

  const rawMap: Record<string, JsonValue> = {};
  for (const [nodeId, config] of entries) {
    rawMap[nodeId] = sfloadNodeConfigToJson(config);
  }
  nextLayout[layoutKey] = rawMap;
  return nextLayout;
}

export function setSfloadNodeConfig(uiLayout: JsonObject, nodeId: string, config: SfloadNodeConfig | null, layoutKey = SFLOAD_NODES_LAYOUT_KEY): JsonObject {
  const current = readSfloadNodeConfigMap(uiLayout, layoutKey);
  const next = { ...current };
  if (!config) {
    delete next[nodeId];
  } else {
    next[nodeId] = normalizeSfloadNodeConfig(config);
  }
  return writeSfloadNodeConfigMap(uiLayout, next, layoutKey);
}

function sfloadNodeConfigToJson(config: SfloadNodeConfig): JsonValue {
  return {
    sampleAsset: config.sampleAsset ? { ...config.sampleAsset } : null,
    samplePath: config.samplePath
  } satisfies JsonObject;
}
