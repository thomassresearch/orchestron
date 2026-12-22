import type { ScorePadState } from "../types";
import {
  gcd,
  readVocals,
  type Ratio,
  packEdits,
  type EditRecord,
  type HarmonySegment,
  type InheritedPitchEdit,
  type Vocals,
} from "./singer";

export type Span = {
  partId: string;
  memberId?: string;
  ownTiming?: boolean;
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
  parts: { partId: string; banks: string[]; members?: string[] }[];
  passes?: number[];
  spans: Span[];
};
export type Action =
  | "lock"
  | "unlock"
  | "follow"
  | "freeze"
  | "automatic"
  | "reset"
  | "join"
  | "whole"
  | { delta: number }
  | { split: number }
  | { cut: Ratio }
  | { move: Ratio };
export const value = ([a, b]: Ratio) => a / b;
export const spanKey = (s: Span) => JSON.stringify([s.partId, s.memberId, s.noteId, s.segmentId]);
const key = (part: string, id: string, member?: string) => JSON.stringify([part, id, member]);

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

// Index linked children once so a bulk reset never searches every other note.
class Records extends Map<string, EditRecord> {
  readonly children = new Map<string, string[]>();
  constructor(rows: EditRecord[]) {
    super();
    for (const row of rows) {
      const e = structuredClone(row);
      const k = key(e.target.partId, e.noteId, e.target.kind === "member" ? e.target.memberId : undefined);
      this.set(k, e);
      if ("overrides" in e) {
        const parent = key(e.target.partId, e.noteId);
        if (!this.children.has(parent)) this.children.set(parent, []);
        this.children.get(parent)!.push(k);
      }
    }
  }
}
type Overrides = InheritedPitchEdit["overrides"];
export type Resolution = "preserve" | "first" | "last" | "inherit";
export class MemberConflict extends Error {
  readonly members = new Map<string, Set<number>>();
  locked = false;

  constructor() {
    super("memberConflict");
  }
}

function records(pad: ScorePadState, lineupId: string): Records {
  const src = pad.vocals?.harmonyEdits;
  if (src && src.lineupId !== lineupId) throw Error("wrongLineup");
  return new Records(src?.edits ?? []);
}

function commit(pad: ScorePadState, lineupId: string, edits: Records) {
  const vocals: Vocals = { version: 1, language: "en", words: [], ...pad.vocals };
  if (edits.size) vocals.harmonyEdits = packEdits(lineupId, [...edits.values()]);
  else delete vocals.harmonyEdits;
  return { ...pad, ...readVocals(vocals, pad.notes) };
}

// Store the authored pitches, never the sounding pitches of a transposed repeat.
// Keep generated notes distinct from manual anchors, even when both share a timeline.
function rememberGenerated(edits: Records, backing: Span[]) {
  for (const span of backing) {
    if (span.memberId || span.manual) continue;
    const { partId, noteId, segmentId, pitch } = span;
    const k = key(partId, noteId);
    const segments = sharedLine(edits, partId, noteId);
    const segment = segments.find((s) => s.id === segmentId);
    requireEdge(!!segment && segment.pitch === undefined);
    segment.generatedPitch = pitch;
    if (!edits.has(k)) edits.set(k, { target: { kind: "part", partId }, noteId, segments });
  }
}

export function regenerationDraft(pad: ScorePadState, lineupId: string, backing: Span[]) {
  const edits = records(pad, lineupId);
  for (const s of backing) {
    if (s.manual || s.memberId) continue;
    const segment = sharedLine(edits, s.partId, s.noteId).find((v) => v.id === s.segmentId);
    if (segment) delete segment.generatedPitch;
  }
  return commit(pad, lineupId, edits);
}

export function saveGenerated(pad: ScorePadState, lineupId: string, backing: Span[]) {
  const edits = records(pad, lineupId);
  rememberGenerated(edits, backing);
  return commit(pad, lineupId, edits);
}

