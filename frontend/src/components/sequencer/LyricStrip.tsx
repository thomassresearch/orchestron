import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { ArrangerContextMenu, type ArrangerMenuTarget } from "./ArrangerContextMenu";
import type { ScoreNoteState } from "../../types";
import type { LyricLink } from "../../lib/singerLyrics";
import type { Vocals } from "../../lib/singer";
import { applyWordMove, lyricSpans, moveAttack, moveWord, tickAt, type Attack } from "../../lib/singerTiming";
import type { VocalCopy } from "./vocalCopy";

type Props = {
  notes: ScoreNoteState[];
  vocals: Vocals;
  labels: Map<string, LyricLink[]>;
  copy: VocalCopy;
  left: number;
  width: number;
  pixels: number;
  secondsPerTick: number;
  active?: string;
  disabled: boolean;
  select: (note: string, part: string) => void;
  edit: () => void;
  inspect: () => void;
  save: (vocals: Vocals) => boolean;
};

type Drag = { pointer: number; x: number; moved: boolean; label: LyricLink; edge?: { tick: number; part: string } };

export function LyricStrip({
  notes,
  vocals,
  labels,
  copy,
  left,
  width,
  pixels,
  secondsPerTick,
  active,
  disabled,
  select,
  edit,
  inspect,
  save,
}: Props) {
  const drag = useRef<Drag>();
  const spans = useMemo(() => lyricSpans(notes, labels), [notes, labels]);
  const [preview, previewWord] = useState<{ start: number; end: number; text: string; moving: boolean }[]>();
  const [marker, mark] = useState<Attack>();
  const [menu, setMenu] = useState<ArrangerMenuTarget & { word: string }>();
  const [invalid, warn] = useState(false);
  function cancel() {
    drag.current = undefined;
    mark(undefined);
    previewWord(undefined);
  }
  useEffect(() => {
    cancel();
    warn(false);
    setMenu(undefined);
    window.addEventListener("blur", cancel);
    return () => window.removeEventListener("blur", cancel);
  }, [vocals, left, pixels, disabled]);

  function move(part: string, target: Attack) {
    const next = moveAttack(vocals, notes, part, target, secondsPerTick);
    warn(!next);
    if (next && next !== vocals && save(next)) select(target.note.id, part);
  }
  function destination(tick: number) {
    // Snap near the attack, even for notes whose timing falls between grid lines.
    const near = (n: ScoreNoteState) => Math.abs(tick - n.startTicks) * pixels <= 4;
    const inside = (n: ScoreNoteState) => tick >= n.startTicks && tick < n.startTicks + n.durationTicks;
    const note =
      notes.find((n) => !silent.has(n.id) && near(n)) ??
      notes.find((n) => !silent.has(n.id) && inside(n)) ??
      notes.find(inside);
    if (!note) return;
    const delta = tick - note.startTicks;
    const position = Math.abs(delta) * pixels <= 4 ? 0 : Math.round((10000 * delta) / note.durationTicks);
    return { note, position };
  }
  function begin(e: PointerEvent<HTMLButtonElement>, label?: LyricLink) {
    if (e.button || disabled || !label) return;
    const span = spans.get(label.part);
    if (!span) return;
    const side = (e.target as HTMLElement).dataset.edge;
    const boundary = side === "left" ? span : side === "right" ? span.next : undefined;
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    warn(false);
    drag.current = {
      pointer: e.pointerId,
      x: e.clientX,
      label,
      edge: boundary && { tick: boundary.start, part: boundary.part.id },
      moved: false,
    };
  }
  function slide(e: PointerEvent<HTMLButtonElement>, finish: boolean) {
    const start = drag.current;
    if (start?.pointer !== e.pointerId) return;
    if (Math.abs(e.clientX - start.x) >= 3) start.moved = true;
    if (start.moved) {
      const delta = (e.clientX - start.x) / pixels;
      if (start.edge) {
        const target = destination(start.edge.tick + delta);
        if (!finish) mark(target);
        else if (target) move(start.edge.part, target);
        else warn(true);
      } else {
        const { word, part } = start.label;
        const result = moveWord(word, spans, delta, secondsPerTick);
        if (!result) previewWord(undefined);
        else if (!finish) {
          const { left, right, start, end } = result;
          const pieces = [{ start, end, text: word.text, moving: true }];
          if (left) pieces.push({ start: left.start, end: start, text: left.part.text, moving: false });
          if (right) pieces.push({ start: end, end: right.end, text: right.part.text, moving: false });
          previewWord(pieces);
        } else if (save(applyWordMove(vocals, result.changes))) {
          select(result.changes.get(part)!.noteIds[0], part.id);
        }
      }
    }
    if (finish) cancel();
  }
  const silent = new Set(vocals.silentNoteIds);
  const buttons = [];
  for (const note of notes) {
    if (note.startTicks * pixels >= left + width - 64 || buttons.length >= 256) break;
    if ((note.startTicks + note.durationTicks) * pixels <= left) continue;
    const entries = labels.get(note.id) ?? [];
    for (let i = 0; i < Math.max(1, entries.length) && buttons.length < 256; i++) {
      const label = entries[i] as LyricLink | undefined;
      const span = label && spans.get(label.part);
      const position = label?.position ?? 0;
      const x = tickAt({ note, position }) * pixels - left;
      const end = tickAt({ note, position: entries[i + 1]?.position ?? 10000 }) * pixels - left;
      if (end <= 0 || x >= width - 64) continue;
      const title = label
        ? label.word.text + " · " + position / 100 + "%"
        : silent.has(note.id)
          ? copy("silent")
          : copy("missing");
      const choose = () => select(note.id, label?.part.id ?? "");
      function open(anchor: HTMLButtonElement, x: number, y: number) {
        if (!label || disabled) return;
        cancel();
        choose();
        setMenu({ anchor, x, y, word: label.word.text });
      }
      buttons.push(
        <button
          key={JSON.stringify([note.id, label?.part.id])}
          title={title}
          disabled={disabled}
          aria-haspopup={label ? "menu" : undefined}
          data-active={!preview && !!label && label.part.id === active}
          data-attack={!!label && !label.held && !disabled}
          data-shared={position > 0}
          data-silent={!label && silent.has(note.id)}
          data-missing={!label && !silent.has(note.id)}
          style={{ left: Math.max(0, x), width: Math.max(3, end - Math.max(0, x) - 1) }}
          onPointerDown={(e) => begin(e, label)}
          onPointerMove={(e) => slide(e, false)}
          onPointerUp={(e) => {
            if (e.button !== 0) return;
            const click = !drag.current?.moved && (!drag.current || Math.abs(e.clientX - drag.current.x) < 3);
            slide(e, true);
            if (click && !disabled) choose();
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onClick={(e) => {
            if (!e.detail && !disabled) choose();
          }}
          onContextMenu={(e) => {
            if (label) {
              e.preventDefault();
              open(e.currentTarget, e.clientX, e.clientY);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              cancel();
              return;
            }
            if (!label || disabled) return;
            if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              open(e.currentTarget, rect.left, rect.bottom);
            } else if (!label.held && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
              e.preventDefault();
              e.stopPropagation();
              move(label.part.id, {
                note,
                position: Math.max(0, position + (e.key === "ArrowRight" ? 500 : -500)),
              });
            }
          }}
        >
          {label
            ? label.held
              ? "────"
              : (label.word.syllables[0] === label.part ? (label.word.breakBefore ? "‖ " : "") : "·") +
                label.part.text
            : silent.has(note.id)
              ? "–"
              : "!"}
          {label && !disabled && !label.held && x >= 0 && <span data-edge="left" aria-hidden="true" />}
          {span?.next && !disabled && span.notes[span.notes.length - 1] === note &&
            <span data-edge="right" aria-hidden="true" />}
        </button>,
      );
    }
  }
  return (
    <>
      <div className="singer-strip" aria-label={copy("syllables")} style={{ width: Math.max(0, width - 64) }}>
        {buttons}
        {preview?.map(({ start, end, text, moving }) => (
          <span key={start} aria-hidden="true" className="singer-word-preview" data-moving={moving}
            style={{ left: start * pixels - left, width: (end - start) * pixels }}>
            {text}
          </span>
        ))}
        {marker && (
          <span className="singer-marker" style={{ left: tickAt(marker) * pixels - left }}>
            {marker.position / 100}%
          </span>
        )}
      </div>
      {invalid && (
        <p role="alert" className="text-amber-200">
          {copy("moveError")}
        </p>
      )}
      {menu && (
        <ArrangerContextMenu target={menu} title={menu.word} onClose={() => setMenu(undefined)}>
          <strong className="block truncate px-2 py-1 text-teal-200">{menu.word}</strong>
          <button
            role="menuitem"
            className="block w-full rounded p-2 text-left hover:bg-slate-700 focus:bg-slate-700"
            onClick={() => {
              setMenu(undefined);
              inspect();
            }}
          >
            {copy("inspect")} · {copy("phones")}
          </button>
          <button
            role="menuitem"
            className="block w-full rounded p-2 text-left hover:bg-slate-700 focus:bg-slate-700"
            onClick={() => {
              setMenu(undefined);
              requestAnimationFrame(edit);
            }}
          >
            {copy("editLine")}
          </button>
        </ArrangerContextMenu>
      )}
    </>
  );
}
