import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLiveValue } from "../lib/liveAutomation";
import type { GuiLanguage } from "../types";

const labels = {
  english: ["Initial", "Live", "Channel", "Use current value as initial value"],
  german: ["Anfangswert", "Live", "Kanal", "Aktuellen Wert als Anfangswert übernehmen"],
  french: ["Valeur initiale", "En direct", "Canal", "Utiliser la valeur actuelle comme valeur initiale"],
  spanish: ["Inicial", "En vivo", "Canal", "Usar el valor actual como valor inicial"]
};

type Position = number | null;
type Display<T> = { value: T; active: boolean; title?: string; menu: ReactNode };

export function AutomationControl<T extends Position>({ control, initial, channel, cc, language, format, capture, children }: {
  control: string; initial: T; channel: number; cc?: number | null; language: GuiLanguage;
  format: (value: T) => string; capture: (value: T) => void; children: (display: Display<T>) => ReactNode;
}) {
  const live = useLiveValue(cc == null ? "" : control);
  const active = cc != null && live !== undefined;
  const value = active ? live as T : initial;
  const [start, current, midi, action] = labels[language];
  const title = cc == null ? undefined : [start + " " + format(initial), current + " " + format(value),
    midi + " " + channel, "CC " + cc].join(" · ");
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { if (!active) setAnchor(null); }, [active]);
  const trigger = useRef<HTMLButtonElement>(null);
  const open = () => {
    const box = trigger.current?.getBoundingClientRect();
    if (box) setAnchor({ x: Math.max(4, Math.min(box.left, window.innerWidth - 256)),
      y: box.bottom + 84 < window.innerHeight ? box.bottom : Math.max(4, box.top - 84) });
  };
  const close = () => { setAnchor(null); trigger.current?.focus(); };
  const menu = active && <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={!!anchor}
    aria-label={action + " · " + title} title={title} onClick={open}
    className="inline-flex h-5 min-w-5 items-center justify-center rounded bg-amber-300/15 text-xs font-bold text-amber-200 hover:bg-amber-300/30">⋯</button>;
  return <div className="contents" title={title} data-midi-live={active || undefined}
    onContextMenu={event => { if (active) { event.preventDefault(); event.stopPropagation(); open(); } }}
    onKeyDown={event => {
      if (active && (event.key === "ContextMenu" || event.shiftKey && event.key === "F10")) {
        event.preventDefault(); event.stopPropagation(); open();
      }
    }}>
    {children({ value, active, title, menu })}
    {active && anchor && createPortal(<div role="menu" className="fixed inset-0 z-[9999]"
      onPointerDown={event => { if (event.target === event.currentTarget) close(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); close(); }
      }}>
      <button type="button" role="menuitem" autoFocus
        className="absolute w-60 rounded-md border border-slate-500 bg-slate-900 p-3 text-left text-sm text-amber-100 shadow-xl hover:bg-slate-800"
        style={{ left: anchor.x, top: anchor.y }} onClick={() => { close(); capture(value); }}>
        {action}<span className="block font-mono text-xs text-slate-300">{format(value)}</span>
      </button>
    </div>, document.body)}
  </div>;
}