function sharedLine(edits: Records, part: string, note: string): HarmonySegment[] {
  const shared = edits.get(key(part, note));
  return shared && "segments" in shared ? shared.segments : [{ id: "whole", start: [0, 1] }];
}
function individual(shared: HarmonySegment[], overrides: Overrides = []): HarmonySegment[] {
  return shared.map(({ id, start }) => {
    const o = overrides.find((v) => v.segmentId === id);
    return { id, start, ...(o ? { pitch: o.pitch, ...(o.locked ? { locked: true as const } : {}) } : {}) };
  });
}
function linked(line: HarmonySegment[]): Overrides {
  return line.flatMap((s) =>
    s.pitch === undefined
      ? []
      : [{ segmentId: s.id, pitch: s.pitch, ...(s.locked ? { locked: true as const } : {}) }],
  );
}
function at(line: HarmonySegment[], start: Ratio) {
  return [...line].reverse().find((s) => value(s.start) <= value(start))!;
}
function end(line: HarmonySegment[], i: number) {
  return line[i + 1] ? value(line[i + 1].start) : 1;
}

// Reconcile the full set of dependents, including inactive singers, before publishing a shared edit.
function rebase(
  edits: Records,
  partId: string,
  noteId: string,
  old: HarmonySegment[],
  next: HarmonySegment[],
  resolution: Resolution | undefined,
  conflicts: MemberConflict,
) {
  if (
    old.length === next.length &&
    old.every((s, i) => s.id === next[i].id && value(s.start) === value(next[i].start))
  )
    return;
  for (const k of edits.children.get(key(partId, noteId)) ?? []) {
    const record = edits.get(k);
    if (!record || !("overrides" in record)) continue;
    const original = individual(old, record.overrides);
    const affected = original.filter(
      (s, i) =>
        s.locked &&
        !next.some((n, j) => value(n.start) === value(s.start) && end(next, j) === end(original, i)),
    );
    const locked = affected.length > 0;
    const mapped = next.map(({ id, start }, i) => {
      // Moving a boundary retains its segment ID. New children sample their ancestor.
      const first = original.find((s) => s.id === id) ?? at(original, start);
      const merged = original.filter(
        (s) =>
          value(s.start) > value(start) && value(s.start) < end(next, i) && !next.some((n) => n.id === s.id),
      );
      const ambiguous = merged.some((s) => s.pitch !== first.pitch);
      if (ambiguous) affected.push(first, ...merged);
      const token = ambiguous && resolution === "last" ? merged[merged.length - 1] : first;
      return {
        id,
        start,
        ...(ambiguous && resolution === "inherit"
          ? {}
          : token.pitch !== undefined
            ? { pitch: token.pitch, locked: token.locked }
            : {}),
      };
    });
    if (affected.length) {
      const member = record.target.memberId;
      const pitches = conflicts.members.get(member) ?? new Set<number>();
      for (const s of affected) if (s.pitch !== undefined) pitches.add(s.pitch);
      conflicts.members.set(member, pitches);
      conflicts.locked ||= locked;
      if (!resolution) continue;
      if (resolution === "preserve") {
        edits.set(k, { target: record.target, noteId, segments: original });
        continue;
      }
      if (locked) throw Error("lockedPitch");
    }
    record.overrides = linked(mapped);
    if (!record.overrides.length) edits.delete(k);
  }
}

function modify(
  list: HarmonySegment[],
  picked: Map<string, Span>,
  action: Exclude<Action, "follow" | "freeze">,
) {
  const indices = list.flatMap((s, i) => (picked.has(s.id) ? [i] : []));
  requireEdge(indices.length === picked.size);
  if (action === "join" || action === "whole") {
    const start = action === "whole" ? 0 : indices[0],
      end = action === "whole" ? list.length - 1 : indices[indices.length - 1];
    requireEdge(end > start && (action === "whole" || indices.length === end - start + 1));
    if (list.slice(start, end + 1).some((s) => s.locked)) throw Error("lockedPitch");
    list.splice(start + 1, end - start);
  } else if (action === "reset") {
    list = list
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
        if (!s.locked) {
          delete s.pitch;
          delete s.generatedPitch;
        }
        continue;
      }
      if (action === "lock") {
        delete s.generatedPitch;
        s.pitch = resolved.pitch;
        s.locked = true;
        continue;
      }
      if (s.locked) throw Error("lockedPitch");
      if ("delta" in action) {
        const pitch = resolved.pitch + action.delta;
        if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) throw Error("pitchLimit");
        delete s.generatedPitch;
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

  return list;
}

