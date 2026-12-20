import type { ScoreNoteState, ScorePadState } from "../types";
import type { Vocals } from "./singer";

export type Word = Vocals["words"][number];
export type Part = Word["syllables"][number];
export type Expression = NonNullable<Vocals["expression"]>[number];
export const byTime = (a: ScoreNoteState, b: ScoreNoteState) =>
  a.startTicks - b.startTicks || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);

export function audibleNotes(notes: ScoreNoteState[], length: number) {
  return notes.filter(n => n.startTicks < length && n.velocity > 0)
    .map(n => n.startTicks + n.durationTicks > length ? { ...n, durationTicks: length - n.startTicks } : n)
    .sort(byTime);
}
export function alphabetFor(language: Vocals["language"]) {
  return language === "en" ? "arpabet-1" : "marzipan-1";
}

export type LyricLink = { word: Word; part: Part; held: boolean; position: number };

export function links(v: Vocals) {
  const map = new Map<string, LyricLink[]>();
  for (const word of v.words)
    for (const part of word.syllables)
      part.noteIds.forEach((id, i) => {
        const list = map.get(id) ?? [];
        list.push({ word, part, held: i > 0, position: i ? 0 : (part.startPosition ?? 0) });
        map.set(id, list);
      });
  return map;
}

export function readiness(notes: ScoreNoteState[], v: Vocals) {
  const mapped = links(v),
    silent = new Set(v.silentNoteIds);
  let last: ScoreNoteState | undefined,
    previous = -1;
  const order = new Map(v.words.flatMap((w) => w.syllables).map((s, i) => [s.id, i]));
  for (const note of notes) {
    if (silent.has(note.id)) continue;
    const entries = mapped.get(note.id);
    if (!entries) return { problem: "missing" as const, note };
    const end = last ? last.startTicks + last.durationTicks : 0;
    if (note.startTicks < end) return { problem: "overlap" as const, note };
    for (const link of entries) {
      const index = order.get(link.part.id)!;
      if (
        index < previous ||
        link.part.needsAttack ||
        (link.held && (index !== previous || end !== note.startTicks))
      )
        return { problem: "attack" as const, note };
      previous = index;
    }
    last = note;
  }
  // The renderer skips completely unused words but needs every part of a sung word.
  const audible = new Map(notes.map(n => [n.id, n]));
  for (const word of v.words) {
    const attacks = word.syllables.map(s => audible.get(s.noteIds[0]));
    const note = attacks.find(n => n !== undefined);
    if (note && attacks.includes(undefined)) return { problem: "incomplete" as const, note, word };
  }
}

export function lyricLine(words: Word[]) {
  return words
    .map(
      (word) =>
        word.syllables.map((s) => (s.text.includes(" ") ? "/" + s.text + "/" : s.text)).join("-") +
        " +".repeat(Math.max(0, word.syllables[word.syllables.length - 1].noteIds.length - 1)),
    )
    .join(" ");
}

// The dictionary supplies phone groups, not spelling boundaries. These editable labels
// only divide the display text. The renderer still transcribes the original whole word.
function fragments(word: string, count: number) {
  const chars = Array.from(word);
  if (count <= 1 || count > chars.length) return [word];
  const vowels = chars.flatMap((c, i) => (/[aeiouyäöü]/iu.test(c) ? [i] : []));
  const pieces = [];
  let start = 0;
  for (let i = 1; i < count; i++) {
    const end =
      vowels.length === count ? Math.max(vowels[i - 1] + 1, vowels[i] - 1) : Math.round((i * chars.length) / count);
    pieces.push(chars.slice(start, end).join(""));
    start = end;
  }
  return [...pieces, chars.slice(start).join("")];
}

// A spelling change can turn one sustained sound into one syllable per note.
// Keep the first attack and its timing, and leave explicit pronunciations alone.
export function splitHeldWord(word: Word, count: number): Word | undefined {
  const [part] = word.syllables;
  if (word.syllables.length !== 1 || count < 2 || part.noteIds.length !== count ||
      part.needsAttack || part.overrides?.length) return;
  const labels = fragments(word.text, count);
  if (labels.length !== count) return;
  return {
    ...word,
    syllables: labels.map((text, i) => ({
      ...(i ? { id: crypto.randomUUID() } : part),
      text, noteIds: [part.noteIds[i]],
    })),
  };
}

