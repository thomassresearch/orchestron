import type { ScoreNoteState } from "../types";
import type { Vocals } from "./singer";
import type { Part } from "./singerLyrics";

export type Attack = { note: ScoreNoteState; position: number };

export function tickAt({ note, position }: Attack) {
  return note.startTicks + (note.durationTicks * position) / 10000;
}

// Drag the boundary between syllables. Only the two adjacent syllables may
// trade continuations. Other lyrics, rests, expression and Score notes stay put.
export function moveAttack(v: Vocals, notes: ScoreNoteState[], id: string, target: Attack, secondsPerTick?: number): Vocals | undefined {
  if (!Number.isInteger(target.position) || target.position < 0 || target.position >= 10000) return;
  const byId = new Map(notes.map((n) => [n.id, n]));
  const parts = v.words.flatMap((w) => w.syllables).filter((s) => byId.has(s.noteIds[0]));
  const index = parts.findIndex((s) => s.id === id);
  const current = parts[index],
    previous = parts[index - 1],
    next = parts[index + 1];
  if (!current || !byId.has(target.note.id)) return;
  const start = (s: Part) => tickAt({ note: byId.get(s.noteIds[0])!, position: s.startPosition ?? 0 });
  const at = tickAt(target);
  if ((previous && at <= start(previous)) || (next && at >= start(next))) return;

  const affected = new Set([...(previous?.noteIds ?? []), ...current.noteIds, target.note.id]);
  if ([...affected].some((key) => !byId.has(key))) return;
  const before: string[] = [],
    after: string[] = [];
  const silent = new Set(v.silentNoteIds);
  let last: ScoreNoteState | undefined;
  for (const n of notes) {
    if (!affected.has(n.id)) continue;
    const end = last && last.startTicks + last.durationTicks;
    if (end !== undefined && end > n.startTicks) return;
    const boundary = n.id === target.note.id;
    if (boundary) after.push(n.id);
    else if (after.length && end === n.startTicks && after[after.length - 1] === last?.id) after.push(n.id);
    if (
      previous &&
      (!after.length || (boundary && target.position > 0)) &&
      (n.id === previous.noteIds[0] || (end === n.startTicks && before[before.length - 1] === last?.id))
    ) {
      before.push(n.id);
    }
    if (before[before.length - 1] === n.id || after[after.length - 1] === n.id) silent.delete(n.id);
    else silent.add(n.id);
    last = n;
  }
  if (!after.length || (previous && !before.length)) return;
  // Reserve one Singer model frame for a new hold, independent of zoom.
  // Never remove a syllable's first note or a deliberate gap before a word.
  if (secondsPerTick && before.length > 1 && before[before.length - 1] === target.note.id &&
      (at - target.note.startTicks) * secondsPerTick < 512 / 44100) {
    before.pop();
    target = { ...target, position: 0 };
  }
  if (target.note.id === current.noteIds[0] && target.position === (current.startPosition ?? 0)) return v;
  const updated = structuredClone(v);
  // A later attack can still own the tail of a vacated note.
  for (const s of parts) {
    if (s.id === previous?.id || s.id === id) continue;
    for (const note of s.noteIds) silent.delete(note);
  }
  for (const word of updated.words) {
    for (const s of word.syllables) {
      if (s.id === previous?.id) s.noteIds = before;
      if (s.id !== id) continue;
      s.noteIds = after;
      delete s.needsAttack;
      if (target.position) s.startPosition = target.position;
      else delete s.startPosition;
    }
  }
  if (silent.size || v.silentNoteIds) updated.silentNoteIds = [...silent];
  return updated;
}
