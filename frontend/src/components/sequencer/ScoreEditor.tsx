import { useTimelineZoom } from "../../hooks/useTimelineZoom";
import { vocalCopy } from "./vocalCopy";
import { singerAuthoring } from "../../api/singer";
import { EditableHarmony } from "./EditableHarmony";
import { VocalPanel } from "./VocalEditor";
import { useArrangementEdits } from "../../lib/clipArranger/editSession";
import { scoreBinding } from "../../lib/clipArranger/instrumentLanes";
import { pasteScoreNotes, retainLyrics, type Vocals } from "../../lib/singer";
import { links } from "../../lib/singerLyrics";
import { draggedBadge, useScratchpad } from "../../lib/keyboardScratchpad";
import { confirmDelete } from "../../lib/confirmDelete";
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { GuiLanguage, ScoreNoteState, ScorePadState, ScoreTrackState } from "../../types";
import { buildSequencerChordOptions, scaleDegreeForNote } from "../../lib/sequencer";
import { SCORE_TICKS_PER_QUARTER, scoreBeatTicks, scoreLengthTicks, scorePitchLabel } from "../../lib/scoreSequencer";
import { SubdivisionSelect } from "./SequencerTimingControls";
import { usePatternEditor } from "./PatternEditor";
import { usePerformanceEditorState } from "./PerformanceEditorState";
import { scoreCopy } from "./scoreCopy";
import { ScoreTransportContext } from "./ScoreTransportContext";
import { useAppStore } from "../../store/useAppStore";

const colors = ["#fb7185", "#fb923c", "#facc15", "#4ade80", "#22d3ee", "#60a5fa", "#c084fc"];
const button = "rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200 hover:border-cyan-300 disabled:opacity-40";
type Gesture = { kind: "draw" | "move" | "start" | "end" | "select"; x: number; rawX: number; pitch: number; ids: string[]; initial: ScoreNoteState[]; note?: ScoreNoteState };

function ScorePlayhead({ track, pad, width, height, readPosition }: {
  track: ScoreTrackState; pad: ScorePadState; width: number; height: number; readPosition?: () => number | null;
}) {
  const ref = useRef<SVGLineElement>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      const now = readPosition?.();
      const origin = track.runtimePadStartSubunit;
      const local = now != null && origin != null && track.enabled
        ? (now - origin) * track.timing.beatRateNumerator / track.timing.beatRateDenominator : -1;
      const length = scoreLengthTicks(pad, track.timing);
      const x = local >= 0 ? 64 + (local % length) / length * width : -100;
      ref.current?.setAttribute("x1", String(x)); ref.current?.setAttribute("x2", String(x));
      frame = requestAnimationFrame(update);
    };
    if (track.enabled && readPosition) update();
    else { ref.current?.setAttribute("x1", "-100"); ref.current?.setAttribute("x2", "-100"); }
    return () => cancelAnimationFrame(frame);
  }, [track.enabled, track.runtimePadStartSubunit, track.timing, pad, width, readPosition]);
  return <line ref={ref} y1={0} y2={height} stroke="#f8fafc" strokeWidth={1.5} pointerEvents="none" />;
}