// Read only missing attacks, newest first. Never bring historical notes or text into the draft.
export function recoverStarts(words: Word[], revisions: Iterable<Vocals>) {
  const missing = new Map<string, string>();
  for (const w of words) for (const s of w.syllables) {
    if (!s.noteIds.length || s.needsAttack) missing.set(s.id, w.id);
  }
  const starts = new Map<string, number>();
  if (!missing.size) return starts;
  for (const v of revisions) {
    for (const w of v.words) for (const s of w.syllables) {
      if (!s.noteIds.length || s.needsAttack || missing.get(s.id) !== w.id) continue;
      starts.set(s.id, s.startPosition ?? 0);
      missing.delete(s.id);
    }
    if (!missing.size) break;
  }
  return starts;
}

type PreviewOptions = { counts?: Map<string, number>; existing?: Word[]; fit?: boolean; recovered?: Map<string, number> };

function coversInOrder(parts: Part[], notes: ScoreNoteState[]) {
  let index = -1;
  for (const part of parts) {
    if (part.needsAttack || !part.noteIds.length) return false;
    for (const [i, id] of part.noteIds.entries()) {
      if (id === notes[index]?.id) continue;
      const previous = notes[index];
      const next = notes[++index];
      if (next?.id !== id || (i > 0 && previous.startTicks + previous.durationTicks !== next.startTicks)) return false;
    }
  }
  return index + 1 === notes.length;
}

// Interpolate new attacks between compatible manual starts. A continuation
// (null) always owns the beginning of its note.
function spaceAttacks(slot: (Part | null)[], positions: Map<Part, number>) {
  let anchor = 0, start = 0;
  const head = slot[0];
  const first = head && positions.get(head);
  if (first && head.noteIds.length && first <= 10000 - slot.length) {
    head.startPosition = first;
    start = first;
  }
  for (let i = 1; i <= slot.length; i++) {
    const end = i === slot.length ? 10000 : positions.get(slot[i]!);
    if (end === undefined || end - start < i - anchor || 10000 - end < slot.length - i) continue;
    for (let j = anchor + 1; j <= i && j < slot.length; j++) {
      slot[j]!.startPosition = start + Math.round(((end - start) * (j - anchor)) / (i - anchor));
    }
    anchor = i;
    start = end;
  }
}

