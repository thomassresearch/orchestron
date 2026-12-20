import { useEffect, useRef, useState, type PointerEvent } from "react";
import { ArrangerContextMenu, type ArrangerMenuTarget } from "./ArrangerContextMenu";
import type { ScoreNoteState } from "../../types";
import type { LyricLink } from "../../lib/singerLyrics";
import type { Vocals } from "../../lib/singer";
import { moveAttack, tickAt, type Attack } from "../../lib/singerTiming";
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

type Drag = { pointer: number; x: number; tick: number; part: string; moved: boolean };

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
  const [marker, mark] = useState<Attack>();
  const [menu, setMenu] = useState<ArrangerMenuTarget & { word: string }>();
  const [invalid, warn] = useState(false);
  function cancel() {
    drag.current = undefined;
    mark(undefined);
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
  function destination(e: PointerEvent, start: Drag) {
    const tick = start.tick + (e.clientX - start.x) / pixels;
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
  function begin(e: PointerEvent<HTMLButtonElement>, note: ScoreNoteState, label?: LyricLink) {
    if (e.button || disabled || !label || label.held) return;
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    warn(false);
    drag.current = {
      pointer: e.pointerId,
      x: e.clientX,
      tick: tickAt({ note, position: label.position }),
      part: label.part.id,
      moved: false,
    };
  }
  function slide(e: PointerEvent<HTMLButtonElement>, finish: boolean) {
    const start = drag.current;
    if (start?.pointer !== e.pointerId) return;
    if (Math.abs(e.clientX - start.x) >= 3) start.moved = true;
    if (start.moved) {
      const target = destination(e, start);
      if (!finish) mark(target);
      else if (target) move(start.part, target);
      else warn(true);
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
          data-active={!!label && label.part.id === active}
          data-attack={!!label && !label.held && !disabled}
          data-shared={position > 0}
          data-silent={!label && silent.has(note.id)}
          data-missing={!label && !silent.has(note.id)}
          style={{ left: Math.max(0, x), width: Math.max(3, end - Math.max(0, x) - 1) }}
          onPointerDown={(e) => begin(e, note, label)}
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
        </button>,
      );
    }
  }
  return (
    <>
      <div className="singer-strip" aria-label={copy("syllables")} style={{ width: Math.max(0, width - 64) }}>
        {buttons}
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
