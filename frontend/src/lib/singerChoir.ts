import type { SequencerInstrumentBinding, SequencerState } from "../types";
import { activeParts, type SingerConfig, type SingerHarmony, type HarmonyPart, type Vocals } from "./singer";
export type Pin = SingerConfig["voices"][number];

export function voicePin({ bankId, version, digest, adapterRevision }: Pin): Pin {
  return { bankId, version, digest, adapterRevision };
}

export const partKey = (p: HarmonyPart, i: number) => p.partId ?? "part-" + i;
export function lineup(config: SingerConfig, owner: string): SingerHarmony {
  const h: SingerHarmony = config.harmony ?? {
    version: 1,
    method: "diatonic",
    parts: [{ interval: 0, levelDb: 0 }],
  };
  if (h.version === 2) return structuredClone(h);
  const ids = h.parts.map(partKey);
  return {
    ...h,
    version: 2,
    lineupId: owner,
    enabledPartIds: ids,
    activationOrder: ids,
    parts: h.parts.map((p, i) => ({
      ...p,
      partId: ids[i],
      memberIds: Array.from(
        { length: Math.ceil(((config.count ?? 1) - i) / ids.length) },
        (_, j) => ids[i] + "-" + j,
      ),
    })),
  };
}
// Keep v1 sessions untouched until a pattern actually owns edits. This projection
// belongs to persistence so a cancelled local draft never mutates the shared rack.
export function withLineupIds(seq: SequencerState, bindings: SequencerInstrumentBinding[]) {
  if (!bindings.some((b) => b.singer && b.singer.harmony?.version !== 2)) return bindings;
  const owners = new Set<string>();
  for (const track of seq.scoreTracks)
    for (const pad of track.pads) {
      if (pad.vocals?.expressionOverrides) owners.add(pad.vocals.expressionOverrides.lineupId);
      if (pad.vocals?.harmonyEdits) owners.add(pad.vocals.harmonyEdits.lineupId);
    }
  for (const lane of seq.clipArrangement?.lanes ?? [])
    for (const def of lane.definitions) {
      if (def.kind === "pattern" && def.source === "score") {
        if (def.payload.vocals?.harmonyEdits) owners.add(def.payload.vocals.harmonyEdits.lineupId);
        if (def.payload.vocals?.expressionOverrides) owners.add(def.payload.vocals.expressionOverrides.lineupId);
      }
    }
  return bindings.map((b) =>
    b.singer && b.singer.harmony?.version !== 2 && owners.has(b.id)
      ? { ...b, singer: { ...b.singer, harmony: lineup(b.singer, b.id) } }
      : b,
  );
}

export function activeMembers(part: HarmonyPart, size: number) {
  const chosen = new Set((part.memberOrder ?? part.memberIds!).slice(0, size));
  return part.memberIds!.filter((m) => chosen.has(m));
}

export function requiresGuide(
  config: SingerConfig | undefined,
  owner: string,
  lyrics: Vocals | undefined,
  notes: { id: string; velocity?: number; startTicks?: number; durationTicks?: number }[],
  length = Infinity,
) {
  const h = config?.harmony;
  if (!h?.reference) return false;
  const parts = activeParts(h, config?.count ?? 1)
    .map(partKey)
    .slice(1);
  if (!parts.length) return false;
  const edits = lyrics?.harmonyEdits;
  if (!edits || edits.lineupId !== (h.lineupId ?? owner)) return true;
  const index = new Map(
    edits.edits.map((e) => [
      JSON.stringify([e.target.partId, e.target.kind === "member" ? e.target.memberId : null, e.noteId]),
      e,
    ]),
  );
  const live = activeParts(lineup(config!, owner), config?.count ?? 1);
  const counts = singerLayout(config).rows;
  const silent = new Set(lyrics?.silentNoteIds);
  return notes.some(
    (n) =>
      n.velocity !== 0 &&
      (n.startTicks ?? 0) < length &&
      !silent.has(n.id) &&
      parts.some((id) => {
        const part = live.find((p) => p.partId === id)!;
        const shared = index.get(JSON.stringify([id, null, n.id]));
        const segments =
          shared && "segments" in shared
            ? shared.segments
            : [{ id: "whole", start: [0, 1], pitch: undefined, generatedPitch: undefined }];
        return segments.some((s, k) => {
          const left = s.start[0] / s.start[1],
            next = segments[k + 1]?.start;
          if (s.pitch !== undefined || s.generatedPitch !== undefined || (n.startTicks ?? 0) + (n.durationTicks ?? 1) * left >= length)
            return false;
          return activeMembers(part, counts[live.indexOf(part)]?.length ?? 1).some((member) => {
            const record = index.get(JSON.stringify([id, member, n.id]));
            if (!record) return true;
            if ("overrides" in record) return !record.overrides.some((o) => o.segmentId === s.id);
            return record.segments.some(
              (t) =>
                t.pitch === undefined &&
                t.start[0] / t.start[1] >= left &&
                (!next || t.start[0] / t.start[1] < next[0] / next[1]),
            );
          });
        });
      }),
  );
}
export function sizeChange(config: SingerConfig, count: number, owner?: string): SingerConfig {
  count = Math.max(1, count);
  const h = config.harmony;
  if (h && (h.version === 2 || (owner && count !== (config.count ?? 1)))) {
    const next = lineup(config, owner ?? h.lineupId!);
    next.choirMode = config.mode && config.mode !== "solo" ? config.mode : (next.choirMode ?? "hybrid");
    const parts = activeParts(next, count);
    const used = new Set(next.parts.flatMap((p) => p.memberIds));
    parts.forEach((p, i) => {
      for (let n = p.memberIds!.length; n < Math.ceil((count - i) / parts.length); n++) {
        let id = p.partId + "-" + n;
        if (used.has(id) || new TextEncoder().encode(id).length > 128) {
          let suffix = 0;
          do {
            id = "member-" + i + "-" + n + "-" + suffix++;
          } while (used.has(id));
        }
        used.add(id);
        p.memberIds!.push(id);
        p.memberOrder?.push(id);
      }
    });
    return { ...config, count, harmony: next, mode: count === 1 ? "solo" : next.choirMode };
  }
  count = Math.max(count, h?.parts.length ?? 1);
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
  const parts = config?.harmony && activeParts(config.harmony, count);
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
