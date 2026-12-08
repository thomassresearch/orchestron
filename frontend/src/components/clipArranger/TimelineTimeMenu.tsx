import { useLayoutEffect, useRef, useState } from "react";
import type { GuiLanguage, SequencerState } from "../../types";
import { captureClips } from "../../lib/clipArranger/clipboard";
import { sourceKeys } from "../../lib/clipArranger/migration";
import { QUARTER_TICKS, type ClipArrangement, type LaneTiming } from "../../lib/clipArranger/model";
import { copyClipRange, editTime } from "../../lib/clipArranger/operations";
import { confirmDelete } from "../../lib/confirmDelete";
import { arrangementForCopy, stageClipWindowEdit } from "../../store/arrangementEdits";
import { setClipClipboard } from "../../store/clipClipboard";
import { clipCopy } from "./copy";
import { clipButton, clipButtonClass } from "./buttonStyles";
import { ClipPaste } from "./ClipPaste";

export type TimeMenuLocation = { x: number; y: number; tick: number; laneId?: string } &
  ({ kind: "range"; end: number } | { kind: "playhead" });

const beat = (tick: number) => Number((tick / QUARTER_TICKS).toFixed(4));

import { materialCopy } from "./materialCopy";
export function TimelineTimeMenu({ collect, location, language, defaultLength, onClose, onError, model, sequencer, timings }: {
  collect?:(model:ClipArrangement,content:ReturnType<typeof captureClips>,start:number)=>void;
  location: TimeMenuLocation; language: GuiLanguage; defaultLength: number; onClose: () => void;
  onError: (message: string) => void; model: ClipArrangement; sequencer: SequencerState; timings: LaneTiming;
}) {
  const c = clipCopy(language);
  const dialog = useRef<HTMLDialogElement>(null);
  const [scope, setScope] = useState("");
  const [error, setError] = useState("");
  const lanes = scope ? [scope] : model.lanes.map(lane => lane.id);
  const range = location.kind === "range";
  const title = range ? c.rangeActions : c.playheadActions;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    function position() {
      const bounds = el.getBoundingClientRect();
      el.style.left = Math.max(0, Math.min(location.x, window.innerWidth - bounds.width)) + "px";
      el.style.top = Math.max(0, Math.min(location.y, window.innerHeight - bounds.height)) + "px";
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(el);
    window.addEventListener("resize", position);
    return () => { window.removeEventListener("resize", position); observer.disconnect(); el.close(); };
  }, [location]);

  const stageTime = (operation: "close" | "insert", ticks: number) =>
    stageClipWindowEdit(base => ({ model: editTime(base, lanes, location.tick, ticks, operation, timings) }));
  const run = (action: () => void) => {
    try { action(); onClose(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  return <dialog ref={dialog} aria-label={title} className="fixed m-0 max-h-[95dvh] max-w-[min(95vw,24rem)] overflow-auto rounded border border-slate-600 bg-slate-900 p-3 text-xs text-slate-200"
    onCancel={onClose} onClick={e => { if (e.target === e.currentTarget) {
      const b = e.currentTarget.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) onClose();
    } }}>
    {location.kind === "range" ? <div className="grid gap-2">
      <strong>{title} · {beat(location.tick)}–{beat(location.end)} {c.beats}</strong>
      <select aria-label={c.trackScope} value={scope} onChange={e => setScope(e.target.value)} className="rounded bg-slate-800 p-1">
        <option value="">{c.allTracks}</option>
        {model.lanes.map(lane => <option key={lane.id} value={lane.id}>
          {sequencer[sourceKeys[lane.source]].find(t => t.id === lane.id)?.name ?? lane.id}
        </option>)}
      </select>
      <div className="flex flex-wrap gap-2">
        <button className={clipButton} disabled={!lanes.length} onClick={() => run(() => {
          const base = arrangementForCopy();
          const section = copyClipRange(base, lanes, location.tick, location.end - location.tick);
          setClipClipboard(captureClips(base, sequencer, section), { section: true });
        })}>{c.copySection}</button>
        {collect&&<button className={clipButton} onClick={()=>run(()=>{
          const base=arrangementForCopy(),section=copyClipRange(base,lanes,location.tick,location.end-location.tick);
          section.lanes=section.lanes.filter(l=>l.clips.length);
          if(!section.lanes.length)throw Error(materialCopy[language].empty);
          collect(base,captureClips(base,sequencer,section),location.tick);
        })}>{materialCopy[language].add}</button>}
        <button className={clipButtonClass("remove")} disabled={!lanes.length} onClick={() => {
          onClose();
          confirmDelete(c.closeTime, beat(location.tick) + "–" + beat(location.end) + " " + c.beats, () => {
            try { stageTime("close", location.end - location.tick); }
            catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); }
          });
        }}>{c.closeTime}</button>
      </div>
    </div> : <>
      <form className="grid gap-2" onSubmit={e => {
        e.preventDefault();
        const length = Number(new FormData(e.currentTarget).get("length"));
        run(() => stageTime("insert", length * QUARTER_TICKS));
      }}>
        <strong>{title} · {beat(location.tick)} {c.beats}</strong>
        <label>{c.length} · {c.beats} <input required className="w-16 rounded bg-slate-800 p-1"
          type="number" name="length" min=".25" step=".25" defaultValue={defaultLength} /></label>
        <label><input type="checkbox" checked={!scope} disabled={!location.laneId}
          onChange={e => setScope(e.target.checked ? "" : location.laneId!)} /> {c.allTracks}</label>
        <button type="submit" disabled={!lanes.length} className={clipButtonClass("add")}>{c.insertTime}</button>
      </form>
      <ClipPaste model={model} sequencer={sequencer} language={language} tick={location.tick} onClose={onClose} />
    </>}
    {error && <p role="alert" className="mt-2 text-rose-300">{error}</p>}
    <button type="button" className={clipButton + " mt-2"} onClick={onClose}>{c.cancel}</button>
  </dialog>;
}