// One transaction per gesture. Inherited pitch changes stay sparse until the first timing edit.
export function changeHarmony(
  pad: ScorePadState,
  lineupId: string,
  selection: Span[],
  action: Action,
  resolution?: Resolution,
  backing: Span[] = [],
) {
  const edits = records(pad, lineupId);
  if (selection.some((s) => !s.memberId)) rememberGenerated(edits, backing);
  const conflicts = new MemberConflict();
  const groups = new Map<string, Map<string, Span>>();
  for (const s of selection) {
    const k = key(s.partId, s.noteId, s.memberId);
    if (!groups.has(k)) groups.set(k, new Map());
    groups.get(k)!.set(s.segmentId, s);
  }
  for (const [k, picked] of groups) {
    const { partId, noteId, memberId } = Array.from(picked.values())[0];
    const old = sharedLine(edits, partId, noteId);
    if (memberId) {
      const target = { kind: "member" as const, partId, memberId };
      const record = edits.get(k);
      const owns = record && "segments" in record;
      let line = owns
        ? record.segments
        : individual(old, record && "overrides" in record ? record.overrides : []);
      if (action === "reset") {
        if (line.some((s) => s.locked)) throw Error("lockedPitch");
        edits.delete(k);
        continue;
      }
      if (action === "follow") {
        if (line.some((s) => s.locked)) throw Error("lockedPitch");
        const source = line;
        line = old.map(({ id, start }) => ({ id, start, pitch: at(source, start).pitch }));
      } else line = modify(line, picked, action === "freeze" ? "lock" : action);
      const own =
        action !== "follow" &&
        (owns ||
          action === "freeze" ||
          action === "whole" ||
          action === "join" ||
          (typeof action === "object" && !("delta" in action)));
      const overrides = linked(line);
      if (own) edits.set(k, { target, noteId, segments: line });
      else if (overrides.length) edits.set(k, { target, noteId, overrides });
      else edits.delete(k);
    } else {
      if (action === "follow" || action === "freeze") throw Error("edgeError");
      const line = modify(structuredClone(old), picked, action);
      const empty = line.length === 1 && line[0].pitch === undefined && line[0].generatedPitch === undefined;
      if (empty) edits.delete(k);
      else edits.set(k, { target: { kind: "part", partId }, noteId, segments: line });
      rebase(edits, partId, noteId, old, sharedLine(edits, partId, noteId), resolution, conflicts);
    }
  }
  if (conflicts.members.size && !resolution) throw conflicts;
  return commit(pad, lineupId, edits);
}

// Copy or promote whole selected source notes, preserving the heard source pitches.
export function transferLine(
  pad: ScorePadState,
  lineupId: string,
  spans: Span[],
  destinations: (string | undefined)[],
  resolution?: Resolution,
  backing: Span[] = [],
) {
  const edits = records(pad, lineupId);
  if (destinations.includes(undefined)) rememberGenerated(edits, backing);
  const conflicts = new MemberConflict();
  const partId = spans[0].partId;
  const notes = new Map<string, HarmonySegment[]>();
  for (const s of spans) {
    if (!notes.has(s.noteId)) notes.set(s.noteId, []);
    notes.get(s.noteId)!.push({ id: crypto.randomUUID(), start: s.start, pitch: s.pitch });
  }
  for (const memberId of destinations)
    for (const [noteId, segments] of notes) {
      const k = key(partId, noteId, memberId);
      const record = edits.get(k);
      if (record && ("segments" in record ? record.segments : record.overrides).some((s) => s.locked))
        throw Error("lockedPitch");
      const target = memberId
        ? { kind: "member" as const, partId, memberId }
        : { kind: "part" as const, partId };
      if (!memberId)
        rebase(edits, partId, noteId, sharedLine(edits, partId, noteId), segments, resolution, conflicts);
      edits.set(k, { target, noteId, segments: structuredClone(segments) });
    }
  if (conflicts.members.size && !resolution) throw conflicts;
  return commit(pad, lineupId, edits);
}
