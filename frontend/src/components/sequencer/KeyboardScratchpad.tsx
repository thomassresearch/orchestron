import { HelpIconButton } from "../HelpIconButton";
import type { HelpDocId } from "../../types";
import { clipButton } from "../clipArranger/buttonStyles";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { confirmDelete } from "../../lib/confirmDelete";
import { createPortal } from "react-dom";
import { GripVertical, NotebookPen, Volume2, X } from "lucide-react";
import { badgeLabel, badgeMime, draggedBadge, pitchList, samePitches, stepChord, useScratchpad, type Badge, type Idea } from "../../lib/keyboardScratchpad";
import type { GuiLanguage } from "../../types";
import { useAppStore } from "../../store/useAppStore";
import { usePerformanceEditorState } from "./PerformanceEditorState";
import { ScoreTransportContext } from "./ScoreTransportContext";
import { scratchCopy } from "./scratchpadCopy";

export interface KeyMenu {
  x: number; y: number; current: Idea; last?: Idea; key: HTMLButtonElement;
}

export function MemorizeMenu({ menu, language, close }: { menu: KeyMenu; language: GuiLanguage; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const c = scratchCopy[language];
  const { current, last } = menu;
  useEffect(() => {
    ref.current?.querySelector("button")?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); menu.key.focus({ preventScroll: true }); } };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", close);
    };
  }, [close, menu]);
  const item = (idea: Idea, label = c.memorize) =>
    <button type="button" className="block w-full rounded px-3 py-2 text-left hover:bg-slate-700 focus:bg-slate-700"
      onClick={() => { useScratchpad.getState().memorize(idea); close(); }}>{label} <strong className="text-cyan-200">{badgeLabel(idea)}</strong></button>;
  return createPortal(<div ref={ref} role="group" aria-label={c.memorize}
    className="fixed z-[9999] w-64 max-w-full rounded-lg border border-slate-600 bg-slate-900 p-1 text-xs text-slate-100 shadow-xl"
    style={{ left: Math.max(0, Math.min(menu.x, innerWidth - 264)), top: Math.max(0, Math.min(menu.y, innerHeight - 168)) }}>
    {item(current)}
    {current.notes.length > 1 && item({ ...current, notes: [current.notes[0]] })}
    {last && !samePitches(last.notes, current.notes) && item(last, c.last)}
  </div>, document.body);
}

export function ScratchToggle({ language }: { language: GuiLanguage }) {
  const open = useScratchpad(s => s.open);
  const count = useScratchpad(s => s.entries.length);
  return <button type="button" className={clipButton} aria-pressed={open} aria-expanded={open} aria-controls="keyboard-ideas" onClick={() => useScratchpad.setState({ open: !open })}>
    <NotebookPen size={14} className="mr-1 inline" />{scratchCopy[language].title}{count > 0 && " · " + count}
  </button>;
}

