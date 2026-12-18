import { isRecord } from "./isRecord";
import type { GenAudioAssetRef } from "../types";

// Older GEN files also allowed decimal strings. SoundFont and analysis files used integer strings.
function assetSize(raw: unknown, source: "gen" | "sfload") {
  if (typeof raw === "string") {
    const pattern = source === "gen" ? /^[-+]?(?:\d+\.?\d*|\.\d+)$/ : /^[-+]?\d+$/;
    if (!pattern.test(raw.trim())) return 1;
    raw = Number(raw);
  }
  return typeof raw === "number" && Number.isFinite(raw) ? Math.max(1, Math.round(raw)) : 1;
}

export function parseSampleAsset(value: unknown, source: "gen" | "sfload"): GenAudioAssetRef | null {
  if (!isRecord(value)) return null;
  const assetId = typeof value.asset_id === "string" ? value.asset_id.trim() : "";
  const originalName = typeof value.original_name === "string" ? value.original_name.trim() : "";
  const storedName = typeof value.stored_name === "string" ? value.stored_name.trim() : "";
  if (!assetId || !originalName || !storedName) return null;
  return {
    asset_id: assetId,
    original_name: originalName,
    stored_name: storedName,
    content_type: typeof value.content_type === "string" ? value.content_type : "application/octet-stream",
    size_bytes: assetSize(value.size_bytes, source)
  };
}
