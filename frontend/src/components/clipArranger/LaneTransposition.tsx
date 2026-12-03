import { useEffect, useRef } from 'react';
import type { GuiLanguage } from '../../types';
import type { Definition, OccurrenceTarget } from '../../lib/clipArranger/model';
import { addOffsets, type PitchOffset } from '../../lib/clipArranger/transposition';
import { draftKey } from '../../lib/clipArranger/editorAdapter';
import { useAppStore } from '../../store/useAppStore';
import { TransposeInspector } from './TransposeInspector';
import { transposeCopy, pitchLabel } from './transposeCopy';
import type { ArrangerMenuTarget } from "../sequencer/ArrangerContextMenu";
import { clipButton } from "./buttonStyles";

import { hasPitch, rootDisplay } from '../../lib/clipArranger/transposeDisplay';

export type TransposeMenu = { target: OccurrenceTarget; location: ArrangerMenuTarget; active: boolean };

/** Header height stays unchanged so structural drag/drop hit testing stays aligned. */
export function LaneTransposeBadge({ target, definition, levels, width, language, onOpen, onMenu, compact = false }: {
  target: OccurrenceTarget; definition: Definition; levels: PitchOffset[]; width: number; compact?: boolean;
  onMenu?: (menu: TransposeMenu) => void; language: GuiLanguage; onOpen: (target: OccurrenceTarget, trigger: HTMLButtonElement) => void;
}) {
  const scale = compact ? 0.5 : 0.75;
  const c = transposeCopy(language), key = draftKey({target});
  const dirty = useAppStore(s=>!!s.clipDrafts[key]?.transposeEdits?.length);
  const pattern = definition.kind === 'pattern';
  const inherited = pattern && levels.slice(0, -1).some(hasPitch);
  const offset = pattern ? addOffsets(levels) : levels[levels.length - 1];
  const active = hasPitch(offset);
  const display = rootDisplay(offset, definition);
  const prefix = inherited ? 'Σ' : '';
  const mixed = display.diatonicSteps && display.chromaticSemitones;
  const variants = (['short','tiny','number'] as const)
    .filter(size => !mixed || size !== 'number').map(size => prefix + pitchLabel(display, c, size));
  const values = (active || inherited) && (variants.find(v => (v.length * 7.25 + 14) * scale <= width * .6) ?? variants[2] ?? variants[1]);
  const authored = display.diatonicSteps !== offset.diatonicSteps || display.chromaticSemitones !== offset.chromaticSemitones
    ? ` · ${pitchLabel(offset,c)}` : '';
  const description = `${c.title}: ${definition.name} · ${pattern ? c.effective : c.local}: ${prefix}${pitchLabel(display, c)}${authored}${dirty ? ` · ${c.draft}` : ''}`;
  return <button type="button" data-transpose-target={JSON.stringify(target)} data-transpose-active={active} aria-label={description} title={`${description}. ${c.laneHelp}`} aria-haspopup="dialog"
    style={{height:20*scale,minWidth:values ? Math.min(width, Math.max(28, (values.length + Number(dirty))*7.25 + 12)*scale) : 28*scale,gap:4*scale,paddingInline:4*scale,fontSize:12*scale}}
    className={`pointer-events-auto relative z-30 flex max-w-[60%] shrink-0 items-center justify-center truncate rounded border font-mono font-semibold leading-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${dirty?'border-amber-400 bg-amber-950 text-amber-100':(active || inherited)?'border-indigo-300 bg-indigo-800 text-white':'border-indigo-400/70 bg-indigo-950 text-indigo-100 hover:border-indigo-200 hover:bg-indigo-800'}`}
    onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onContextMenu={e => {
      e.preventDefault(); e.stopPropagation();
      onMenu?.({target, location:{x:e.clientX, y:e.clientY, anchor:e.currentTarget}, active:active || dirty});
    }} onKeyDown={e => {
      if (e.key === "ContextMenu" || e.shiftKey && e.key === "F10") {
        e.preventDefault(); e.stopPropagation();
        const box = e.currentTarget.getBoundingClientRect();
        onMenu?.({target, location:{x:box.left, y:box.bottom, anchor:e.currentTarget}, active:active || dirty});
      }
    }}
    onClick={e=>{e.stopPropagation();onOpen(target,e.currentTarget);}}>
    {values || <span aria-hidden="true" className="leading-none" style={{fontSize:18*scale}}>↕</span>}{dirty?'*':''}
  </button>;
}

/** Native dialog provides focus trapping/Escape and escapes the timeline's clipping. */
export function LaneTransposeDialog({target, language, trigger, stopAudition, onClose}: {
  target: OccurrenceTarget; language: GuiLanguage; trigger: HTMLButtonElement;
  stopAudition: ()=>Promise<void>; onClose: ()=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null), c=transposeCopy(language);
  useEffect(()=>{
    const node=dialog.current;
    if (!node) return;
    node.showModal();
    const place = () => {
      const box = trigger.getBoundingClientRect();
      node.style.margin = '0';
      node.style.left = Math.max(8, Math.min(box.left, window.innerWidth - node.offsetWidth - 8)) + 'px';
      const top = box.bottom + 6 + node.offsetHeight <= window.innerHeight ? box.bottom + 6 : box.top - node.offsetHeight - 6;
      node.style.top = Math.max(8, Math.min(top, window.innerHeight - node.offsetHeight - 8)) + 'px';
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener('resize', place);
    return ()=>{observer.disconnect();window.removeEventListener("resize", place);node.close();if(trigger.isConnected)trigger.focus();};
  },[trigger]);
  return <dialog ref={dialog} aria-label={c.laneTitle} className="w-[min(94vw,420px)] max-h-[85vh] overflow-y-auto rounded-xl border border-indigo-500 bg-slate-950 p-4 text-slate-100 shadow-2xl backdrop:bg-black/40"
    onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)onClose();}}}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h3 className="text-sm font-semibold text-indigo-200">{c.laneTitle}</h3><button type="button" className={clipButton} onClick={onClose}>{c.close}</button></div>
    <TransposeInspector target={target} language={language} stopAudition={stopAudition} onSaved={onClose}/>
    <p className="text-xs text-slate-400">{c.closeHelp}</p>
  </dialog>;
}