function useBadgeAudition(open: boolean) {
  const [keyboardId] = usePerformanceEditorState("page", "keyboardId", "");
  const roll = useAppStore(s => s.sequencer.pianoRolls.find(r => r.id === keyboardId) ?? s.sequencer.pianoRolls[0]);
  const preview = useContext(ScoreTransportContext)?.previewNote;
  const [playing, setPlaying] = useState<string | null>(null);
  const held = useRef<{ id: string; input: string; stop: () => void } | null>(null);
  const release = useCallback((input?: string) => {
    const active = held.current;
    if (!active || (input !== undefined && input !== active.input)) return;
    held.current = null;
    active.stop();
    setPlaying(null);
  }, []);

  useEffect(() => {
    if (!open) return;
    const stop = () => release();
    const hide = () => { if (document.hidden) stop(); };
    const up = (e: PointerEvent) => release("pointer:" + e.pointerId);
    const keyUp = (e: KeyboardEvent) => release("key:" + e.key);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("keyup", keyUp, true);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", hide);
    return () => {
      stop();
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("keyup", keyUp, true);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [open, roll?.id, roll?.midiChannel, release]);

  const press = (badge: Badge, input: string, delay: boolean) => {
    if (!roll || !preview) return;
    release();
    const stops: Array<() => void> = [];
    let timer: number | undefined;
    const active = { id: badge.id, input, stop: () => {
      window.clearTimeout(timer);
      stops.forEach(stop => stop());
    } };
    held.current = active;
    const play = () => {
      if (held.current !== active) return;
      setPlaying(badge.id);
      const ended = () => { if (held.current === active) release(); };
      for (const pitch of badge.notes) {
        stops.push(preview({ keyboardId: roll.id, midiChannel: roll.midiChannel, pitch,
          scaleRoot: roll.scaleRoot, scaleType: roll.scaleType, mode: roll.mode,
          velocity: badge.velocity }, ended));
      }
    };
    // Let a drag on the label start silently. The speaker and keyboard shortcuts play immediately.
    if (delay) timer = window.setTimeout(play, 180);
    else play();
  };
  const blur = (id: string) => { if (held.current?.id === id) release(); };
  return { playing, press, release, blur, available: !!roll && !!preview };
}

export function KeyboardScratchpad({ language, onHelpRequest }: { language: GuiLanguage; onHelpRequest?: (id: HelpDocId) => void }) {
  const { open, entries, save, move, unsaved } = useScratchpad();
  const audition = useBadgeAudition(open);
  const [status, setStatus] = useState("");
  const list = useRef<HTMLOListElement>(null);
  const c = scratchCopy[language];
  useEffect(() => {
    const el = list.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      el.scrollLeft = el.scrollWidth;
    }
  }, [open, entries.length]);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 1800);
    return () => clearTimeout(timer);
  }, [status]);
  if (!open) return null;
  return <aside id="keyboard-ideas" className="ws-ideas" aria-label={c.title}>
    <header className="flex items-center justify-between"><strong>{c.title} · {entries.length}</strong>
      {onHelpRequest && <HelpIconButton guiLanguage={language} topic={c.title}
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-500 text-xs font-bold hover:border-accent"
        onClick={() => onHelpRequest("sequencer_scratchpad")} />}
      <button aria-label={c.close + " " + c.title} onClick={() => useScratchpad.setState({ open: false })}><X size={16} /></button></header>
    <p className="text-slate-400">{c.hint}</p>
    {unsaved && <p role="alert" className="text-amber-200">{c.unsaved}</p>}
    <ol ref={list} className="min-h-0 flex-1 overflow-auto">
      {entries.map((b, i) => <li key={b.id} draggable title={pitchList(b) + " · MIDI " + b.notes.join(", ")}
        onDragStart={e => {
          audition.release();
          e.dataTransfer.effectAllowed = "copyMove";
          e.dataTransfer.setData(badgeMime, b.id);
          useScratchpad.setState({ dragging: b });
        }}
        onDragEnd={() => useScratchpad.setState({ dragging: null })}
        onDragOver={e => {
          if (!draggedBadge(e.dataTransfer)) return;
          e.preventDefault(); e.dataTransfer.dropEffect = "move";
        }}
        onDrop={e => {
          const badge = draggedBadge(e.dataTransfer, true);
          if (badge) { e.preventDefault(); move(badge.id, i); }
        }}>
        <GripVertical size={15} className="shrink-0 text-slate-400" />
        <button type="button" className="ws-idea-play" aria-label={c.listen + " " + badgeLabel(b)}
          title={audition.available ? c.listen + " · " + pitchList(b) + " · MIDI " + b.notes.join(", ") : c.noKeyboard}
          disabled={!audition.available} aria-pressed={audition.playing === b.id}
          onPointerDown={e => {
            if (e.button !== 0) return;
            const speaker = !!(e.target as Element).closest("svg");
            if (speaker) { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }
            audition.press(b, "pointer:" + e.pointerId, !speaker);
          }}
          onLostPointerCapture={e => audition.release("pointer:" + e.pointerId)}
          onKeyDown={e => {
            if (e.key === "Escape") audition.release();
            if (e.key !== " " && e.key !== "Enter") return;
            e.preventDefault(); e.stopPropagation();
            if (!e.repeat) audition.press(b, "key:" + e.key, false);
          }}
          onBlur={() => audition.blur(b.id)}>
          <Volume2 size={17} className="shrink-0" />
          <span>{badgeLabel(b)}
            {!stepChord(b, "C", "ionian") && <small className="block text-amber-200">{c.score}</small>}</span>
        </button>
        <button aria-label={c.remove + " " + badgeLabel(b)} onClick={() => { audition.release(); save(entries.filter(row => row !== b)); }}><X size={14} /></button>
      </li>)}
    </ol>
    <footer className="flex flex-wrap justify-between gap-1">
      <button disabled={!entries.length} onClick={async () => {
        try { await navigator.clipboard.writeText(entries.map(badgeLabel).join("\n")); setStatus(c.copied); }
        catch { setStatus(c.failed); }
      }}>{status || c.copy}</button>
      <button disabled={!entries.length} onClick={() => { confirmDelete(c.clear, undefined, () => save([]), c.confirm); }}>{c.clear}</button>
    </footer>
  </aside>;
}
