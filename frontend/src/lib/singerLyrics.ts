import type { ScoreNoteState, ScorePadState } from "../types";
import type { Vocals } from "./singer";

export type Word = Vocals["words"][number];
export type Part = Word["syllables"][number];
export type Expression = NonNullable<Vocals["expression"]>[number];
export const byTime = (a: ScoreNoteState, b: ScoreNoteState) =>
  a.startTicks - b.startTicks || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1);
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

type PreviewOptions = { counts?: Map<string, number>; existing?: Word[]; fit?: boolean };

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
  const old = options.existing?.flatMap((w) => w.syllables);
  // Spelling edits keep hand-placed starts, holds, and any gaps in the original line.
  const internal = new Set(words.flatMap((w) => w.syllables.slice(0, -1)));
  if (
    old &&
    old.length === parts.length &&
    old.every(
      (s, i) =>
        s.noteIds.length && (internal.has(parts[i]) || s.noteIds.length === 1 + (holds.get(parts[i])?.length ?? 0)),
    )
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
  const slots: (Part | null)[][] = [];
  let elapsed = 0,
    shared = 0;
  for (const [i, part] of parts.entries()) {
    // Prefer longer notes. Reserve enough remaining attacks to fit all the holds.
    if (
      shared < extra &&
      i &&
      (parts.length - i === extra - shared || Math.round((elapsed / duration) * extra) > shared)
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
  for (const slot of slots) {
    slot.forEach((part, i) => {
      if (i && part) part.startPosition = Math.round((10000 * i) / slot.length);
    });
  }
  return { words, offset: slots.length, canShare };
}

// Only replace the linked range. Preserve unrelated attacks, annotations and surplus text.
export function assignLyrics(
  source: Vocals,
  all: ScoreNoteState[],
  targets: ScoreNoteState[],
  words: Word[],
  count: number,
) {
  const ids = new Set(targets.slice(0, count).map((n) => n.id));
  const v = structuredClone(source);
  const before = v.words.flatMap((w) => w.syllables).filter((s) => s.noteIds.some((id) => ids.has(id)));
  if (before.some((s) => s.noteIds.some((id) => !ids.has(id)))) return;
  const touched = new Set(before.map((s) => s.id));
  if (
    v.words.some((w) => w.syllables.some((s) => touched.has(s.id)) && !w.syllables.every((s) => touched.has(s.id)))
  )
    return;
  v.words = v.words.filter((w) => !touched.has(w.syllables[0].id));
  if (v.silentNoteIds) v.silentNoteIds = v.silentNoteIds.filter((id) => !ids.has(id));
  const order = new Map(all.map((n, i) => [n.id, i]));
  const start = (w: Word) =>
    (order.get(w.syllables[0].noteIds[0]) ?? Infinity) + (w.syllables[0].startPosition ?? 0) / 10000;
  const attack = (w: Word) => JSON.stringify([w.syllables[0].noteIds[0], w.syllables[0].startPosition ?? 0]);
  const originals = new Map(source.words.filter((w) => w.syllables[0].noteIds.length).map((w) => [attack(w), w]));
  for (const word of words) {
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
    if (keep) {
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
