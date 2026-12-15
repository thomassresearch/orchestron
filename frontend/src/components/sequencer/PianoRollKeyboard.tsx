import { MemorizeMenu, type KeyMenu } from "./KeyboardScratchpad";
import type { Idea } from "../../lib/keyboardScratchpad";
import type { GuiLanguage } from "../../types";
import { pianoRollChordNotes } from "../../lib/pianoRollChord";
import { useRetainedScroll } from "./PerformanceEditorState";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";

import { clamp01, colorForDegrees, hsvToRgb, rgbToCss, type HsvColor } from "../../lib/scaleDegreeColors";
import { buildSequencerNoteOptions, scaleDegreeForNote } from "../../lib/sequencer";
import type { PianoRollState, SequencerMode, SequencerScaleRoot } from "../../types";
import type { SequencerUiCopy } from "./sequencerUiCopy";

const PIANO_ROLL_START_NOTE = 12; // C0
const PIANO_ROLL_NOTE_COUNT = 96; // C0..B7
const PIANO_WHITE_KEY_WIDTH = 36;
const PIANO_WHITE_KEY_HEIGHT = 132;
const PIANO_BLACK_KEY_WIDTH = 22;
const PIANO_BLACK_KEY_HEIGHT = 84;
const PIANO_SCROLL_STEP_PX = PIANO_WHITE_KEY_WIDTH * 8;

function normalizePitchClass(note: number): number {
  const modulo = Math.round(note) % 12;
  return modulo < 0 ? modulo + 12 : modulo;
}

function isBlackPianoKey(note: number): boolean {
  const pitchClass = normalizePitchClass(note);
  return pitchClass === 1 || pitchClass === 3 || pitchClass === 6 || pitchClass === 8 || pitchClass === 10;
}

function pianoKeyPrimaryLabel(label: string | undefined, note: number): string {
  if (!label || label.trim().length === 0) {
    return String(note);
  }
  const withoutDegree = label.replace(/\s+\(\d+\)$/, "");
  const [primary] = withoutDegree.split(" / ");
  return primary.trim();
}

interface SequencerPitchClassOption {
  pitchClass: number;
  label: string;
  degree: number | null;
  inScale: boolean;
}

export function pianoKeyNoteName(label: string | undefined, note: number): string {
  return pianoKeyPrimaryLabel(label, note).replace(/-?\d+$/, "").trim();
}

export function midiNotePitchClass(note: number): number {
  return normalizePitchClass(note);
}

export function midiNoteOctave(note: number, tonicPitchClass = 0): number {
  const roundedNote = Math.round(note);
  const normalizedTonicPitchClass = normalizePitchClass(tonicPitchClass);
  const pitchClass = normalizePitchClass(roundedNote);
  const chromaticOctave = Math.floor(roundedNote / 12) - 1;
  return pitchClass < normalizedTonicPitchClass ? chromaticOctave - 1 : chromaticOctave;
}

export function sequencerMidiNoteFromPitchClassOctave(pitchClass: number, octave: number, tonicPitchClass = 0): number {
  const normalizedPitchClass = normalizePitchClass(pitchClass);
  const normalizedTonicPitchClass = normalizePitchClass(tonicPitchClass);
  const normalizedOctave = Math.max(0, Math.min(7, Math.round(octave)));
  const chromaticOctave = normalizedPitchClass < normalizedTonicPitchClass ? normalizedOctave + 1 : normalizedOctave;
  return normalizedPitchClass + (chromaticOctave + 1) * 12;
}

export function buildSequencerPitchClassOptions(
  noteOptions: Array<{ note: number; label: string; degree: number | null; inScale: boolean }>
): SequencerPitchClassOption[] {
  const byPitchClass = new Map<number, SequencerPitchClassOption>();
  const tonicPitchClass = (() => {
    const tonic = noteOptions.find((option) => option.degree === 1);
    return tonic ? midiNotePitchClass(tonic.note) : 0;
  })();
  for (const option of noteOptions) {
    const pitchClass = midiNotePitchClass(option.note);
    if (byPitchClass.has(pitchClass)) {
      continue;
    }
    byPitchClass.set(pitchClass, {
      pitchClass,
      label: pianoKeyNoteName(option.label, option.note),
      degree: option.degree,
      inScale: option.inScale
    });
    if (byPitchClass.size >= 12) {
      break;
    }
  }
  return Array.from(byPitchClass.values()).sort((a, b) => {
    const aOffset = (a.pitchClass - tonicPitchClass + 12) % 12;
    const bOffset = (b.pitchClass - tonicPitchClass + 12) % 12;
    return aOffset - bOffset;
  });
}

