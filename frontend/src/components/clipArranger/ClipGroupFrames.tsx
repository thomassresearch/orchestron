import { placementCopy } from './placementCopy';
import { useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type PointerEvent } from "react";
import type { ClipGroup, ClipWindow } from "../../lib/clipArranger/model";
import type { GuiLanguage } from "../../types";
import { ArrangerContextMenu, type ArrangerMenuTarget } from "../sequencer/ArrangerContextMenu";

export const groupText = {
  english: { create: "Group clips", ungroup: "Ungroup clips", rename: "Rename clip group", move: "Move clip group", boundary: "Ungroup the clips before merging across a group boundary." },
  german: { create: "Clips gruppieren", ungroup: "Clipgruppe auflösen", rename: "Clipgruppe umbenennen", move: "Clipgruppe verschieben", boundary: "Vor dem Verbinden über eine Gruppengrenze die Clipgruppe auflösen." },
  french: { create: "Grouper les clips", ungroup: "Dissocier les clips", rename: "Renommer le groupe de clips", move: "Déplacer le groupe de clips", boundary: "Dissociez les clips avant de les fusionner entre groupes." },
  spanish: { create: "Agrupar clips", ungroup: "Desagrupar clips", rename: "Cambiar nombre del grupo de clips", move: "Mover grupo de clips", boundary: "Desagrupa los clips antes de fusionarlos entre grupos." }
};
export type GroupWindow = { laneId: string; window: ClipWindow };
type Bounds = { top: number; bottom: number };
const TAG_HEIGHT = 17;
const MAX_TAG_WIDTH = 160;

type Preview = { ids: Set<string>; delta: number; copy: boolean; blocked: boolean };
const colours = ["#fde68a", "#93c5fd", "#f9a8d4", "#86efac", "#c4b5fd", "#fdba74"];
const strokes = ["dotted", "dashed", "solid"];

type Frame = {
  group: ClipGroup; left: number; right: number; first: number; last: number;
  ghost: boolean; blocked: boolean; styleIndex: number; edges: { left: number; right: number; top: number; bottom: number }; tagOffset: number;
};

/** Layout uses time and row identities, including the header representing a collapsed lane. */
export function layoutGroupFrames(groups: ClipGroup[], windows: Map<string, GroupWindow>,
  rowForLane: Map<string, string>, rowOrder: string[], unit: number, preview: Preview | null) {
  const indices = new Map(rowOrder.map((row, index) => [row, index]));
  const frames: Frame[] = [];
  for (const group of groups) {
    let left = Infinity, right = -Infinity, first = Infinity, last = -Infinity;
    let allMoving = !!preview;
    for (const id of group.memberIds) {
      const member = windows.get(id);
      if (!member) continue;
      const row = indices.get(rowForLane.get(member.laneId)!);
      if (row === undefined) continue;
      const moving = preview?.ids.has(id);
      if (!moving) allMoving = false;
      const delta = preview && moving && !preview.copy ? preview.delta : 0;
      left = Math.min(left, (member.window.clip.start + delta) * unit);
      right = Math.max(right, (member.window.end + delta) * unit);
      first = Math.min(first, row);
      last = Math.max(last, row);
    }
    if (!Number.isFinite(first)) continue;
    const frame = { group, left, right, first, last, ghost: false, blocked: !!(allMoving && !preview?.copy && preview?.blocked),
      styleIndex: 0, edges: { left: 0, right: 0, top: 0, bottom: 0 }, tagOffset: 0 };
    frames.push(frame);
    if (allMoving && preview?.copy && preview.delta) {
      frames.push({ ...frame, edges: { ...frame.edges }, ghost: true, blocked: preview.blocked, left: left + preview.delta * unit, right: right + preview.delta * unit });
    }
  }
  const padding = new Map<string, number>(), tagRows = new Map<number, number[]>();
  const available = (used: Set<number>) => {
    let level = 0;
    while (used.has(level)) level++;
    return level;
  };
  let active: Frame[] = [];
  for (const frame of frames.sort((a, b) => a.left - b.left)) {
    active = active.filter(other => other.right >= frame.left);
    const intersect = active.filter(other => other.first <= frame.last && frame.first <= other.last);
    frame.styleIndex = available(new Set(intersect.map(other => other.styleIndex)));
    for (const side of ["left", "right"] as const) {
      const used = new Set<number>();
      for (const other of intersect) {
        if (other.left === frame[side]) used.add(other.edges.left);
        if (other.right === frame[side]) used.add(other.edges.right);
      }
      frame.edges[side] = available(used);
    }
    frame.edges.top = available(new Set(intersect.filter(other => other.first === frame.first).map(other => other.edges.top)));
    frame.edges.bottom = available(new Set(intersect.filter(other => other.last === frame.last).map(other => other.edges.bottom)));
    active.push(frame);
    if (frame.ghost) continue;
    const ends = tagRows.get(frame.first) ?? [];
    const free = ends.findIndex(right => right <= frame.left);
    const level = free < 0 ? ends.length : free;
    ends[level] = frame.left + Math.min(MAX_TAG_WIDTH, Math.max(54, frame.right - frame.left));
    tagRows.set(frame.first, ends);
    frame.tagOffset = (level + 1) * TAG_HEIGHT;
    padding.set(rowOrder[frame.first], ends.length * TAG_HEIGHT);
  }
  return { frames, padding };
}

