import { useLayoutEffect, useRef, useState, type HTMLAttributes, type PointerEvent } from "react";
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

/** Reserve separate label rows when sparse groups share a top-left corner. */
export function layoutGroupLabels(groups: ClipGroup[], windows: Map<string, GroupWindow>, visibleLanes: string[], unit: number) {
  const labels = groups.flatMap(group => {
    const lanes = new Set<string>();
    let left = Infinity, end = -Infinity;
    for (const id of group.memberIds) {
      const member = windows.get(id);
      if (!member) continue;
      lanes.add(member.laneId);
      left = Math.min(left, member.window.clip.start * unit);
      end = Math.max(end, member.window.end * unit);
    }
    const lane = visibleLanes.find(id => lanes.has(id));
    if (!lane) return [];
    return [{ id: group.id, lane, left, right: left + Math.min(MAX_TAG_WIDTH, Math.max(54, end - left)) }];
  }).sort((a, b) => a.left - b.left);
  const ends = new Map<string, number[]>(), padding = new Map<string, number>(), offsets = new Map<string, number>();
  for (const label of labels) {
    const tracks = ends.get(label.lane) ?? [];
    const free = tracks.findIndex(right => right <= label.left);
    const level = free < 0 ? tracks.length : free;
    tracks[level] = label.right;
    ends.set(label.lane, tracks);
    offsets.set(label.id, (level + 1) * TAG_HEIGHT - 1);
    padding.set(label.lane, tracks.length * TAG_HEIGHT);
  }
  return { padding, offsets };
}

type Props = {
  groups: ClipGroup[]; windows: Map<string, GroupWindow>;
  offsets: Map<string, number>;
  visibleLanes: string[]; unit: number; headerWidth: number; language: GuiLanguage;
  preview: { ids: Set<string>; delta: number; copy: boolean; blocked: boolean } | null;
  handlers: HTMLAttributes<HTMLButtonElement>;
  start: (event: PointerEvent, group: ClipGroup) => void;
  nudge: (group: ClipGroup, direction: number) => void;
  edit: (group: ClipGroup, label: string | null) => void;
  copy: (group: ClipGroup) => void; copyLabel: string;
};

export function ClipGroupFrames({ groups, windows, offsets, visibleLanes, unit, headerWidth, language, preview, handlers, start, nudge, edit, copy, copyLabel }: Props) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [rows, setRows] = useState(new Map<string, Bounds>());
  const [rename, setRename] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ group: ClipGroup; target: ArrangerMenuTarget } | null>(null);
  const pencil = useRef<HTMLButtonElement | null>(null);
  const text = groupText[language];
  useLayoutEffect(() => {
    const container = anchor.current?.parentElement;
    if (!container) return;
    const lanes = [...container.querySelectorAll<HTMLElement>("[data-clip-lane]")];
    const measure = () => {
      const origin = container.getBoundingClientRect().top;
      const next = new Map<string, Bounds>();
      for (const lane of lanes) {
        const rect = lane.querySelector("[data-clip-timeline]")!.getBoundingClientRect();
        const top = rect.top - origin;
        next.set(lane.dataset.clipLane!, { top, bottom: top + 5 + Number(lane.dataset.windowHeight) });
      }
      setRows(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    for (const lane of lanes) observer.observe(lane.parentElement!);
    return () => observer.disconnect();
  }, [visibleLanes]);
  return <><span ref={anchor} hidden />{groups.map(group => {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const id of group.memberIds) {
      const member = windows.get(id);
      if (!member) continue;
      const delta = preview && !preview.copy && preview.ids.has(id) ? preview.delta : 0;
      left = Math.min(left, member.window.clip.start + delta);
      right = Math.max(right, member.window.end + delta);
      const row = rows.get(member.laneId);
      if (row) { top = Math.min(top, row.top); bottom = Math.max(bottom, row.bottom); }
    }
    if (!Number.isFinite(top)) return null;
    const open = (anchor: HTMLElement, x: number, y: number) => setMenu({ group, target: { anchor, x, y } });
    const dragging = preview && group.memberIds.every(id => preview.ids.has(id));
    const offset = offsets.get(group.id) ?? TAG_HEIGHT - 1;
    return <div key={group.id} data-clip-group={group.id} className="arranger-group-frame" data-blocked={!!dragging && !preview?.copy && preview?.blocked || undefined}
      style={{ left: headerWidth + left * unit, width: (right - left) * unit, top: top - offset, height: bottom - top + offset }}>
      {dragging && preview.copy && preview.delta !== 0 && <div aria-hidden className="arranger-group-copy-preview"
        data-blocked={preview.blocked || undefined} style={{ transform: `translateX(${preview.delta * unit}px)` }} />}
      <div className="arranger-group-tag" style={{ maxWidth: `min(${MAX_TAG_WIDTH}px, max(100%, 54px))` }}>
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
  {menu && groups.some(g => g.id === menu.group.id) && <ArrangerContextMenu target={menu.target} title={menu.group.label} onClose={() => setMenu(null)}>
    <button role="menuitem" className="block w-full p-1 text-left" onClick={() => { copy(menu.group); setMenu(null); }}>{copyLabel}</button>
    <button role="menuitem" className="block w-full p-1 text-left" onClick={() => { edit(menu.group, null); setMenu(null); }}>{text.ungroup}</button>
  </ArrangerContextMenu>}</>;
}