export function chordColorTextClass(color: "neutral" | "green" | "orange" | "red"): string {
  if (color === "green") {
    return "text-emerald-300";
  }
  if (color === "orange") {
    return "text-amber-300";
  }
  if (color === "red") {
    return "text-rose-300";
  }
  return "text-slate-100";
}

export function chordColorBorderClass(color: "neutral" | "green" | "orange" | "red"): string {
  if (color === "green") {
    return "border-emerald-500/50";
  }
  if (color === "orange") {
    return "border-amber-500/50";
  }
  if (color === "red") {
    return "border-rose-500/50";
  }
  return "border-slate-700";
}

export function chordOptionInlineStyle(color: "neutral" | "green" | "orange" | "red"): CSSProperties {
  if (color === "green") {
    return { color: "#86efac" };
  }
  if (color === "orange") {
    return { color: "#fcd34d" };
  }
  if (color === "red") {
    return { color: "#fda4af" };
  }
  return { color: "#f8fafc" };
}

export interface PianoRollHighlightTheory {
  scaleRoot: SequencerScaleRoot;
  mode: SequencerMode;
}

const keyClasses = {
  black: {
    base: "pointer-events-auto absolute top-0 z-30 rounded-b-md pb-1 text-[9px]",
    active: "border-accent bg-accent/35 text-accent",
    scale: "border-emerald-400/90 bg-emerald-900 text-emerald-100",
    plain: "border-slate-950 bg-black text-slate-100 hover:bg-slate-900",
    degree: "text-[8px] text-emerald-300"
  },
  white: {
    base: "relative h-full shrink-0 pb-2 text-[10px]",
    active: "z-20 border-accent bg-accent/25 text-accent",
    scale: "border-emerald-500/80 bg-emerald-100 text-emerald-950",
    plain: "border-slate-500 bg-white text-slate-900 hover:bg-slate-50",
    degree: "text-[9px] text-emerald-700"
  }
};

interface PianoRollNoteDisplay {
  note: number;
  label: string;
  black: boolean;
  degreeText: string | null;
  geometry: CSSProperties;
  restingStyle: CSSProperties;
  degreeStyle: CSSProperties | undefined;
}

function whiteKeyHighlightStyle(color: HsvColor | null): CSSProperties | undefined {
  if (!color) {
    return undefined;
  }

  const border = hsvToRgb({ h: color.h, s: clamp01(color.s * 0.78), v: clamp01(color.v * 0.72) });
  const background = hsvToRgb({ h: color.h, s: clamp01(color.s * 0.24), v: 0.99 });
  const text = hsvToRgb({ h: color.h, s: clamp01(color.s * 0.82), v: clamp01(color.v * 0.32) });

  return {
    borderColor: rgbToCss(border),
    backgroundColor: rgbToCss(background),
    color: rgbToCss(text)
  };
}

function whiteDegreeStyle(color: HsvColor | null): CSSProperties | undefined {
  if (!color) {
    return undefined;
  }
  const degreeText = hsvToRgb({ h: color.h, s: clamp01(color.s * 0.86), v: clamp01(color.v * 0.42) });
  return { color: rgbToCss(degreeText) };
}

function blackKeyHighlightStyle(color: HsvColor | null): CSSProperties | undefined {
  if (!color) {
    return undefined;
  }

  const border = hsvToRgb({ h: color.h, s: clamp01(color.s * 0.88), v: clamp01(color.v * 0.78) });
  const background = hsvToRgb({ h: color.h, s: clamp01(color.s * 0.76), v: clamp01(color.v * 0.46) });
  const text = hsvToRgb({ h: color.h, s: clamp01(color.s * 0.2), v: 0.98 });

  return {
    borderColor: rgbToCss(border),
    backgroundColor: rgbToCss(background),
    color: rgbToCss(text)
  };
}

function blackDegreeStyle(color: HsvColor | null): CSSProperties | undefined {
  if (!color) {
    return undefined;
  }
  const degreeText = hsvToRgb({ h: color.h, s: clamp01(color.s * 0.3), v: 0.93 });
  return { color: rgbToCss(degreeText) };
}

function pianoRollHighlightTheoriesEqual(a: PianoRollHighlightTheory[], b: PianoRollHighlightTheory[]): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let index = 0; index < a.length; index += 1) {
    if (a[index].scaleRoot !== b[index].scaleRoot || a[index].mode !== b[index].mode) {
      return false;
    }
  }
  return true;
}