type Props = {
  frames: Frame[]; rowOrder: string[]; headerWidth: number; language: GuiLanguage;
  hover: (id: string | null) => void; focus: (id: string | null) => void;
  handlers: HTMLAttributes<HTMLButtonElement>;
  start: (event: PointerEvent, group: ClipGroup) => void;
  nudge: (group: ClipGroup, direction: number) => void;
  edit: (group: ClipGroup, label: string | null) => void;
  detach: (group: ClipGroup) => void;
  collect?: (group: ClipGroup) => void;
  copy: (group: ClipGroup) => void; copyLabel: string;
};

import { materialCopy } from "./materialCopy";
export function ClipGroupFrames({ collect, frames, rowOrder, headerWidth, language, hover, focus, handlers, start, nudge, edit, detach, copy, copyLabel }: Props) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [rows, setRows] = useState(new Map<string, Bounds>());
  const [rename, setRename] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ group: ClipGroup; target: ArrangerMenuTarget } | null>(null);
  const pencil = useRef<HTMLButtonElement | null>(null);
  const text = groupText[language];
  useLayoutEffect(() => {
    const container = anchor.current?.parentElement;
    if (!container) return;
    const elements = [...container.querySelectorAll<HTMLElement>("[data-clip-lane], [data-instrument-row]")];
    const measure = () => {
      const origin = container.getBoundingClientRect().top;
      const next = new Map<string, Bounds>();
      for (const element of elements) {
        if (element.dataset.clipLane !== undefined) {
          const timeline = element.querySelector("[data-clip-timeline]")!;
          const top = timeline.getBoundingClientRect().top - origin + 4;
          next.set("lane:" + element.dataset.clipLane, { top, bottom: top + Number(element.dataset.windowHeight) });
        } else {
          const header = element.firstElementChild!.getBoundingClientRect();
          next.set("instrument:" + element.dataset.instrumentRow, { top: header.top - origin, bottom: header.bottom - origin });
        }
      }
      setRows(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    for (const element of elements) observer.observe(element, { box: "border-box" });
    return () => observer.disconnect();
  }, [rowOrder]);
  return <><span ref={anchor} hidden />{frames.map(frame => {
    const { group, ghost, styleIndex } = frame;
    const top = rows.get(rowOrder[frame.first])?.top, bottom = rows.get(rowOrder[frame.last])?.bottom;
    if (top === undefined || bottom === undefined) return null;
    const open = (anchor: HTMLElement, x: number, y: number) => setMenu({ group, target: { anchor, x, y } });
    const style = { left: headerWidth + frame.left, width: frame.right - frame.left, top, height: bottom - top,
      "--group-colour": colours[styleIndex % colours.length], "--group-line": strokes[styleIndex % strokes.length],
      "--group-edge-insets": [frame.edges.top, -frame.edges.right, -frame.edges.bottom, frame.edges.left].map(n => n * 3 + "px").join(" ") } as CSSProperties;
    if (ghost) return <div key={"copy:" + group.id} aria-hidden className="arranger-group-frame arranger-group-copy-preview"
      data-blocked={frame.blocked || undefined} style={style} />;
    return <div key={"group:" + group.id} data-clip-group={group.id} className="arranger-group-frame"
      data-blocked={frame.blocked || undefined} style={style}>
      <div className="arranger-group-tag" style={{ top: -frame.tagOffset, maxWidth: `min(${MAX_TAG_WIDTH}px, max(100%, 54px))` }}
        onPointerEnter={() => hover(group.id)} onPointerLeave={() => hover(null)}
        onFocus={() => focus(group.id)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) focus(null); }}>
        {rename === group.id ? <input autoFocus aria-label={text.rename} defaultValue={group.label} maxLength={128}
          onFocus={e => e.currentTarget.select()} onBlur={() => setRename(null)} onKeyDown={e => {
            if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
            e.stopPropagation(); e.preventDefault();
            const label = e.currentTarget.value.trim();
            if (e.key === "Enter" && !label) return;
            if (e.key === "Enter" && label !== group.label) edit(group, label);
            setRename(null); requestAnimationFrame(() => pencil.current?.focus());
          }} /> : <button type="button" className="arranger-group-handle" title={text.move + " · " + group.label}
          aria-label={text.move + " · " + group.label} {...handlers} onPointerDown={e => start(e, group)}
          onContextMenu={e => { e.preventDefault(); e.stopPropagation(); open(e.currentTarget, e.clientX, e.clientY); }}
          onKeyDown={e => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); nudge(group, e.key === "ArrowLeft" ? -1 : 1); }
            if (e.key === "ContextMenu" || e.shiftKey && e.key === "F10" || e.key === "Enter" || e.key === " ") {
              e.preventDefault(); const box = e.currentTarget.getBoundingClientRect(); open(e.currentTarget, box.left, box.bottom);
            }
          }}>{group.label}</button>}
        <button type="button" title={text.rename} aria-label={text.rename + " · " + group.label}
          onClick={e => { pencil.current = e.currentTarget; setRename(group.id); }}>✎</button>
      </div>
    </div>;
  })}
  {menu && frames.some(f => f.group.id === menu.group.id) && <ArrangerContextMenu target={menu.target} title={menu.group.label} onClose={() => setMenu(null)}>
    <button role="menuitem" className="block w-full p-1 text-left" onClick={() => { detach(menu.group); setMenu(null); }}>{placementCopy[language].independent}</button>
    <button role="menuitem" className="block w-full p-1 text-left" onClick={() => { copy(menu.group); setMenu(null); }}>{copyLabel}</button>
    {collect&&<button role="menuitem" className="block w-full p-1 text-left" onClick={()=>{collect(menu.group);setMenu(null)}}>{materialCopy[language].add}</button>}
    <button role="menuitem" className="block w-full p-1 text-left" onClick={() => { edit(menu.group, null); setMenu(null); }}>{text.ungroup}</button>
  </ArrangerContextMenu>}</>;
}