export const ScoreEditor = memo(function ScoreEditor({ track, padIndex, pad, language, onCommit, onError, readPosition, soundingPad, onSubdivision, pastPads }: {
  track: ScoreTrackState; padIndex: number; pad: ScorePadState; language: GuiLanguage;
  pastPads?: ScorePadState[];
  onError?: (message: string) => void;
  onSubdivision?: (value: number) => void; onCommit: (pad: ScorePadState) => boolean; readPosition?: () => number | null; soundingPad: number;
}) {
  const c = scoreCopy(language), owner = `device:${track.id}` as const, key = `score:${padIndex}`;
  const [selected, setSelected] = usePerformanceEditorState<string[]>(owner, `${key}:selection`, []);
  const [clipboard, setClipboard] = usePerformanceEditorState<Pick<ScorePadState,"notes"|"vocals">>(owner, "scoreClipboard", { notes: [] });
  const [zoom, setZoom] = usePerformanceEditorState(owner, `${key}:zoom`, 64);
  const [row, setRow] = usePerformanceEditorState(owner, `${key}:row`, 24);
  const [expression, setExpression] = usePerformanceEditorState(owner, "expressionOpen", false);
  const [harmony,setHarmony]=usePerformanceEditorState(owner,key+":harmony",false);
  const [layer,setLayer]=useState<SVGGElement|null>(null);
  const [curveLayer, setCurveLayer] = useState<SVGGElement | null>(null);
  const compact = usePatternEditor();
  const [savedScroll, saveScroll] = usePerformanceEditorState(owner, `${key}:scroll`, () => {
    const beatTicks = scoreBeatTicks(track.timing);
    const duration = scoreLengthTicks(pad, track.timing);
    const first = compact && pad.notes.reduce<ScoreNoteState | undefined>((earliest, note) =>
      note.startTicks < duration && (!earliest || note.startTicks < earliest.startTicks) ? note : earliest, undefined);
    return first ? { left: Math.floor(first.startTicks / beatTicks * zoom), top: Math.max(0, 127 - first.pitch - (pad.vocals ? 2 : 0)) * row }
      : { left: 0, top: 50 * 24 };
  });
  const [tool, setTool] = usePerformanceEditorState<"draw" | "select">(owner, "scoreTool", "draw");
  const [position, setPosition] = useState(0);
  const showLyrics = useRef<(focus?: boolean) => void>(null);
  const draftArrangement = useArrangementEdits(s=>s.session?.model);
  const singer = useAppStore(state => {
    const binding = scoreBinding(track.id,draftArrangement ? {...state.sequencer,clipArrangement:draftArrangement} : state.sequencer,state.sequencerInstruments);
    return binding && state.patches.some(p=>p.id===binding.patchId && p.has_singer && !p.is_template && !p.always_on) ? binding : undefined;
  });
  const [target, setTarget] = usePerformanceEditorState(owner, "expressionTarget:" + (singer?.singer?.harmony?.lineupId ?? singer?.id), "");
  const editingHarmony=!!(singerAuthoring() && singer?.singer && harmony);
  const transport = useContext(ScoreTransportContext);
  const clipKey = useAppStore(s => s.clipEditingKey);
  const [appendOverflow, setAppendOverflow] = useState(false);
  const [pressedPitches, setPressedPitches] = useState<number[]>([]);
  const heldKeys = useRef(new Map<string, { pitch: number; release: () => void }>());
  const releaseKey = (input: string) => heldKeys.current.get(input)?.release();
  const releaseKeys = useCallback(() => {
    for (const held of [...heldKeys.current.values()]) held.release();
  }, []);
  const pressKey = (input: string, pitch: number) => {
    releaseKey(input);
    if (!transport) return;
    const release = transport.previewNote({ trackId: track.id, pitch, midiChannel: track.midiChannel,
      piano: !!singer,
      scaleRoot: pad.scaleRoot, scaleType: pad.scaleType, mode: pad.mode }, () => {
      heldKeys.current.delete(input);
      setPressedPitches([...heldKeys.current.values()].map(held => held.pitch));
    });
    heldKeys.current.set(input, { pitch, release });
    setPressedPitches([...heldKeys.current.values()].map(held => held.pitch));
  };
  useEffect(() => {
    const hide = () => { if (document.hidden) releaseKeys(); };
    window.addEventListener("blur", releaseKeys);
    document.addEventListener("visibilitychange", hide);
    return () => { window.removeEventListener("blur", releaseKeys); document.removeEventListener("visibilitychange", hide); releaseKeys(); };
  }, [track.id, track.midiChannel, singer?.id, padIndex, clipKey, releaseKeys]);
  useEffect(() => { setAppendOverflow(false); }, [pad]);
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ScoreNoteState[] | null>(null);
  const [marquee, setMarquee] = useState<{ a: number; b: number; low: number; high: number } | null>(null);
  const [view, setView] = useState({ ...savedScroll, width: 900, height: 360 });
  const scroll = useRef<HTMLDivElement>(null), gesture = useRef<Gesture | null>(null), previewRef = useRef<ScoreNoteState[] | null>(null);
  const zoomTop = useRef<number>();
  useLayoutEffect(() => {
    if (scroll.current && zoomTop.current !== undefined) scroll.current.scrollTop = zoomTop.current;
    zoomTop.current = undefined;
  }, [row]);
  const beat = scoreBeatTicks(track.timing), step = beat / track.timing.stepsPerBeat, length = scoreLengthTicks(pad, track.timing);
  const width = pad.lengthBeats * zoom, height = 128 * row + 28;
  const fitZoom = Math.max(2 ** -4, (view.width - 64) / pad.lengthBeats);
  // A short pattern can already exceed 256 px per beat after Fit score.
  const maxZoomPower = Math.max(8, Math.ceil(Math.log2(Math.max(fitZoom, zoom))));
  const snap = (x: number) => Math.round(x / step) * step;
  const resizeNote = (note: ScoreNoteState, edge: "start" | "end", delta: number) => {
    const end = note.startTicks + note.durationTicks;
    // Keep the selected grid (including tuplets), with one extra stop at a 32nd on coarser grids.
    const minimum = Math.min(step, SCORE_TICKS_PER_QUARTER / 8);
    const limit = edge === "start" ? end - minimum : note.startTicks + minimum;
    const target = (edge === "start" ? note.startTicks : end) + delta;
    const grid = snap(target);
    const nearest = Math.abs(target - limit) < Math.abs(target - grid) ? limit : grid;
    if (edge === "start") {
      const startTicks = Math.max(0, Math.min(limit, nearest));
      return { ...note, startTicks, durationTicks: end - startTicks };
    }
    return { ...note, durationTicks: Math.min(length, Math.max(limit, nearest)) - note.startTicks };
  };
  const points = preview ?? pad.notes;
  const [lyricPreview, setLyricPreview] = useState<Vocals>();
  const vocals = lyricPreview ?? pad.vocals;
  const assigned = useMemo(() => {
    if (!singer) return;
    return new Set([...(vocals ? links(vocals).keys() : []), ...(vocals?.silentNoteIds ?? [])]);
  }, [singer, vocals]);
  const property = pad.notes.find(n => n.id === propertyId);
  const chordOptions = useMemo(() => buildSequencerChordOptions(property?.pitch ?? null, pad.scaleRoot, pad.mode), [property?.pitch, pad.scaleRoot, pad.mode]);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    el.scrollLeft = savedScroll.left; el.scrollTop = savedScroll.top;
    const resize = () => setView(v => ({ ...v, width: el.clientWidth || 900, height: el.clientHeight || 360 }));
    resize(); const observer = new ResizeObserver(resize); observer.observe(el);
    return () => observer.disconnect();
    // Scroll is restored once when opening a pad; scrolling does not reset it.
  }, [padIndex]);
  const cancel = () => { gesture.current = null; previewRef.current = null; setPreview(null); setMarquee(null); };
  useEffect(() => { setPropertyId(null); cancel(); }, [padIndex]);
  const anchor = useRef<{ beat: number; offset: number; left?: number; scale: number }>();
  useTimelineZoom(scroll, (factor, clientX) => {
    const el = scroll.current!;
    const offset = Math.max(0, Math.min(view.width - 64, clientX - el.getBoundingClientRect().left - el.clientLeft - 64));
    const last = anchor.current;
    // Retain the exact beat across small pinch increments and rounded DOM scroll positions.
    const same = last && last.scale === zoom && last.offset === offset && last.left === el.scrollLeft;
    const beat = same ? last.beat : (el.scrollLeft + offset) / zoom;
    const scale = Math.max(2 ** -4, Math.min(2 ** maxZoomPower, (last && last.left === undefined ? last.scale : zoom) * factor));
    anchor.current = scale === zoom ? undefined : { beat, offset, scale };
    setZoom(scale);
  }, { cancelTouchEdit: () => {
    cancel();
    setSelected(selected);
    setPosition(position);
  } });
  useLayoutEffect(() => {
    const el = scroll.current, target = anchor.current;
    if (!el || !target || target.left !== undefined || target.scale !== zoom) {
      anchor.current = undefined;
      return;
    }
    const left = target.beat * zoom - target.offset;
    const max = Math.max(0, width + 64 - view.width);
    el.scrollLeft = Math.max(0, Math.min(max, left));
    target.left = el.scrollLeft;
    if (left < 0 || left > max) anchor.current = undefined;
    const next = { left: el.scrollLeft, top: el.scrollTop };
    saveScroll(next);
    setView(v => ({ ...v, ...next }));
  }, [zoom, width, view.width, saveScroll]);
  const selectedSet = new Set(selected);
  function toggleExpression(open: boolean) {
    if(open)setHarmony(false);
    if (open && !expression && scroll.current) {
      cancel();
      setPropertyId(null);
      const silent = new Set(vocals?.silentNoteIds);
      const sung = pad.notes.filter(n => n.velocity && !silent.has(n.id) && n.startTicks < length);
      const inView = sung.filter(n => n.startTicks / beat * zoom < view.left + view.width - 64 &&
        (n.startTicks + n.durationTicks) / beat * zoom > view.left);
      const focus = inView.find(n => selectedSet.has(n.id)) ?? inView[0] ?? sung[0];
      if (focus) {
        if (!inView.length) scroll.current.scrollLeft = focus.startTicks / beat * zoom;
        // Centre the phrase when it fits. Otherwise keep the selected note in reach.
        const pitches = inView.map(n => n.pitch);
        const low = Math.min(focus.pitch, ...pitches), high = Math.max(focus.pitch, ...pitches);
        const middle = (high - low + 5) * row <= view.height - 28 ? (high + low) / 2 : focus.pitch;
        scroll.current.scrollTop = (127.5 - middle) * row - (view.height - 28) / 2;
      }
    }
    setExpression(open);
  }
  const visible = points.filter(n => n.startTicks < length && 64 + n.startTicks / beat * zoom <= view.left + view.width &&
    64 + Math.min(length, n.startTicks + n.durationTicks) / beat * zoom >= view.left + 64 &&
    (127 - n.pitch) * row + 28 >= view.top - row && (127 - n.pitch) * row + 28 < view.top + view.height);
  const pitchTop = Math.max(0, Math.floor((view.top - 28) / row)), pitchBottom = Math.min(127, Math.ceil((view.top + view.height - 28) / row));
  const rows = Array.from({ length: pitchBottom - pitchTop + 1 }, (_, i) => pitchTop + i);
  const beatStride = zoom < 8 ? track.timing.meterNumerator * Math.ceil(30 / zoom / track.timing.meterNumerator) : 1;
  const beatStart = Math.max(0, Math.floor((view.left - 64) / zoom / beatStride) * beatStride);
  const beats = Array.from({ length: Math.max(0, Math.min(Math.ceil((pad.lengthBeats - beatStart + 1) / beatStride), Math.ceil(view.width / zoom / beatStride) + 3)) }, (_, i) => i * beatStride + beatStart).filter(b => b <= pad.lengthBeats);
  const coords = (e: ReactPointerEvent<SVGSVGElement> | React.DragEvent<SVGSVGElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    const rawX = (e.clientX - bounds.left + view.left - 64) / zoom * beat;
    return { rawX, x: Math.max(0, Math.min(length, snap(rawX))),
      pitch: Math.max(0, Math.min(127, 127 - Math.floor((e.clientY - bounds.top + view.top - 28) / row))) };
  };
  const dragging = useScratchpad(s => s.dragging);
  const [dropTime, setDropTime] = useState<number | null>(null);
  const badgeDrop = (e: React.DragEvent<SVGSVGElement>, commit: boolean) => {
    if(editingHarmony)return;
    const badge = draggedBadge(e.dataTransfer, commit);
    if (!badge) return;
    e.preventDefault(); e.stopPropagation();
    const bounds = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - bounds.left;
    if (x < 64 || x + view.left >= width + 64 || e.clientY - bounds.top + view.top < 28) {
      e.dataTransfer.dropEffect = "none"; setDropTime(null); return;
    }
    const startTicks = Math.min(coords(e).x, length - step);
    if (!commit) { e.dataTransfer.dropEffect = "copy"; setDropTime(startTicks); return; }
    setDropTime(null);
    const added = badge.notes.filter(pitch => !pad.notes.some(n =>
      n.pitch === pitch && n.startTicks === startTicks && n.durationTicks === step
    )).map(pitch => ({ id: crypto.randomUUID(), pitch, startTicks, durationTicks: step, velocity: badge.velocity }));
    if (added.length && onCommit({ ...pad, notes: [...pad.notes, ...added] })) {
      setSelected(added.map(n => n.id)); setPropertyId(null); setPosition(startTicks);
      // Fixed pitches may be outside the visible rows, even when the drop time is visible.
      const el = scroll.current;
      if (el) {
        const top = (127 - Math.max(...badge.notes)) * row + 28;
        const bottom = (128 - Math.min(...badge.notes)) * row + 28;
        if (top < el.scrollTop || bottom > el.scrollTop + el.clientHeight) {
          el.scrollTop = Math.max(0, bottom - el.clientHeight, Math.min(top, (top + bottom - el.clientHeight) / 2));
        }
      }
    }
  };
  const down = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (editingHarmony || expression || e.button !== 0 || (e.target as Element).closest("[data-keyboard]")) return;
    const bounds = e.currentTarget.getBoundingClientRect();
    if (e.clientX - bounds.left + view.left >= 64 + width && !(e.target as Element).closest("[data-note]")) return;
    e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId);
    const p = coords(e); setPosition(p.x); setPropertyId(null);
    const element = (e.target as Element).closest("[data-note]");
    const note = pad.notes.find(n => n.id === element?.getAttribute("data-note"));
    if (note) {
      const ids = e.metaKey || e.ctrlKey ? selectedSet.has(note.id) ? selected.filter(id => id !== note.id) : [...selected, note.id]
        : selectedSet.has(note.id) ? selected : [note.id];
      setSelected(ids);
      if (!ids.includes(note.id)) return;
      gesture.current = { kind: element?.getAttribute("data-edge") as "start" | "end" || "move", ...p, ids, initial: pad.notes, note };
    } else if (tool === "select") {
      gesture.current = { kind: "select", ...p, ids: [], initial: pad.notes };
      setSelected([]);
    } else {
      const n: ScoreNoteState = { id: crypto.randomUUID(), pitch: p.pitch, startTicks: Math.min(p.x, length - step), durationTicks: step, velocity: 100 };
      gesture.current = { kind: "draw", ...p, x: n.startTicks, ids: [n.id], initial: pad.notes, note: n };
      previewRef.current = [...pad.notes, n]; setPreview(previewRef.current); setSelected([n.id]);
    }
  };
  const move = (e: ReactPointerEvent<SVGSVGElement>) => {
    const g = gesture.current; if (!g) return;
    const p = coords(e);
    if (g.kind === "draw") p.x = Math.min(p.x, length - step);
    const delta = p.x - g.x;
    if (g.kind === "select") {
      const m = { a: Math.min(g.x, p.x), b: Math.min(length, Math.max(g.x, p.x) + step), low: Math.min(g.pitch, p.pitch), high: Math.max(g.pitch, p.pitch) };
      setMarquee(m); setSelected(pad.notes.filter(n => n.pitch >= m.low && n.pitch <= m.high && n.startTicks < m.b && n.startTicks + n.durationTicks > m.a).map(n => n.id)); return;
    }
    const selection = new Set(g.ids);
    let next = g.initial;
    if (g.kind === "draw" && g.note) next = [...g.initial, { ...g.note, startTicks: Math.min(g.x, p.x), durationTicks: Math.abs(delta) + step }];
    else if (g.kind === "move") {
      const chosen = g.initial.filter(n => selection.has(n.id));
      const shift = Math.max(-Math.min(...chosen.map(n => n.startTicks)), Math.min(delta, length - step - Math.max(...chosen.map(n => n.startTicks))));
      const pitchShift = Math.max(-Math.min(...chosen.map(n => n.pitch)), Math.min(p.pitch - g.pitch, 127 - Math.max(...chosen.map(n => n.pitch))));
      next = g.initial.map(n => selection.has(n.id) ? { ...n, startTicks: Math.max(0, Math.min(length - step, snap(n.startTicks + shift))), pitch: n.pitch + pitchShift } : n);
    } else if (g.note && (g.kind === "start" || g.kind === "end")) {
      const resized = resizeNote(g.note, g.kind, p.rawX - g.rawX);
      next = g.initial.map(n => n.id === resized.id ? resized : n);
    }
    previewRef.current = next; setPreview(next);
  };
  const copy = () => setClipboard(structuredClone({ notes: pad.notes.filter(n => selectedSet.has(n.id)), vocals: pad.vocals }));
  const paste = () => {
    if (!clipboard.notes.length) return;
    let next: ScorePadState;
    try {
      next = pasteScoreNotes(pad, clipboard, position, length);
    } catch (error) {
      if (!onError) throw error;
      onError(`${c.error}: ${String(error)}`);
      return;
    }
    if (onCommit(next)) setSelected(next.notes.slice(pad.notes.length).map(n => n.id));
  };
  const appendNote = (pitch: number) => {
    const startTicks = pad.notes.reduce((end, note) => Math.max(end, note.startTicks + note.durationTicks), 0);
    if (startTicks + SCORE_TICKS_PER_QUARTER > length) { setAppendOverflow(true); return; }
    setAppendOverflow(false);
    const note = { id: crypto.randomUUID(), pitch, startTicks, durationTicks: SCORE_TICKS_PER_QUARTER, velocity: 100 };
    if (!onCommit({ ...pad, notes: [...pad.notes, note] })) return;
    setSelected([note.id]); setPropertyId(null);
    const el = scroll.current;
    if (el) {
      const start = startTicks / beat * zoom, end = (startTicks + note.durationTicks) / beat * zoom;
      if (start < el.scrollLeft) el.scrollLeft = start;
      else if (end > el.scrollLeft + view.width - 64) el.scrollLeft = Math.min(start, end - view.width + 64);
      const next = { left: el.scrollLeft, top: el.scrollTop };
      saveScroll(next); setView(v => ({ ...v, ...next }));
    }
  };
  return <div className="ws-score-editor space-y-2">
    <div className="ws-score-tools flex flex-wrap items-center gap-2">
      {(["draw", "select"] as const).map(t => <button key={t} className={`${button} ${!editingHarmony && !expression && tool === t ? "!border-cyan-300 !text-cyan-200" : ""}`} aria-pressed={!editingHarmony && !expression && tool === t} onClick={() => { setExpression(false); setHarmony(false); setTool(t); }}>{c[t]}</button>)}
      {singerAuthoring() && singer && <button className={button + " !border-teal-600 !text-teal-200"} onClick={() => showLyrics.current?.()}>{vocalCopy(language)("lyrics")}</button>}
      {singerAuthoring() && singer?.singer && <button className={button+" !border-teal-600 !text-teal-200"} aria-pressed={editingHarmony} onClick={()=>{cancel();setExpression(false);setPropertyId(null);setHarmony(!harmony);
        if(!harmony&&scroll.current&&pad.notes.length){
          const first=pad.notes.find(n=>n.startTicks+n.durationTicks>view.left*beat/zoom&&n.startTicks<length);
          if(first)scroll.current.scrollTop=Math.max(0,(127-first.pitch)*row-view.height/2+28);
        }
      }}>{vocalCopy(language)("harmony")}</button>}
      {onSubdivision && <SubdivisionSelect timing={track.timing} language={language} onChange={onSubdivision} />}
      <button className={button} onClick={copy} disabled={editingHarmony||!selected.length}>{c.copy}</button><button className={button} onClick={paste} disabled={editingHarmony||!clipboard.notes.length}>{c.paste}</button>
      <button className={button} onClick={() => { setZoom(fitZoom); if (scroll.current) scroll.current.scrollLeft = 0; }}>{c.fit}</button>
      <label className="text-xs text-slate-400">{c.zoom} <input aria-label={c.zoom} type="range" min={-4} max={maxZoomPower} step={0.1} value={Math.log2(zoom)} onChange={e => setZoom(2 ** Number(e.target.value))} /></label>
      <label className="text-xs text-slate-400">{c.height} <input aria-label={c.height} type="range" min={14} max={72} value={row} onChange={e => {
        const next = Number(e.target.value);
        const centre = (view.height - 28) / 2;
        zoomTop.current = (view.top + centre) * next / row - centre;
        setRow(next);
      }} /></label>
    </div>
    {appendOverflow && <p role="alert" className="text-sm text-amber-300">{c.appendOverflow}</p>}
    {property && <div className="flex flex-wrap items-end gap-3 rounded border border-cyan-800 bg-slate-900 p-2" role="group" aria-label={c.properties}>
      <span className="text-sm text-cyan-200">{scorePitchLabel(property.pitch)}</span>
      <label className="text-xs">{c.velocity} <input className="w-16 rounded bg-slate-950 p-1" type="number" min={0} max={127} value={property.velocity} onChange={e => { const velocity = Number(e.target.value); if (Number.isInteger(velocity) && velocity >= 0 && velocity <= 127) onCommit({ ...pad, notes: pad.notes.map(n => n.id === property.id ? { ...n, velocity } : n) }); }} /></label>
      <label className="text-xs">{c.chord} <select className="rounded bg-slate-950 p-1" value="" onChange={e => {
        const chord = chordOptions.find(o => o.value === e.target.value); if (!chord) return;
        const added = chord.notes.filter(pitch => !pad.notes.some(n => n.pitch === pitch && n.startTicks === property.startTicks && n.durationTicks === property.durationTicks)).map(pitch => ({ ...property, pitch, id: crypto.randomUUID() }));
        onCommit({ ...pad, notes: [...pad.notes, ...added] }); setSelected([property.id, ...added.map(n => n.id)]);
      }}><option value="">—</option>{(["diatonic", "chromatic"] as const).map(group => <optgroup key={group} label={group === "diatonic" ? c.inScale : c.outScale}>{chordOptions.filter(o => o.group === group).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup>)}</select></label>
      <button className={button} onClick={() => { confirmDelete(c.delete, scorePitchLabel(property.pitch), () => { onCommit(retainLyrics({ ...pad, notes: pad.notes.filter(n => n.id !== property.id) })); setPropertyId(null); }); }}>{c.delete}</button>
      <button className={button} aria-label={c.close} onClick={() => setPropertyId(null)}>×</button>
    </div>}
    {editingHarmony&&singer&&<EditableHarmony editExpression={(partId, noteId) => {
      setTarget(partId);
      if (noteId) setSelected([noteId]);
      showLyrics.current?.(false);
      toggleExpression(true);
    }} key={JSON.stringify([singer.id,track.id,padIndex,clipKey])} {...{binding:singer,track,pad,view,row,zoom,beat,length,layer,onCommit,language}}/>}
    <div className="ws-score-panes">
    <div ref={scroll} className="ws-score-grid relative h-[360px] overflow-auto rounded border border-slate-700 bg-slate-950" onScroll={e => {
      const next = { left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop }; saveScroll(next); setView(v => ({ ...v, ...next }));
    }}>
      <div style={{ width: Math.max(width + 64, view.width), height, position: "relative" }}>
        <svg role="application" aria-label={`${track.name} ${c.title}`} tabIndex={0} width={view.width} height={view.height}
          viewBox={`${view.left} ${view.top} ${view.width} ${view.height}`} style={{ position: "absolute", left: view.left, top: view.top, touchAction: "none" }}
          onDragOver={e => badgeDrop(e, false)} onDrop={e => badgeDrop(e, true)}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTime(null); }}
          onPointerDown={down} onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
          onPointerUp={() => { const next = previewRef.current; cancel(); if (next) onCommit({ ...pad, notes: next }); }}
          onContextMenu={e => { e.preventDefault(); if(editingHarmony)return; const id = (e.target as Element).closest("[data-note]")?.getAttribute("data-note"); if (id) { setSelected([id]); setPropertyId(id); } }}
          onKeyDown={e => {
            if (editingHarmony || expression || (e.target as Element).closest("[data-keyboard]")) return;
            if (e.key === "Escape") { cancel(); setPropertyId(null); }
            if (e.key === "F10" && e.shiftKey && selected[0]) { e.preventDefault(); setPropertyId(selected[0]); }
            if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); if (selectedSet.size) confirmDelete(c.delete, selectedSet.size, () => onCommit(retainLyrics({ ...pad, notes: pad.notes.filter(n => !selectedSet.has(n.id)) }))); }
            if (e.metaKey || e.ctrlKey) {
              if (e.key.toLowerCase() === "c") { e.preventDefault(); copy(); }
              if (e.key.toLowerCase() === "v") { e.preventDefault(); paste(); }
              if (e.key.toLowerCase() === "a") { e.preventDefault(); setSelected(pad.notes.map(n => n.id)); }
            }
          }}>
          <rect x={view.left} y={view.top} width={view.width} height={view.height} fill="#020617" />
          {rows.map(i => { const pitch = 127 - i, degree = scaleDegreeForNote(pitch, pad.scaleRoot, pad.mode), y = i * row + 28; return <g key={i}>
            <rect x={view.left + 64} y={y} width={Math.max(0, Math.min(width - view.left, view.width - 64))} height={row} fill={degree ? colors[degree - 1] : "#64748b"} opacity={degree === 1 ? 0.14 : degree ? 0.065 : 0.02} />
            <line x1={view.left + 64} x2={Math.max(view.left + 64, Math.min(64 + width, view.left + view.width))} y1={y + row} y2={y + row} stroke="#334155" strokeWidth={0.5} />
          </g>; })}
          {beats.map(b => <g key={b}><line x1={64 + b * zoom} x2={64 + b * zoom} y1={view.top} y2={view.top + view.height} stroke={b % track.timing.meterNumerator === 0 ? "#64748b" : "#334155"} />
            {b < pad.lengthBeats && zoom / track.timing.stepsPerBeat > 6 && Array.from({ length: track.timing.stepsPerBeat - 1 }, (_, j) => <line key={j} x1={64 + (b + (j + 1) / track.timing.stepsPerBeat) * zoom} x2={64 + (b + (j + 1) / track.timing.stepsPerBeat) * zoom} y1={view.top} y2={view.top + view.height} stroke="#1e293b" />)}</g>)}
          <line data-pattern-end="true" x1={64 + width} x2={64 + width} y1={view.top} y2={view.top + view.height} stroke="#64748b" />
          {visible.map(n => { const x = 64 + n.startTicks / beat * zoom, y = (127 - n.pitch) * row + 29, w = Math.max(3, (Math.min(length, n.startTicks + n.durationTicks) - n.startTicks) / beat * zoom), degree = scaleDegreeForNote(n.pitch, pad.scaleRoot, pad.mode);
            const missing = assigned && n.velocity > 0 && !assigned.has(n.id);
            return <g key={n.id} data-note={n.id} data-missing-lyric={missing || undefined} opacity={editingHarmony?0.65:expression ? 0.45 : 1}>
            {missing && <title>{scorePitchLabel(n.pitch)} · {vocalCopy(language)("missing")}</title>}
            <rect data-note={n.id} x={x} y={y} width={w} height={row - 2} rx={3} fill={degree ? colors[degree - 1] : "#94a3b8"} opacity={0.55 + n.velocity / 127 * 0.4} stroke={selectedSet.has(n.id) ? "#fff" : "#0f172a"} strokeWidth={selectedSet.has(n.id) ? 2 : 1} />
            {!expression && w > (missing ? 44 : 28) && <text x={x + 7} y={y + row * 0.65} fontSize={10} fill="#0f172a" pointerEvents="none">{scorePitchLabel(n.pitch)}</text>}
            {missing && <g pointerEvents="none">
              <rect x={x + 1} y={y + 1} width={w - 2} height={row - 4} rx={3} fill="none" stroke="#f97316" strokeWidth={3} strokeDasharray="6 2" />
              {w >= 16 && <text x={x + w - 9} y={y + row * 0.67} textAnchor="middle" fill="#431407" stroke="#ffedd5" strokeWidth={2} paintOrder="stroke" fontWeight={900} fontSize={13}>!</text>}
            </g>}
            <rect data-note={n.id} data-edge="start" x={x} y={y} width={Math.min(6, w / 3)} height={row - 2} fill="transparent" style={{ cursor: "ew-resize" }} />
            <rect data-note={n.id} data-edge="end" x={x + w - Math.min(6, w / 3)} y={y} width={Math.min(6, w / 3)} height={row - 2} fill="transparent" style={{ cursor: "ew-resize" }} />
          </g>; })}
          {dragging && dropTime !== null && <g pointerEvents="none">
            <line x1={64 + dropTime / beat * zoom} x2={64 + dropTime / beat * zoom} y1={28} y2={height} stroke="#5eead4" />
            {dragging.notes.map(pitch => <rect key={pitch} x={64 + dropTime / beat * zoom} y={(127 - pitch) * row + 29}
              width={step / beat * zoom} height={row - 2} rx={3} fill="#5eead488" stroke="#99f6e4" />)}
          </g>}
          {marquee && <rect x={64 + marquee.a / beat * zoom} y={(127 - marquee.high) * row + 28} width={(marquee.b - marquee.a) / beat * zoom} height={(marquee.high - marquee.low + 1) * row} fill="#22d3ee22" stroke="#22d3ee" pointerEvents="none" />}
          <g ref={setLayer} />
          <g ref={setCurveLayer} />
          {soundingPad === padIndex && <ScorePlayhead track={track} pad={pad} width={width} height={height} readPosition={readPosition} />}
          {rows.map(i => { const pitch = 127 - i, degree = scaleDegreeForNote(pitch, pad.scaleRoot, pad.mode), black = [1,3,6,8,10].includes(pitch % 12), pressed = pressedPitches.includes(pitch); return <g key={i} data-keyboard="true"
            role="button" tabIndex={0} aria-label={scorePitchLabel(pitch)} aria-pressed={pressed} className="cursor-pointer focus:outline focus:outline-2 focus:outline-cyan-300"
            onPointerDown={e => {
              if (e.button !== 0) return;
              e.preventDefault(); e.stopPropagation();
              e.currentTarget.focus({ preventScroll: true }); e.currentTarget.setPointerCapture(e.pointerId);
              pressKey(`pointer:${e.pointerId}`, pitch);
            }}
            onPointerUp={e => { e.stopPropagation(); releaseKey(`pointer:${e.pointerId}`); }}
            onPointerCancel={e => { e.stopPropagation(); releaseKey(`pointer:${e.pointerId}`); }}
            onLostPointerCapture={e => { e.stopPropagation(); releaseKey(`pointer:${e.pointerId}`); }}
            onDoubleClick={e => { e.preventDefault(); e.stopPropagation(); if (!editingHarmony&&e.button === 0) appendNote(pitch); }}
            onKeyDown={e => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault(); e.stopPropagation(); if (!e.repeat) pressKey(`key:${pitch}:${e.key}`, pitch);
              } else if (e.key === "Escape") releaseKeys();
            }}
            onKeyUp={e => {
              if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); releaseKey(`key:${pitch}:${e.key}`); }
            }}
            onBlur={e => {
              releaseKey(`key:${pitch}:Enter`); releaseKey(`key:${pitch}: `);
              if (!(e.relatedTarget instanceof Element) || !e.relatedTarget.closest("[data-keyboard]") ||
                  !e.currentTarget.ownerSVGElement?.contains(e.relatedTarget)) releaseKeys();
            }}>
            <title>{singer ? vocalCopy(language)("keyboard") : c.keyboardHint}</title>
            <rect x={view.left} y={i * row + 28} width={64} height={row} fill={pressed ? "#22d3ee" : black ? "#0f172a" : "#cbd5e1"} stroke="#475569" />
            {degree && <rect x={view.left + 57} y={i * row + 29} width={6} height={row - 2} fill={colors[degree - 1]} />}
            <text x={view.left + 7} y={i * row + 28 + row * 0.7} fontSize={11} fill={black && !pressed ? "#e2e8f0" : "#0f172a"}>{scorePitchLabel(pitch)}{degree ? ` · ${degree}` : ""}</text>
          </g>; })}
          <rect data-keyboard="true" x={view.left} y={view.top} width={view.width} height={26} fill="#0f172a" />
          {beats.filter(b => b < pad.lengthBeats && b % Math.max(track.timing.meterNumerator, Math.ceil(42 / zoom / track.timing.meterNumerator) * track.timing.meterNumerator) === 0).map(b => <text key={b} x={64 + b * zoom + 4} y={view.top + 17} fill="#cbd5e1" fontSize={11}>{Math.floor(b / track.timing.meterNumerator) + 1}</text>)}
        </svg>
      </div>
    </div>
    <VocalPanel showLyrics={showLyrics} binding={singer} track={track} pad={pad} language={language} selected={selected} position={position} pastPads={pastPads} onPreview={setLyricPreview}
      roll={{ target, setTarget, layer: curveLayer, row, top: view.top, height: view.height, editing: expression, toggle: toggleExpression }}
      select={(ids, reveal = true) => {
        setSelected(ids);
        if (!reveal) return;
        const note=pad.notes.find(n=>n.id===ids[0]), el=scroll.current;
        if (!note || !el) return;
        const x=note.startTicks/beat*zoom, y=(127-note.pitch)*row;
        if(x<el.scrollLeft || x>=el.scrollLeft+view.width-64) el.scrollLeft=Math.max(0,x-view.width/3);
        if(y<el.scrollTop || y+row>=el.scrollTop+view.height-28) el.scrollTop=Math.max(0,y-view.height/2);
      }} onCommit={onCommit} beat={beat} length={length} left={view.left} width={view.width} zoom={zoom}/>
    </div>
    {!pad.notes.length && <p className="text-xs text-slate-500">{c.empty}</p>}
  </div>;
});