interface PianoRollKeyboardProps {
  language?: GuiLanguage;
  ui: SequencerUiCopy;
  roll: PianoRollState;
  instrumentsRunning: boolean;
  highlightTheories: PianoRollHighlightTheory[];
  onNoteOn: (rollId: string, note: number, channel: number, velocity: number) => void;
  onNoteOff: (rollId: string, note: number, channel: number) => void;
}

export const PianoRollKeyboard = memo(function PianoRollKeyboard({
  ui,
  language = "english",
  roll,
  instrumentsRunning,
  highlightTheories,
  onNoteOn,
  onNoteOff
}: PianoRollKeyboardProps) {
  const interactive = instrumentsRunning && roll.enabled;
  const effectiveTheories = useMemo<PianoRollHighlightTheory[]>(
    () =>
      highlightTheories.length > 0
        ? highlightTheories
        : [
            {
              scaleRoot: roll.scaleRoot,
              mode: roll.mode
            }
          ],
    [highlightTheories, roll.mode, roll.scaleRoot]
  );
  const labelTheory = effectiveTheories[0];
  const noteLabelsByNote = useMemo(
    () =>
      new Map(
        buildSequencerNoteOptions(labelTheory.scaleRoot, labelTheory.mode).map((option) => [
          option.note,
          pianoKeyPrimaryLabel(option.label, option.note)
        ])
      ),
    [labelTheory.mode, labelTheory.scaleRoot]
  );
  const pianoKeyboard = useMemo(() => {
    const whiteKeys: PianoRollNoteDisplay[] = [];
    const blackKeys: PianoRollNoteDisplay[] = [];
    for (let note = PIANO_ROLL_START_NOTE; note < PIANO_ROLL_START_NOTE + PIANO_ROLL_NOTE_COUNT; note++) {
      const degrees: number[] = [];
      for (const theory of effectiveTheories) {
        const degree = scaleDegreeForNote(note, theory.scaleRoot, theory.mode);
        if (degree === null) break;
        degrees.push(degree);
      }
      const inScale = degrees.length === effectiveTheories.length;
      const color = inScale ? colorForDegrees(degrees) : null;
      const black = isBlackPianoKey(note);
      const geometry: CSSProperties = black ? {
        touchAction: "none",
        left: whiteKeys.length * PIANO_WHITE_KEY_WIDTH - PIANO_BLACK_KEY_WIDTH / 2,
        width: PIANO_BLACK_KEY_WIDTH,
        height: `var(--piano-black-height, ${PIANO_BLACK_KEY_HEIGHT}px)`
      } : { touchAction: "none", width: PIANO_WHITE_KEY_WIDTH };
      const keys = black ? blackKeys : whiteKeys;
      keys.push({
        note, black, geometry,
        label: noteLabelsByNote.get(note) ?? String(note),
        degreeText: inScale ? degrees.join("/") : null,
        restingStyle: { ...geometry, ...(black ? blackKeyHighlightStyle(color) : whiteKeyHighlightStyle(color)) },
        degreeStyle: black ? blackDegreeStyle(color) : whiteDegreeStyle(color)
      });
    }
    return { whiteKeys, blackKeys, width: whiteKeys.length * PIANO_WHITE_KEY_WIDTH };
  }, [effectiveTheories, noteLabelsByNote]);

  const [activePianoNotes, setActivePianoNotes] = useState<Record<number, true>>({});
  const pianoPointerNotesRef = useRef<Record<number, { notes: number[]; channel: number }>>({});
  const heldPianoNotesRef = useRef(new Map<string, { note: number; channel: number; count: number }>());
  const noteOffRef = useRef(onNoteOff);
  noteOffRef.current = onNoteOff;
  const pianoKeyboardViewportRef = useRef<HTMLDivElement | null>(null);
  const saveScroll = useRetainedScroll(pianoKeyboardViewportRef, `device:${roll.id}`, "keyboardScroll");
  const scrollTimer = useRef<number | null>(null);
  useEffect(() => () => { if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current); }, []);
  const [pianoHasOverflow, setPianoHasOverflow] = useState(false);
  const [pianoCanScrollLeft, setPianoCanScrollLeft] = useState(false);
  const [pianoCanScrollRight, setPianoCanScrollRight] = useState(false);

  const updatePianoScrollState = useCallback(() => {
    const viewport = pianoKeyboardViewportRef.current;
    if (!viewport) {
      setPianoHasOverflow(false);
      setPianoCanScrollLeft(false);
      setPianoCanScrollRight(false);
      return;
    }

    const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
    const hasOverflow = maxScrollLeft > 1;
    setPianoHasOverflow(hasOverflow);
    setPianoCanScrollLeft(hasOverflow && viewport.scrollLeft > 1);
    setPianoCanScrollRight(hasOverflow && viewport.scrollLeft < maxScrollLeft - 1);
  }, []);

  useEffect(() => {
    updatePianoScrollState();
    const onResize = () => updatePianoScrollState();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
  }, [updatePianoScrollState, pianoKeyboard.width]);

  const scrollPianoKeyboard = useCallback(
    (direction: -1 | 1) => {
      const viewport = pianoKeyboardViewportRef.current;
      if (!viewport) {
        return;
      }
      viewport.scrollBy({
        left: direction * PIANO_SCROLL_STEP_PX,
        behavior: "smooth"
      });
      if (scrollTimer.current !== null) window.clearTimeout(scrollTimer.current);
      scrollTimer.current = window.setTimeout(() => {
        scrollTimer.current = null;
        updatePianoScrollState();
      }, 220);
    },
    [updatePianoScrollState]
  );

  const updateActivePianoNotes = useCallback(() => {
    setActivePianoNotes(Object.fromEntries(
      [...heldPianoNotesRef.current.values()].map(held => [held.note, true])
    ));
  }, []);

  const releasePianoPointer = useCallback(
    (pointerId: number) => {
      const pointer = pianoPointerNotesRef.current[pointerId];
      if (!pointer) return;
      delete pianoPointerNotesRef.current[pointerId];
      for (const note of pointer.notes) {
        const key = `${pointer.channel}:${note}`;
        const held = heldPianoNotesRef.current.get(key);
        if (held && --held.count === 0) {
          heldPianoNotesRef.current.delete(key);
          noteOffRef.current(roll.id, note, pointer.channel);
        }
      }
      updateActivePianoNotes();
    },
    [roll.id, updateActivePianoNotes]
  );

  const lastPlayed = useRef(new Map<number, Idea>());
  const [menu, setMenu] = useState<KeyMenu | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const ideaForKey = useCallback((note: number): Idea => ({
    notes: roll.autoChordEnabled ? pianoRollChordNotes(note, roll.autoChordSize, effectiveTheories) : [note],
    rootLabel: noteLabelsByNote.get(note) ?? String(note),
    velocity: roll.velocity
  }), [effectiveTheories, noteLabelsByNote, roll.autoChordEnabled, roll.autoChordSize, roll.velocity]);
  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, note: number) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ x: event.clientX, y: event.clientY, key: event.currentTarget,
      current: ideaForKey(note), last: lastPlayed.current.get(note) });
  };

  const pressNote = useCallback(
    (owner: number, note: number) => {
      if (!interactive) return;
      releasePianoPointer(owner);
      const channel = roll.midiChannel;
      const idea = ideaForKey(note);
      lastPlayed.current.set(note, idea);
      const { notes } = idea;
      pianoPointerNotesRef.current[owner] = { notes, channel };
      for (const chordNote of notes) {
        const key = `${channel}:${chordNote}`;
        const held = heldPianoNotesRef.current.get(key);
        if (held) {
          held.count++;
        } else {
          heldPianoNotesRef.current.set(key, { note: chordNote, channel, count: 1 });
          onNoteOn(roll.id, chordNote, channel, roll.velocity);
        }
      }
      updateActivePianoNotes();
    },
    [interactive, ideaForKey, onNoteOn, roll.id, roll.midiChannel, roll.velocity,
      releasePianoPointer, updateActivePianoNotes]
  );

  const handlePianoPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, note: number) => {
    if (event.button !== 0 || event.ctrlKey || !interactive) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pressNote(event.pointerId, note);
  };
  const keyOwner = (key: string) => key === " " ? -1 : key === "Enter" ? -2 : null;
  const keyboardPress = (event: React.KeyboardEvent<HTMLButtonElement>, note: number) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      const { left, top } = event.currentTarget.getBoundingClientRect();
      setMenu({ x: left, y: top, key: event.currentTarget, current: ideaForKey(note), last: lastPlayed.current.get(note) });
      return;
    }
    const owner = keyOwner(event.key);
    if (owner === null) return;
    event.preventDefault();
    if (!event.repeat) pressNote(owner, note);
  };

  const endPianoPointer = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => releasePianoPointer(event.pointerId),
    [releasePianoPointer]
  );

  const releaseAllPianoNotes = useCallback(() => {
    for (const held of heldPianoNotesRef.current.values()) {
      noteOffRef.current(roll.id, held.note, held.channel);
    }
    heldPianoNotesRef.current.clear();
    pianoPointerNotesRef.current = {};
  }, [roll.id]);

  useEffect(() => {
    if (!interactive) {
      releaseAllPianoNotes();
      setActivePianoNotes({});
    }
  }, [interactive, releaseAllPianoNotes]);

  useEffect(() => {
    const release = () => { releaseAllPianoNotes(); setActivePianoNotes({}); };
    const hidden = () => { if (document.hidden) release(); };
    const keyUp = (event: KeyboardEvent) => {
      const owner = keyOwner(event.key);
      if (owner !== null && pianoPointerNotesRef.current[owner]) { event.preventDefault(); releasePianoPointer(owner); }
    };
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", hidden);
      releaseAllPianoNotes();
    };
  }, [releaseAllPianoNotes, releasePianoPointer]);

  function renderKey(key: PianoRollNoteDisplay) {
    const { note, label, black, degreeText } = key;
    const active = activePianoNotes[note] === true;
    const classes = black ? keyClasses.black : keyClasses.white;
    const colors = active ? classes.active : degreeText ? classes.scale : classes.plain;
    return (
      <button
        key={`piano-${black ? "black" : "white"}-${roll.id}-${note}`}
        type="button"
        disabled={!interactive}
        aria-label={label}
        aria-pressed={active}
        onContextMenu={event => openMenu(event, note)}
        onKeyDown={event => keyboardPress(event, note)}
        onPointerDown={event => handlePianoPointerDown(event, note)}
        onPointerUp={endPianoPointer}
        onPointerCancel={endPianoPointer}
        onLostPointerCapture={endPianoPointer}
        className={`flex flex-col items-center justify-end border px-1 text-center font-mono transition ${classes.base} ${colors} ${interactive ? "" : "cursor-not-allowed opacity-45"}`}
        style={active ? key.geometry : key.restingStyle}
      >
        <span>{label}</span>
        {degreeText && (
          <span className={classes.degree} style={active ? undefined : key.degreeStyle}>
            ({degreeText})
          </span>
        )}
      </button>
    );
  }

  return (
    <div className="relative rounded-xl border border-slate-700 bg-slate-950/70 p-2.5">
      {menu && <MemorizeMenu menu={menu} language={language} close={closeMenu} />}
      <div className="piano-keyboard-hint mb-2 text-[11px] text-slate-500">{ui.keyboardInfo}</div>

      {pianoHasOverflow && (
        <>
          <button
            type="button"
            onClick={() => scrollPianoKeyboard(-1)}
            disabled={!pianoCanScrollLeft}
            aria-label={ui.scrollKeyboardLeft}
            className="absolute left-1 top-1/2 z-40 -translate-y-1/2 rounded-full border border-slate-600 bg-slate-900/90 px-2 py-2 font-mono text-sm text-slate-100 transition hover:bg-slate-800 disabled:opacity-40"
          >
            {"<"}
          </button>
          <button
            type="button"
            onClick={() => scrollPianoKeyboard(1)}
            disabled={!pianoCanScrollRight}
            aria-label={ui.scrollKeyboardRight}
            className="absolute right-1 top-1/2 z-40 -translate-y-1/2 rounded-full border border-slate-600 bg-slate-900/90 px-2 py-2 font-mono text-sm text-slate-100 transition hover:bg-slate-800 disabled:opacity-40"
          >
            {">"}
          </button>
        </>
      )}

      <div
        ref={pianoKeyboardViewportRef}
        onScroll={() => { saveScroll(); updatePianoScrollState(); }}
        className="overflow-x-auto pb-1"
      >
        <div
          className="relative"
          style={{
            width: `${pianoKeyboard.width}px`,
            height: `var(--piano-white-height, ${PIANO_WHITE_KEY_HEIGHT}px)`
          }}
        >
          <div className="absolute inset-0 flex items-start">
            {pianoKeyboard.whiteKeys.map(renderKey)}
          </div>
          <div className="pointer-events-none absolute inset-0">
            {pianoKeyboard.blackKeys.map(renderKey)}
          </div>
        </div>
      </div>
    </div>
  );
}, arePianoRollKeyboardPropsEqual);

function arePianoRollKeyboardPropsEqual(previous: PianoRollKeyboardProps, next: PianoRollKeyboardProps): boolean {
  return (
    previous.language === next.language &&
    previous.ui === next.ui &&
    previous.roll === next.roll &&
    previous.instrumentsRunning === next.instrumentsRunning &&
    previous.onNoteOn === next.onNoteOn &&
    previous.onNoteOff === next.onNoteOff &&
    pianoRollHighlightTheoriesEqual(previous.highlightTheories, next.highlightTheories)
  );
}