export function previewLyrics(
  line: string,
  notes: ScoreNoteState[],
  alphabet: string,
  options: PreviewOptions = {},
) {
  const words: Word[] = [];
  const holds = new Map<Part, number[]>();
  for (const match of line.matchAll(/\/[^/\n]*\/|\S+/gu)) {
    const token = match[0],
      at = match.index!;
    if (token === "+") {
      const prev = words[words.length - 1]?.syllables.slice(-1)[0];
      if (!prev) return { at, problem: "attack" as const };
      const offsets = holds.get(prev) ?? [];
      offsets.push(at);
      holds.set(prev, offsets);
      continue;
    }
    const manual = token.startsWith("/") && token.endsWith("/");
    const spelling = manual ? token.slice(1, -1).trim() : token.replace(/[,.!?]+$/u, "");
    const parts = manual
      ? [spelling]
      : spelling.includes("-")
        ? spelling.split("-")
        : fragments(spelling, options.counts?.get(spelling) ?? 1);
    if (parts.some((p) => !p || p.includes("/") || p.includes("+"))) return { at, problem: "invalid" as const };
    const syllables = parts.map((text) => ({
      id: crypto.randomUUID(),
      text,
      noteIds: [],
      ...(manual ? { overrides: [{ alphabet, phones: text.split(/\s+/u) }] } : {}),
    }));
    words.push({ id: crypto.randomUUID(), text: parts.join(""), syllables });
  }
  const parts = words.flatMap((w) => w.syllables);
  const old = options.existing?.flatMap((w, i) => {
    const next = words[i];
    // The full-line editor writes + for an existing hold. Once the dictionary
    // splits that word, the same notes must not be reserved a second time.
    if (words.length === options.existing?.length && options.counts?.get(next.text) === next.syllables.length &&
        !next.syllables.some(s => s.overrides)) {
      const last = next.syllables[next.syllables.length - 1];
      const split = splitHeldWord({ ...w, text: next.text }, next.syllables.length);
      if (split && holds.get(last)?.length === next.syllables.length - 1) {
        holds.delete(last);
        words[i] = { ...split, syllables: next.syllables };
        return split.syllables;
      }
    }
    return w.syllables;
  });
  // Spelling edits keep hand-placed starts and holds if the old mapping still fits.
  const internal = new Set(words.flatMap((w) => w.syllables.slice(0, -1)));
  if (
    old &&
    old.length === parts.length &&
    coversInOrder(old, notes) &&
    old.every((s, i) => internal.has(parts[i]) || s.noteIds.length === 1 + (holds.get(parts[i])?.length ?? 0))
  ) {
    parts.forEach((s, i) => {
      s.noteIds = [...old[i].noteIds];
      if (old[i].startPosition) s.startPosition = old[i].startPosition;
    });
    return { words, offset: notes.length };
  }
  if (parts.length > 10000) return { at: 0, problem: "invalid" as const };
  // A + reserves the start of a new note. Only attacks can share an
  // existing note, including the remaining time after a continuation.
  const held = [...holds.values()].reduce((sum, offsets) => sum + offsets.length, 0);
  const surplus = parts.length + held - notes.length;
  const canShare = surplus > 0 && notes.length > held;
  const extra = options.fit && canShare ? surplus : 0;
  const duration = extra ? notes.reduce((sum, note) => sum + note.durationTicks, 0) : 0;
  // Refit broken links while keeping compatible hand-placed boundaries.
  const positions = new Map<Part, number>();
  if (old) {
    let index = 0;
    for (const [wordIndex, word] of words.entries()) {
      const prior = options.existing?.[wordIndex];
      const same = prior?.text.toLowerCase() === word.text.toLowerCase() ? prior : undefined;
      for (const [i, part] of word.syllables.entries()) {
        const s = old.length === parts.length ? old[index] : same?.syllables[i];
        const at = s && (s.startPosition ?? options.recovered?.get(s.id));
        if (at) positions.set(part, at);
        index++;
      }
    }
  }
  // A change in the relative duration of two notes must not move a timed
  // syllable to a different group just because the other note is longer now.
  let reserved = parts.slice(1).filter(p => positions.has(p)).length;
  const slots: (Part | null)[][] = [];
  let elapsed = 0,
    shared = 0;
  for (const [i, part] of parts.entries()) {
    const timed = i > 0 && positions.has(part);
    if (timed) reserved--;
    // Prefer longer notes. Reserve enough remaining attacks to fit all the holds.
    if (
      shared < extra &&
      i &&
      (timed || parts.length - i === extra - shared ||
        (extra - shared > reserved && Math.round((elapsed / duration) * extra) > shared))
    ) {
      slots[slots.length - 1].push(part);
      shared++;
    } else {
      elapsed += notes[slots.length]?.durationTicks ?? 0;
      slots.push([part]);
    }
    const note = notes[slots.length - 1];
    if (note) part.noteIds.push(note.id);
    for (const at of holds.get(part) ?? []) {
      const next = notes[slots.length],
        last = notes[slots.length - 1];
      if (!next || next.startTicks !== last.startTicks + last.durationTicks)
        return { at, problem: "attack" as const };
      part.noteIds.push(next.id);
      elapsed += next.durationTicks;
      slots.push([null]);
    }
  }
  for (const slot of slots) spaceAttacks(slot, positions);
  return { words, offset: slots.length, canShare };
}

