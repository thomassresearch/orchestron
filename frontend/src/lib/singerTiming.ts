import type { ScoreNoteState } from "../types";
import type { Vocals } from "./singer";
import type { LyricLink, Part, Word } from "./singerLyrics";

export type Attack = { note: ScoreNoteState; position: number };
const frameSeconds = 512 / 44100;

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
      (at - target.note.startTicks) * secondsPerTick < frameSeconds) {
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

type Span = {
  part: Part;
  notes: ScoreNoteState[];
  start: number;
  end: number;
  previous?: Span;
  next?: Span;
};

// A shared boundary can be within a note or between two touching notes.
// A rest, a missing link or an explicit phrase break stops the chain.
export function lyricSpans(notes: ScoreNoteState[], labels: Map<string, LyricLink[]>) {
  const spans = new Map<Part, Span>();
  let last: Span | undefined;
  for (const note of notes) {
    const entries = labels.get(note.id) ?? [];
    for (const [i, { part, word, held, position }] of entries.entries()) {
      const start = tickAt({ note, position });
      const end = tickAt({ note, position: entries[i + 1]?.position ?? 10000 });
      if (held) {
        if (last?.part === part && last.end === start) {
          last.notes.push(note);
          last.end = end;
        } else last = undefined;
        continue;
      }
      const span: Span = { part, notes: [note], start, end };
      if (last?.end === start && !(word.breakBefore && word.syllables[0] === part)) {
        span.previous = last;
        last.next = span;
      }
      spans.set(part, span);
      last = span;
    }
  }
  return spans;
}

// Move every shared boundary by one offset. At a phrase end the outer
// boundary stays put. Only the immediately adjacent syllables trade time.
export function moveWord(word: Word, spans: Map<Part, Span>, delta: number, secondsPerTick: number) {
  const range: Span[] = [];
  for (const part of word.syllables) {
    const span = spans.get(part);
    if (!span || (range.length && range[range.length - 1].next !== span)) return;
    range.push(span);
  }
  const first = range[0], last = range[range.length - 1];
  if (!first.previous && !last.next) return;
  if (first.previous) range.unshift(first.previous);
  if (last.next) range.push(last.next);
  if (range.some(s => s.part.needsAttack || s.notes.length !== s.part.noteIds.length)) return;

  const left = range[0], right = range[range.length - 1];
  const frame = Math.max(1, frameSeconds / secondsPerTick);
  const min = Math.min(0, left.start + frame - left.end);
  const max = Math.max(0, right.end - frame - right.start);
  delta = Math.max(min, Math.min(max, delta));
  if (!delta) return;
  const notes = [...new Set(range.flatMap(s => s.notes))];

  // Snap the whole word together if a pitch change would leave a tiny hold.
  let n = 0;
  for (let i = 1; i < range.length; i++) {
    const tick = range[i].start + delta;
    while (n + 1 < notes.length && notes[n + 1].startTicks <= tick) n++;
    const gap = tick - notes[n].startTicks;
    const previous = i === 1 ? left.start : range[i - 1].start + delta;
    if (gap > 0 && gap < frame && delta - gap >= min && notes[n].startTicks > previous) {
      delta -= gap;
      break;
    }
  }
  if (!delta) return;

  // Round before assigning holds. A start that rounds to zero must not
  // share the note with a zero-length continuation of the previous syllable.
  n = 0;
  const attacks = range.map((span, i) => {
    const start = span.start + (i ? delta : 0);
    while (n + 1 < notes.length && notes[n + 1].startTicks <= start) n++;
    let position = Math.round((start - notes[n].startTicks) * 10000 / notes[n].durationTicks);
    if (position === 10000 && n + 1 < notes.length) {
      n++;
      position = 0;
    }
    return { index: n, position, tick: tickAt({ note: notes[n], position }) };
  });
  const changes = new Map<Part, Part>();
  for (const [i, span] of range.entries()) {
    const { index, position, tick } = attacks[i], next = attacks[i + 1];
    if (tick >= (next?.tick ?? right.end)) return;
    const stop = next ? next.index + (next.position ? 1 : 0) : notes.length;
    const part = { ...span.part, noteIds: notes.slice(index, stop).map(note => note.id) };
    if (position) part.startPosition = position;
    else delete part.startPosition;
    changes.set(span.part, part);
  }
  const start = attacks[first.previous ? 1 : 0].tick;
  const end = last.next ? attacks[attacks.length - 1].tick : last.end;
  if (start === first.start && end === last.end) return;
  return { changes, start, end, left: first.previous, right: last.next };
}

export function applyWordMove(v: Vocals, changes: Map<Part, Part>): Vocals {
  return {
    ...v,
    words: v.words.map(word => word.syllables.some(s => changes.has(s))
      ? { ...word, syllables: word.syllables.map(s => changes.get(s) ?? s) }
      : word),
  };
}
