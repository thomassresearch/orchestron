import type { ScorePadState } from "../types";
import { gcd, readVocals, type Ratio, type HarmonyEdit, type Vocals } from "./singer";

export type Span = {
  partId: string;
  noteId: string;
  segmentId: string;
  start: Ratio;
  end?: Ratio;
  pitch: number;
  manual: boolean;
  locked: boolean;
  phrase: number;
  warnings: string[];
  soundingPitch?: number;
};
export type Plan = {
  revision: number;
  provisional: boolean;
  parts: { partId: string; banks: string[] }[];
  spans: Span[];
};
export type Action =
  | "lock"
  | "unlock"
  | "automatic"
  | "reset"
  | "join"
  | "whole"
  | { delta: number }
  | { split: number }
  | { cut: Ratio }
  | { move: Ratio };
export const value = ([a, b]: Ratio) => a / b;
export const spanKey = (s: Span) => JSON.stringify([s.partId, s.noteId, s.segmentId]);
const key = (part: string, id: string) => JSON.stringify([part, id]);

function requireEdge(ok: boolean): asserts ok {
  if (!ok) throw Error("edgeError");
}
export function ratio(n: number, d: number): Ratio {
  requireEdge(Number.isSafeInteger(n) && Number.isSafeInteger(d) && n >= 0 && n < d);
  const g = gcd(n, d);
  requireEdge(d / g <= 1000000);
  return [n / g, d / g];
}
function between([a, b]: Ratio, [c, d]: Ratio, i: number, count: number): Ratio {
  return ratio(a * d * (count - i) + c * b * i, b * d * count);
}

// Modify a detached set. A bad pitch, locked edge or malformed fraction aborts the entire gesture.
export function changeHarmony(pad: ScorePadState, lineupId: string, selection: Span[], action: Action) {
  const vocals: Vocals = { version: 1, language: "en", words: [], ...pad.vocals };
  const src = vocals.harmonyEdits;
  if (src && src.lineupId !== lineupId) throw Error("wrongLineup");
  const edits = new Map<string, HarmonyEdit>(
    (src?.edits ?? []).map((e) => [key(e.target.partId, e.noteId), structuredClone(e)]),
  );
  const groups = new Map<string, Map<string, Span>>();
  for (const s of selection) {
    const k = key(s.partId, s.noteId);
    if (!edits.has(k))
      edits.set(k, {
        target: { kind: "part", partId: s.partId },
        noteId: s.noteId,
        segments: [{ id: "whole", start: [0, 1] }],
      });
    if (!groups.has(k)) groups.set(k, new Map());
    groups.get(k)!.set(s.segmentId, s);
  }
  for (const [k, picked] of groups) {
    const record = edits.get(k)!;
    const list = record.segments;
    const indices = list.flatMap((s, i) => (picked.has(s.id) ? [i] : []));
    requireEdge(indices.length === picked.size);
    if (action === "join" || action === "whole") {
      const start = action === "whole" ? 0 : indices[0],
        end = action === "whole" ? list.length - 1 : indices[indices.length - 1];
      requireEdge(end > start && (action === "whole" || indices.length === end - start + 1));
      if (list.slice(start, end + 1).some((s) => s.locked)) throw Error("lockedPitch");
      list.splice(start + 1, end - start);
    } else if (action === "reset") {
      record.segments = list
        .filter((s, i) => !i || s.locked || list[i - 1].locked)
        .map((s) => (s.locked ? s : { id: s.id, start: s.start }));
    } else
      for (const i of indices.reverse()) {
        const s = list[i],
          resolved = picked.get(s.id)!;
        if (action === "unlock") {
          delete s.locked;
          continue;
        }
        if (action === "automatic") {
          if (!s.locked) delete s.pitch;
          continue;
        }
        if (action === "lock") {
          s.pitch = resolved.pitch;
          s.locked = true;
          continue;
        }
        if (s.locked) throw Error("lockedPitch");
        if ("delta" in action) {
          const pitch = resolved.pitch + action.delta;
          if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) throw Error("pitchLimit");
          s.pitch = pitch;
        } else {
          const end: Ratio = list[i + 1]?.start ?? [1, 1];
          if ("move" in action) {
            requireEdge(
              i > 0 && value(action.move) > value(list[i - 1].start) && value(action.move) < value(end),
            );
            if (list[i - 1].locked) throw Error("lockedPitch");
            s.start = ratio(...action.move);
          } else {
            const count = "split" in action ? action.split : 2;
            requireEdge(Number.isInteger(count) && count >= 2 && list.length + count - 1 <= 32);
            const cuts = Array.from({ length: count - 1 }, (_, j) => {
              const start = "cut" in action ? ratio(...action.cut) : between(s.start, end, j + 1, count);
              requireEdge(value(start) > value(s.start) && value(start) < value(end));
              return { ...s, start, id: crypto.randomUUID() };
            });
            list.splice(i + 1, 0, ...cuts);
          }
        }
      }
    if (record.segments.length === 1 && record.segments[0].pitch === undefined) edits.delete(k);
  }
  if (edits.size) vocals.harmonyEdits = { version: 1, lineupId, edits: [...edits.values()] };
  else delete vocals.harmonyEdits;
  return { ...pad, ...readVocals(vocals, pad.notes) };
}