// Only replace the linked range. Preserve unrelated attacks, annotations and surplus text.
export function assignLyrics(
  source: Vocals,
  all: ScoreNoteState[],
  targets: ScoreNoteState[],
  words: Word[],
  count: number,
  fullLine = false,
) {
  const ids = new Set(targets.slice(0, count).map((n) => n.id));
  const v = structuredClone(source);
  const before = v.words.flatMap((w) => w.syllables).filter((s) => s.noteIds.some((id) => ids.has(id)));
  if (before.some((s) => s.noteIds.some((id) => !ids.has(id)))) return;
  const touched = new Set(before.map((s) => s.id));
  for (const w of v.words) {
    if (!w.syllables.some(s => touched.has(s.id))) continue;
    for (const s of w.syllables) {
      if (touched.has(s.id)) continue;
      // Only the full-line editor owns orphaned siblings. A linked sibling
      // outside the visible range (e.g. a shortened pattern) stays protected.
      if (!fullLine || s.noteIds.length) return;
      touched.add(s.id);
    }
  }
  const replaced = v.words.filter(w => touched.has(w.syllables[0].id));
  v.words = v.words.filter((w) => !touched.has(w.syllables[0].id));
  if (v.silentNoteIds) v.silentNoteIds = v.silentNoteIds.filter((id) => !ids.has(id));
  const order = new Map(all.map((n, i) => [n.id, i]));
  const start = (w: Word) =>
    (order.get(w.syllables[0].noteIds[0]) ?? Infinity) + (w.syllables[0].startPosition ?? 0) / 10000;
  const attack = (w: Word) => JSON.stringify([w.syllables[0].noteIds[0], w.syllables[0].startPosition ?? 0]);
  const originals = new Map(source.words.filter((w) => w.syllables[0].noteIds.length).map((w) => [attack(w), w]));
  for (const [index, word] of words.entries()) {
    const prior = replaced[index];
    // Preserve pronunciation, phrase breaks and take choices when repairing the same word.
    if (fullLine && replaced.length === words.length && touched.has(prior.syllables[0].id) &&
        prior.text.toLowerCase() === word.text.toLowerCase() &&
        prior.syllables.length === word.syllables.length && word.syllables.every(s => !s.overrides)) {
      prior.text = word.text;
      prior.syllables.forEach((s, i) => {
        const part = word.syllables[i];
        s.text = part.text;
        s.noteIds = part.noteIds.slice();
        delete s.needsAttack;
        delete s.startPosition;
        if (part.startPosition) s.startPosition = part.startPosition;
        touched.delete(s.id);
      });
      v.words.push(prior);
      continue;
    }
    const old = originals.get(attack(word));
    // Reapplying a spelling correction must not reset every other word.
    const keep =
      old &&
      old.text === word.text &&
      old.syllables.length === word.syllables.length &&
      word.syllables.every(
        (s, i) =>
          (!s.overrides ||
            s.overrides.every((o) =>
              old.syllables[i].overrides?.some(
                (m) => o.alphabet === m.alphabet && o.phones.join(" ") === m.phones.join(" "),
              ),
            )) &&
          s.text === old.syllables[i].text &&
          s.startPosition === old.syllables[i].startPosition &&
          JSON.stringify(s.noteIds) === JSON.stringify(old.syllables[i].noteIds),
      );
    if (keep && touched.has(old.syllables[0].id)) {
      v.words.push(structuredClone(old));
      for (const part of old.syllables) touched.delete(part.id);
    } else v.words.push(word);
  }
  if (source.compatibilityChoices)
    v.compatibilityChoices = source.compatibilityChoices.filter(
      (c) => c.control !== "phones" || !touched.has(c.targetId),
    );
  v.words.sort((a, b) => start(a) - start(b));
  return v;
}

export function singOnly(v: Vocals, notes: ScoreNoteState[], selection: string[]) {
  const keep = new Set(selection),
    silent = new Set(v.silentNoteIds);
  for (const n of notes)
    if (keep.has(n.id)) silent.delete(n.id);
    else silent.add(n.id);
  const next = structuredClone(v);
  for (const w of next.words)
    for (const part of w.syllables) {
      if (silent.has(part.noteIds[0])) {
        delete part.startPosition;
        if (part.noteIds.some((id) => !silent.has(id))) part.needsAttack = true;
      }
      part.noteIds = part.noteIds.filter((id) => !silent.has(id));
    }
  next.silentNoteIds = [...silent];
  return next;
}

const melodies = {
  en: [
    [66, 26, 78],
    [64, 78, 129],
    [69, 129, 207],
    [67, 207, 258],
    [66, 258, 388],
    [62, 439, 465],
    [64, 465, 491],
    [71, 491, 568],
    [69, 568, 594],
    [67, 594, 646],
    [66, 646, 698],
    [64, 698, 749],
    [62, 749, 853],
  ],
  de: [
    [66, 27, 81],
    [64, 81, 108],
    [62, 108, 135],
    [69, 135, 188],
    [67, 188, 215],
    [66, 215, 269],
    [64, 269, 296],
    [69, 296, 404],
    [66, 458, 484],
    [67, 484, 511],
    [71, 511, 592],
    [69, 592, 619],
    [66, 619, 673],
    [62, 673, 781],
  ],
};
export const demoLyrics = {
  en: "When the sun goes down we can sail a-cross the sky +",
  de: "Ü-ber den Dä-chern steht der Mond und ich denk an dich +",
};
export function demoNotes(pad: ScorePadState, language: Vocals["language"], beat: number, steps: number) {
  const tick = (frame: number) => Math.round((frame * 512 * 40320) / 44100);
  const notes = melodies[language].map(([pitch, a, b]) => ({
    id: crypto.randomUUID(),
    startTicks: tick(a),
    durationTicks: tick(b) - tick(a),
    pitch,
    velocity: 100,
  }));
  const lengthBeats = Math.max(pad.lengthBeats, Math.ceil(tick(melodies[language].slice(-1)[0][2]) / beat));
  return { ...pad, notes, lengthBeats, stepCount: lengthBeats * steps };
}
