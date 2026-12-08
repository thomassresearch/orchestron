import { create } from "zustand";
import { buildSequencerStepChordMidiNotes, midiNoteLabel, SEQUENCER_CHORD_OPTIONS } from "./sequencer";
import type { SequencerChord, SequencerMode, SequencerScaleRoot } from "../types";

export interface Idea {
  notes: number[];
  velocity: number;
  rootLabel: string;
}
export type Badge = Idea & { id: string };
const storageKey = "orchestron.keyboardScratchpad.v1";
export const badgeMime = "application/x-orchestron-keyboard-idea";

export function samePitches(a: readonly number[], b: readonly number[]) {
  return a.length === b.length && a.every((n, i) => n === b[i]);
}

function recognize(notes: number[]): SequencerChord | null {
  if (notes.length === 1) return "none";
  const intervals = notes.map(n => n - notes[0]);
  return SEQUENCER_CHORD_OPTIONS.find(c => samePitches(c.intervals, intervals))?.value ?? null;
}

export function stepChord(idea: Idea, root: SequencerScaleRoot, mode: SequencerMode) {
  const chord = recognize(idea.notes);
  return chord && samePitches(buildSequencerStepChordMidiNotes(idea.notes[0], chord, root, mode), idea.notes)
    ? chord : null;
}

export function pitchList({ notes }: Idea) {
  return notes.map(n => midiNoteLabel(n, false).split(" / ")[0]).join(" · ");
}

export function badgeLabel(idea: Idea) {
  const chord = recognize(idea.notes);
  const root = idea.rootLabel.replace(/(-?\d+)$/, "($1)");
  if (chord === "none") return root;
  if (chord) return root + " " + chord;
  if (samePitches(idea.notes.map(n => n - idea.notes[0]), [0, 4, 7, 11, 14])) return root + " maj9";
  return pitchList(idea);
}

function restore(): Badge[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(rows)) return [];
    return rows.filter(b => b && typeof b.id === "string" && typeof b.rootLabel === "string" &&
      b.rootLabel.length <= 16 && Number.isInteger(b.velocity) && b.velocity >= 0 && b.velocity <= 127 &&
      Array.isArray(b.notes) && b.notes.length >= 1 && b.notes.length <= 5 &&
      b.notes.every((n: number, i: number) => Number.isInteger(n) && n >= 0 && n <= 127 && (!i || n > b.notes[i-1])));
  } catch { return []; }
}

interface Scratchpad {
  entries: Badge[];
  open: boolean;
  unsaved: boolean;
  dragging: Badge | null;
  save: (entries: Badge[]) => void;
  memorize: (idea: Idea) => void;
  move: (id: string, index: number) => void;
}
export const useScratchpad = create<Scratchpad>((set, get) => ({
  entries: restore(), open: false, unsaved: false, dragging: null,
  save(entries) {
    let unsaved = false;
    try { localStorage.setItem(storageKey, JSON.stringify(entries)); } catch { unsaved = true; }
    set({ entries, unsaved });
  },
  memorize(idea) {
    get().save([...get().entries, { ...idea, id: crypto.randomUUID() }]);
    set({ open: true });
  },
  move(id, index) {
    const entries = [...get().entries];
    const from = entries.findIndex(b => b.id === id);
    if (from < 0 || from === index || index < 0 || index >= entries.length) return;
    entries.splice(index, 0, ...entries.splice(from, 1));
    get().save(entries);
  }
}));

// Drag data is protected until drop. Only accept a badge being dragged in this workspace.
export function draggedBadge(data: DataTransfer, drop = false) {
  const badge = useScratchpad.getState().dragging;
  return badge && data.types.includes(badgeMime) && (!drop || data.getData(badgeMime) === badge.id) ? badge : null;
}
