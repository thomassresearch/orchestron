import { placementCopy } from './placementCopy';
import { editLargePlacementRange, editTailPlacementRange, needsBoundedRange } from '../../lib/clipArranger/placementRange';
import { repeatSpace } from '../../lib/clipArranger/placementRepeat';
import { confirmDelete } from "../../lib/confirmDelete";
import { equalContent as equal } from "../../lib/clipArranger/comparison";
import { workingArrangement } from "../../lib/clipArranger/editSession";
import { applyOccurrenceTransposition, fitsOccurrence, replaceOccurrence, UnrepresentableStepChord } from "../../lib/clipArranger/occurrenceEdits";
import { arrangementForCopy, stageClipWindowEdit, flushArrangementEditors, inspectArrangementOccurrence, stageOccurrenceEdit } from "../../store/arrangementEdits";
import { arrangementTimings } from "../../lib/clipArranger/migration";
import type { StructureFocus } from "../../lib/clipArranger/structure";
import { arrangeCopy } from "./arrangeCopy";
import { WorkspacePanel, WorkspacePanels } from "../sequencer/WorkspacePanels";
import { usePerformanceEditorState } from "../sequencer/PerformanceEditorState";
import { affectedClipIds, definitionRelationships, effectiveScope, localLoopWindows, type EditScope } from "../../lib/clipArranger/relationships";
import { EditScopeControls, EditScopeDialog, RelationshipSummary } from "./EditScopeControls";
import { scopeCopy } from "../../lib/clipArranger/scopeCopy";
import { sumPlans, offsetAt, type OffsetPlan } from '../../lib/clipArranger/transposition';
import { copyNodes, nodeTicks } from '../../lib/clipArranger/timedStructure';
import { structureDropLayout, structureInsertionAt, STRUCTURE_TREE_TOP, type StructureDropLayout } from '../../lib/clipArranger/structureHitTest';
import { structureCopy } from "./structureCopy";
import { newStructurePattern } from "./ContentEditor";
import { useContext, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { reviewStructureDraft, useStructureDraft } from '../../lib/clipArranger/structureStore';
import type { GuiLanguage, SequencerState } from '../../types';
import { type ContainerTarget, type StructureNode, type StructureSelection, type StructureCommand, linkedMuteOverrides, hasStructureEdits, applyStructure, structureDefinitionChanges, isExpandedStructure, sameStructureOccurrence, beginStructure, prepareStructure, structureChildren, structurePreview, type StructureDraft } from '../../lib/clipArranger/structure';
import type { ClipArrangement, ClipLane, Definition, LaneTiming, OccurrenceTarget } from '../../lib/clipArranger/model';
import { ClipError, contentLength, occurrenceLoop, occurrenceLoopOwner, QUARTER_TICKS } from '../../lib/clipArranger/model';
import { useAppStore } from '../../store/useAppStore';
import { hasChangedClipDrafts, occurrenceEditIntent } from '../../lib/clipArranger/draftResolution';
import { songPatternEdits } from '../../lib/clipArranger/songDrafts';
import { definitionAt } from '../../lib/clipArranger/operations';
import { draftKey } from '../../lib/clipArranger/editorAdapter';
import { rebaseStructure, remapMusicalTarget, remapStructureCommand, targetsOtherVariationPass } from '../../lib/clipArranger/structuralDraftResolution';
import { openClipEditor } from '../../store/clipActions';
import { contentColors, contentSymbols } from "./contentAppearance";
import { PatternPreview } from './PatternPreview';
import { clipInput } from "./ClipArranger";
import { clipButton, clipButtonClass } from "./buttonStyles";
import { clipCopy } from './copy';

type ContentPicker = ContainerTarget & { replace?: {
  target: OccurrenceTarget; lane: ClipLane; parentKind?: Definition["kind"]; id: string; ticks: number; name: string;
} };

export function useStructureEditor(model:ClipArrangement, sequencer:SequencerState, timings:LaneTiming, language:GuiLanguage, unit:number, editedNames:ReadonlyMap<string,string>, onRenamePattern:(target:OccurrenceTarget)=>void) {
 const shell = useContext(WorkspacePanels);
 const draft=useStructureDraft(s=>s.draft), c=clipCopy(language), t=structureCopy(language), sc=scopeCopy(language);
 const scope=draft?.editIntent?.scope??'local';
 const relationships=useMemo(()=>new Map(model.lanes.map(l=>[l.id,definitionRelationships(l,timings[l.id])])),[model,timings]);
 const impact=useMemo(()=>draft?.cursor?structureDefinitionChanges(draft):null,[draft]);
 const [pendingScope,setPendingScope]=useState<{next:StructureDraft;focus:StructureFocus;model:ClipArrangement;previous:StructureDraft|null;incompatible:boolean}|null>(null);
 const [focus,setFocus]=usePerformanceEditorState<StructureFocus|null>("arranger","structureFocus",null);
 const [selection,setSelection]=usePerformanceEditorState<StructureSelection|null>("arranger","structureSelection",null);
 const [selectionRevision,setSelectionRevision]=usePerformanceEditorState("arranger","structureSelectionRevision",model.revision);
 const [picker,setPicker]=useState<ContentPicker|null>(null),[query,setQuery]=useState('');
 const [menu,setMenu]=useState<{x:number;y:number}|null>(null),[ghost,setGhost]=useState<{x:number;y:number;count:number}|null>(null);
 const [resizeFeedback,setResizeFeedback]=useState<string|null>(null);
 const [previewDraft,setPreviewDraft]=useState<StructureDraft|null>(null);
 const [error,setError]=useState<string|null>(null);
 const labels = placementCopy[language];
 const [repeatDialog, setRepeatDialog] = useState<{focus:StructureFocus; ids:string[]; count:number}|null>(null);
 const countDialog = useRef<HTMLDialogElement>(null);
 const repeatOpen = repeatDialog !== null;
 useEffect(() => { if (repeatOpen) countDialog.current?.showModal?.(); }, [repeatOpen]);
 const repeating = useRef<{focus:StructureFocus; ids:string[]; preview:Extract<StructureCommand,{kind:'repeat'}>; start:number; scroll:number; period:number; max:number; count:number; base:StructureDraft; viewport:HTMLElement}|null>(null);
 const generation=useAppStore(s=>s.performanceWorkspaceGeneration);
 const suppressClick=useRef(false);
 const drag=useRef<{focus:StructureFocus;selection:StructureSelection;x:number;y:number;active:boolean;sourceExpanded:boolean;layout:StructureDropLayout;viewport:HTMLElement;lane:HTMLElement}|null>(null);
 const scrollFrame=useRef<number|null>(null);
 const [drop,setDrop]=useState<{focus:StructureFocus;target:ContainerTarget;screenX?:number;screenY?:number}|null>(null);
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{setPicker(null);setPendingScope(null);},[generation]);
 useEffect(()=>{if(picker)dialog.current?.showModal?.();else dialog.current?.close?.();},[picker]);
 useEffect(()=>{
  if(model.revision!==selectionRevision){setSelection(null);setSelectionRevision(model.revision);cancelDrag();}
 },[model.revision,selectionRevision]);
 const guard=(action:(model?:ClipArrangement,draft?:StructureDraft,paths?:{before:string[];after:string[]}[])=>void)=>{
   try {
     const current=useStructureDraft.getState().draft;
     if(hasStructureEdits(current)){const result=flushArrangementEditors();action(result.model,current,result.review.result?.previewPaths);}
     else {useStructureDraft.setState({draft:null});action();}
   } catch(e){setError(e instanceof Error ? e.message : String(e));}
 };
 const guardEdit=(requested:OccurrenceTarget,action:(target:OccurrenceTarget)=>void)=>{
  if(draft?.editorTarget&&draftKey({target:requested})===draftKey({target:draft.editorTarget})){action(requested);return;}
  guard((saved,structural,paths)=>{
  try {
   if (saved && structural && targetsOtherVariationPass(structural, requested)) {
    action(remapMusicalTarget(model, saved, requested, timings)); return;
   }
   if(saved&&structural&&requested.laneId===structural.laneId&&requested.clipId===structural.clipId&&requested.pass===structural.pass){
    if (structural.editIntent?.scope === 'local' && structural.editorTarget?.loopIteration !== undefined) {
     if (requested.loopIteration !== undefined) requested = {...requested, loopIteration: 0};
    }
    if(isExpandedStructure(structural)){
     const mapped=paths?.find(p=>equal(p.before,requested.path));
     if(!mapped)throw Error(t.containerRemoved);
     action({...requested,pass:0,path:mapped.after});return;
    }
    const preview=structurePreview(model,structural,timings),clip=saved.lanes.find(l=>l.id===requested.laneId)?.clips.find(c=>c.id===requested.clipId);
    if(!clip)throw Error(t.containerRemoved);
    const pass=clip.mode==='once'?0:requested.pass;
    const mapped=remapStructureCommand({kind:'rename',path:requested.path,name:''},beginStructure(preview,requested.laneId,requested.clipId,requested.pass).roots,beginStructure(saved,requested.laneId,requested.clipId,pass).roots);
    if(mapped.kind==='rename')action({...requested,pass,path:mapped.path});
   }else action(requested);
  }catch(e){setError(String(e));}
 });
 };
 const target=(f:StructureFocus)=>{
  const draft=useStructureDraft.getState().draft;
  if(draft && !sameStructureOccurrence(draft, f)) throw Error('Apply or discard the current structure first.');
  return draft??beginStructure(workingArrangement(useAppStore.getState().sequencer)!,f.laneId,f.clipId,f.pass,f.loopIteration);
 };
 const hasPendingLaneEdit=(laneId:string)=>{
  const state=useAppStore.getState(),current=workingArrangement(state.sequencer);
  return Object.values(state.clipDrafts).some(draft=>
   draft.target.laneId===laneId&&hasChangedClipDrafts(current,{draft}));
 };
 const resolveMusical=(resume:(before:ClipArrangement,after:ClipArrangement)=>void)=>{
   try {const before=workingArrangement(useAppStore.getState().sequencer)!;const {model:after}=flushArrangementEditors();resume(before,after);}
   catch(e){setError(String(e));}
 };
 // Two local variations can coexist. A linked edit owns every use of the same definition.
 const guardPattern = (requested: OccurrenceTarget, chosen: EditScope | undefined, proceed: (target: OccurrenceTarget) => void) => {
   const state = useAppStore.getState(), current = workingArrangement(state.sequencer)!;
   const lane = current.lanes.find(l => l.id === requested.laneId)!;
   const definition = definitionAt(lane, requested);
   if (definition.kind !== "pattern") { proceed(requested); return; }
   const key = draftKey({ target: requested });
   const clip = lane.clips.find(c => c.id === requested.clipId)!;
   const relationship = definitionRelationships(lane, arrangementTimings(state.sequencer)[lane.id]).get(definition.id);
   const intent = occurrenceEditIntent(current, state.clipDrafts[key], state.clipEditingKey === key, relationship,
     clip.mode === "loop" ? (clip.repeatIndexBase ?? 0) + requested.pass : undefined);
   const scope = chosen ?? effectiveScope(intent, relationship);
   const conflict = scope && songPatternEdits({...state.sequencer,clipArrangement:current}, state.clipDrafts).find(edit =>
     edit.key !== key && edit.draft.target.laneId === lane.id && edit.pattern.id === definition.id &&
     (scope === "all" || edit.scope === "all"));
   if (!conflict) { proceed(requested); return; }
   resolveMusical((before, after) => {
     const target = before === after ? requested : remapMusicalTarget(before, after, requested, arrangementTimings(state.sequencer));
     guardPattern(target, chosen, proceed);
   });
 };
 const openEditor = (requested: OccurrenceTarget, scope: EditScope | undefined, proceed: (target: OccurrenceTarget) => void) => {
   guardEdit(requested, target => guardPattern(target, scope, proceed));
 };
 const run=(command:StructureCommand,f=focus)=>{
  if (command.kind !== "remove") return applyCommand(command,f);
  if (!f || !command.ids.length) return;
  let description = arrangeCopy(language).selectedItems(command.ids.length);
  if (command.ids.length === 1) {
    try {
      const id = command.ids[0];
      const item = structureChildren(target(f).roots, command.parent).find(node => node.id === id);
      if (!item) throw Error(t.selectionChanged);
      if (item.definition) {
        const key = draftKey({ target: { ...f, path: [...command.parent, id] } });
        description = `${c[item.definition.kind]} “${editedNames.get(key) ?? item.definition.name}”`;
      } else {
        description = `${c.rest} · ${(item.restTicks ?? 0) / QUARTER_TICKS} ${c.beats}`;
      }
    } catch (cause) {
      setError(String(cause));
      return;
    }
  }
  confirmDelete(t.remove, undefined, () => applyCommand(command,f), description);
 };
 const applyCommand=(command:StructureCommand,f=focus)=>{
  if(!f)return;setMenu(null);
  try {
   const base=target(f),state=useAppStore.getState();
   if(hasPendingLaneEdit(f.laneId)){
    resolveMusical((before,after)=>{
     if(before===after){applyCommand(command,f);return;}
     if(command.kind==='duplicate'&&before.lanes.find(l=>l.id===f.laneId)?.clips.find(c=>c.id===f.clipId)?.mode==='loop'&&after.lanes.find(l=>l.id===f.laneId)?.clips.find(c=>c.id===f.clipId)?.mode!=='loop'){setSelection(null);setError(t.selectionChanged);return;}
     const next=useStructureDraft.getState().draft??rebaseStructure(base,after,timings);
     useStructureDraft.setState({draft:next});
     const mapped=remapStructureCommand({kind:'rest',target:{path:f.parent,index:0},ticks:1},base.roots,next.roots);
     if(mapped.kind==='rest')applyCommand(remapStructureCommand(command,base.roots,next.roots),{...f,laneId:next.laneId,clipId:next.clipId,pass:next.pass,parent:mapped.target.path});
    });return;
   }
   if (command.kind === 'groupRepetitions' || command.kind === 'varyRepetitions') {
    const clip = base.basis.clips.find(c => c.id === f.clipId)!;
    if (selection?.range?.tail) {
     stageClipWindowEdit(current => ({model:editTailPlacementRange(current,f.laneId,f.clipId,command,timings)}));
     setSelection(null);setError(null);return;
    }
    if (needsBoundedRange(clip,contentLength(base.basis,clip.children,timings[f.laneId]))) {
     stageClipWindowEdit(current => ({model:editLargePlacementRange(current,f.laneId,f.clipId,command,timings)}));
     setSelection(null);setError(null);return;
    }
   }
   let next=applyStructure(base,command,timings,workingArrangement(state.sequencer)!);
   if(next===base)return;
   const last = next.commands[next.cursor-1];
   if (last?.kind === 'repeat' && last.compactCount) {
    stageClipWindowEdit(current => ({model:prepareStructure(current,next,'local',timings).model}));
    setSelection(null);setError(null);return;
   }
   const changes=structureDefinitionChanges(next);
   const shared=changes.definitions.some(d=>relationships.get(f.laneId)?.get(d.id)?.shared);
   const intent=base.editIntent;
   const undoingLinkedMute = command.kind === 'mute' && command.parent.length && !changes.issue;
   const incompatible=!!intent?.explicit&&intent.scope==='all'&&changes.localOnly&&!undoingLinkedMute;
   if(incompatible || !intent?.explicit && shared) {
    setPendingScope({next,focus:f,model:workingArrangement(state.sequencer)!,previous:useStructureDraft.getState().draft,incompatible});setError(null);return;
   }
   next={...next,editIntent:intent?.explicit?intent:{scope:changes.localOnly?'local':'all',explicit:false}};
   if(command.kind==='groupRepetitions'||command.kind==='varyRepetitions'||command.kind==='repeat'||command.kind==='vary')prepareStructure(workingArrangement(state.sequencer)!,next,'local',timings);
   if(command.kind==='duplicate')try{prepareStructure(workingArrangement(state.sequencer)!,next,'local',timings);}catch(e){if(!(e instanceof ClipError&&e.code==='collision'))throw e;}
   useStructureDraft.setState({draft:next});setFocus({...f,pass:next.pass});setError(null);setSelection(null);
  }catch(e){setError(String(e));}
 };
 const spansPasses = !!selection?.range;
 const isSelected=(f:StructureFocus,id:string)=>{
  if(!focus||!selection||focus.laneId!==f.laneId||focus.clipId!==f.clipId||!equal(selection.parent,f.parent))return false;
  if(selection.range?.tail)return id===selection.anchor&&f.loopIteration!==undefined&&f.loopIteration>=selection.range.first&&f.loopIteration<=selection.range.last;
  if(selection.range){const clip=model.lanes.find(l=>l.id===f.laneId)?.clips.find(c=>c.id===f.clipId);if(!clip)return false;const ordinal=f.pass*clip.children.length+clip.children.findIndex(n=>n.id===id);return ordinal>=selection.range.first&&ordinal<=selection.range.last;}
  return focus.pass===f.pass&&focus.repeatOffset===f.repeatOffset&&selection.ids.includes(id);
 };
 const select=(f:StructureFocus,id:string,shift:boolean,onSelected?:()=>void)=>{
  if(suppressClick.current){suppressClick.current=false;return false;}
  if(shift&&focus&&selection&&(focus.laneId!==f.laneId||focus.clipId!==f.clipId||!equal(focus.parent,f.parent)||f.parent.length&&focus.pass!==f.pass))return false;
  const action=()=>{try{
   const current=workingArrangement(useAppStore.getState().sequencer)!;
   const clip=current.lanes.find(l=>l.id===f.laneId)?.clips.find(c=>c.id===f.clipId);
   if(!clip||clip.mode==='once'&&f.pass!==0)throw Error(t.selectionChanged);
   if(shift&&focus&&selection&&(focus.repeatOffset!==f.repeatOffset||selection.range?.tail)){
    const lane=current.lanes.find(l=>l.id===f.laneId)!;
    const owner=occurrenceLoopOwner(lane,clip);
    if(!owner||!equal(owner.path,[...f.parent,id])||selection.anchor!==id||focus.loopIteration===undefined||f.loopIteration===undefined)return;
    const anchorPass=selection.range?.tail ? selection.anchorPass! : focus.loopIteration;
    setFocus(f);setSelection({parent:f.parent,ids:[id],anchor:id,anchorPass,range:{first:Math.min(anchorPass,f.loopIteration),last:Math.max(anchorPass,f.loopIteration),tail:true}});
    onSelected?.();setError(null);return;
   }
   const rangeAllowed=!f.parent.length&&clip.mode==='loop'&&!(draft&&isExpandedStructure(draft));
   if(shift&&focus&&selection&&rangeAllowed){
    const anchorPass=selection.anchorPass??focus.pass;
    const a=clip.children.findIndex(n=>n.id===selection.anchor),b=clip.children.findIndex(n=>n.id===id);
    const duration=contentLength(current.lanes.find(l=>l.id===f.laneId)!,clip.children,timings[f.laneId]);
    const firstPass=Math.floor(clip.offset/duration),lastPass=Math.min((clip.placementCount??Infinity)-1,Math.floor((clip.offset+clip.length-1)/duration));
    if(a<0||b<0||anchorPass<firstPass||anchorPass>lastPass||f.pass<firstPass||f.pass>lastPass)throw Error(t.selectionChanged);
    if(anchorPass!==f.pass){const x=anchorPass*clip.children.length+a,y=f.pass*clip.children.length+b;setFocus(f);setSelection({parent:[],ids:[],anchor:selection.anchor,anchorPass,tip:{pass:f.pass,id},range:{first:Math.min(x,y),last:Math.max(x,y)}});onSelected?.();setError(null);return;}
   }
   const d=target(f),items=structureChildren(d.roots,f.parent);
   if(!items.some(n=>n.id===id))throw Error(t.selectionChanged);
   let ids=[id],anchor=id,anchorPass=f.pass;
   if(shift&&focus&&selection){const a=items.findIndex(n=>n.id===selection.anchor),b=items.findIndex(n=>n.id===id);if(a>=0&&b>=0){ids=items.slice(Math.min(a,b),Math.max(a,b)+1).map(n=>n.id);anchor=selection.anchor;anchorPass=selection.anchorPass??focus.pass;}}
   setSelectionRevision(current.revision);setFocus(f);setSelection({parent:f.parent,ids,anchor,anchorPass,tip:{pass:f.pass,id}});onSelected?.();setError(null);
  }catch(e){setError(String(e));}};
  const current=useStructureDraft.getState().draft;
  if(current&&!sameStructureOccurrence(current, f))guard(action);else action();
 };
 const extendSelection=(f:StructureFocus,id:string,direction:number)=>{
  const current=draft?structurePreview(model,draft,timings):model;
  const lane=current.lanes.find(l=>l.id===f.laneId)!,clip=lane.clips.find(c=>c.id===f.clipId)!;
  const tail=f.loopIteration!==undefined&&occurrenceLoop(lane,clip,timings[lane.id]);
  if(tail&&equal(tail.path,[...f.parent,id])){
   const iteration=f.loopIteration!+direction,period=contentLength(lane,[tail.item],timings[lane.id]);
   const start=tail.start+iteration*period;
   if(iteration>=0&&iteration<(clip.placementCount??Infinity)&&start+period>clip.offset&&start<clip.offset+clip.length){
    const nextFocus={...f,loopIteration:iteration,repeatOffset:iteration?iteration*period:undefined};
    select(nextFocus,id,true);return {focus:nextFocus,id};
   }
  }
  const nodes=structureChildren((draft&&isExpandedStructure(draft)?draft:beginStructure(current,f.laneId,f.clipId,f.pass)).roots,f.parent);
  let index=nodes.findIndex(n=>n.id===id)+direction,pass=f.pass;
  if(!f.parent.length&&clip.mode==='loop'){
   if(index<0){index=nodes.length-1;pass--;}else if(index>=nodes.length){index=0;pass++;}
   const duration=contentLength(lane,clip.children,timings[lane.id]);
   if(pass<Math.floor(clip.offset/duration)||pass>Math.floor((clip.offset+clip.length-1)/duration))return;
  }
  const next=nodes[index];if(!next)return;
  const nextFocus={...f,pass};select(nextFocus,next.id,true);return {focus:nextFocus,id:next.id};
 };
 const add=(f:StructureFocus,index:number,ticks?:number)=>{const action=()=>{setFocus(f);setPicker({path:f.parent,index,ticks});setQuery('');};if(draft&&!sameStructureOccurrence(draft, f))guard(action);else action();};
 const cancelDrag=()=>{repeating.current=null;resizing.current=null;setResizeFeedback(null);setPreviewDraft(null);drag.current=null;suppressClick.current=false;setDrop(null);setGhost(null);setMenu(null);if(scrollFrame.current!==null)cancelAnimationFrame(scrollFrame.current);scrollFrame.current=null;};
 useEffect(()=>()=>{if(scrollFrame.current!==null)cancelAnimationFrame(scrollFrame.current);},[]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Escape')cancelDrag();};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[]);
 const pointerDown=(e:PointerEvent,f:StructureFocus,id:string)=>{if(e.button!==0)return;e.stopPropagation();
  if(e.shiftKey){select(f,id,true);return;}
  if(spansPasses)return;
  if(!focus||!equal(focus,f)||!selection?.ids.includes(id)){if(select(f,id,false)===false)return;}
  const viewport=e.currentTarget.closest<HTMLElement>('[data-arranger-viewport]');
  const lane=Array.from(viewport?.querySelectorAll<HTMLElement>('[data-clip-lane]')??[]).find(node=>node.dataset.clipLane===f.laneId);
  if(!viewport||!lane)return;
  try {
   const layout=structureDropLayout(model,target(f),timings);
   drag.current={focus:f,selection:focus&&equal(focus,f)&&selection?.ids.includes(id)?selection:{parent:f.parent,ids:[id],anchor:id},x:e.clientX,y:e.clientY,active:false,sourceExpanded:lane.dataset.expanded==="true",layout,viewport,lane};
   // Keep clicks on the original name or preview until a drag transfers capture to the viewport.
   (e.target as Element).setPointerCapture(e.pointerId);
  } catch(e){setError(String(e));}
 };
 const dragDestinationLane = (event: PointerEvent) => {
   const gesture = drag.current;
   if (!gesture?.active) return;
   const hovered = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-clip-lane]')?.dataset.clipLane;
   // Keep a compact source lane stable under a horizontal drag. Other lanes expand for dropping.
   if (gesture.sourceExpanded || hovered !== gesture.focus.laneId) return hovered;
 };
 const hitTarget=(x:number,y:number)=>{
  const d=drag.current;if(!d)return null;
  const laneElement=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-clip-lane]')??(y>=d.lane.getBoundingClientRect().top&&y<d.lane.getBoundingClientRect().bottom?d.lane:null);
  const laneId=laneElement?.dataset.clipLane;
  const timeline=laneElement?.querySelector<HTMLElement>('[data-clip-timeline]');
  const lane=model.lanes.find(l=>l.id===laneId);if(!lane||!timeline)return null;
  const marker=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-structure-target]');
  if(marker){const data=JSON.parse(marker.dataset.structureTarget!) as {focus:StructureFocus;target:ContainerTarget};const base=data.focus.clipId===d.focus.clipId?target(d.focus):beginStructure(model,data.focus.laneId,data.focus.clipId,data.focus.pass);const items=structureChildren(base.roots,data.target.path);return {...data,target:{...data.target,ticks:items.slice(0,data.target.index).reduce((sum,n)=>sum+nodeTicks(n,timings[lane.id]),0)}};}
  const tick=(x-timeline.getBoundingClientRect().left)/unit;
  const clip=lane.clips.find(c=>tick>=c.start&&tick<c.start+c.length);if(!clip)return null;
  const duration=contentLength(lane,clip.children,timings[lane.id]);
  const pass=clip.mode==='loop'?Math.floor((clip.offset+tick-clip.start)/duration):0;
  const f={laneId:lane.id,clipId:clip.id,pass,parent:[] as string[]};
  const current=lane.id===d.focus.laneId&&clip.id===d.focus.clipId&&pass===d.focus.pass?target(d.focus):beginStructure(model,lane.id,clip.id,pass);
  const layout=structureDropLayout(model,current,timings);
  const row = laneElement!.dataset.expanded === 'true' ? y - timeline.getBoundingClientRect().top - STRUCTURE_TREE_TOP : 0;
  const insertion = structureInsertionAt(layout, tick, row, Number(laneElement!.dataset.lyricHeight ?? 0));
  if(!insertion)return null;
  let origin=layout.origin,items=current.roots;
  for(const id of insertion.path){const index=items.findIndex(n=>n.id===id);origin+=items.slice(0,index).reduce((sum,n)=>sum+nodeTicks(n,timings[lane.id]),0);items=items[index].children!;}
  insertion.ticks=Math.max(0,Math.round((tick-origin)/20160*4)*20160/4);
  f.parent=insertion.path;
  return {focus:f,target:insertion,screenX:timeline.getBoundingClientRect().left+(origin+insertion.ticks)*unit,screenY:timeline.getBoundingClientRect().top+STRUCTURE_TREE_TOP};
 };
 const dropCommand=(d:NonNullable<typeof drag.current>,candidate:{focus:StructureFocus;target:ContainerTarget}):StructureCommand=>{
   const currentModel=workingArrangement(useAppStore.getState().sequencer)!;
   const same=d.focus.laneId===candidate.focus.laneId&&d.focus.clipId===candidate.focus.clipId&&d.focus.pass===candidate.focus.pass;
   if(!same&&d.focus.clipId===candidate.focus.clipId)throw Error(t.selectionChanged);
   const base=target(d.focus),nodes=structureChildren(base.roots,d.selection.parent).filter(n=>d.selection.ids.includes(n.id));
   const inherited:OffsetPlan[]=[];let repeat=(base.basis.clips.find(c=>c.id===d.focus.clipId)?.repeatIndexBase??0)+d.focus.pass;
   let ancestors=base.roots;
   for(const id of d.selection.parent){const n=ancestors.find(n=>n.id===id)!;repeat=n.repeatIndex??repeat;const profile=base.basis.transposeProfiles?.find(p=>p.id===n.definition?.transposeProfileId);for(const plan of [profile?.plan,n.transpose,n.placement])if(plan)inherited.push({base:offsetAt(plan,repeat),repetitions:[]});ancestors=n.children!;}
   const snapshot=nodes.map(n=>({...n,...(model.version>=3?{repeatIndex:n.repeatIndex??repeat}:{}),...(inherited.length?{placement:sumPlans([...inherited,...(n.placement?[n.placement]:[])])}:{})}));
   return {kind:'timed',parent:same?d.selection.parent:[],ids:same?d.selection.ids:[],target:candidate.target,...(!same?{nodes:copyNodes(snapshot,base.basis,currentModel.lanes.find(l=>l.id===candidate.focus.laneId)!,useAppStore.getState().sequencer,timings)}:{})};
 };
 const resizing=useRef<{focus:StructureFocus;id:string;edge:'left'|'right';x:number;scroll:number;viewport:HTMLElement;base:StructureDraft;visibleTicks?:number}|null>(null);
 const resizeCommand=(base:StructureDraft,f:StructureFocus,id:string,edge:'left'|'right',delta:number,visibleTicks?:number):StructureCommand=>{
  const items=structureChildren(base.roots,f.parent),index=items.findIndex(n=>n.id===id),node=items[index];
  if(!node)throw Error(t.selectionChanged);
  if(node.restTicks!==undefined)return {kind:'resizeRest',parent:f.parent,ids:[id],ticks:Math.round(((visibleTicks??node.restTicks)+delta)/5040)*5040};
  const at=items.slice(0,index).reduce((sum,n)=>sum+nodeTicks(n,timings[f.laneId]),0);
  return {kind:'timed',parent:f.parent,ids:[id],target:{path:f.parent,index,ticks:at},resize:{edge,delta}};
 };
 const resize=(f:StructureFocus,id:string,edge:'left'|'right',delta:number,visibleTicks?:number)=>{
  try {run(resizeCommand(target(f),f,id,edge,delta,visibleTicks),f);}catch(e){setError(String(e));}
 };
 const nudge=(f:StructureFocus,id:string,delta:number)=>{try{const items=structureChildren(target(f).roots,f.parent),index=items.findIndex(n=>n.id===id);run({kind:'timed',parent:f.parent,ids:[id],target:{path:f.parent,index,ticks:items.slice(0,index).reduce((sum,n)=>sum+nodeTicks(n,timings[f.laneId]),0)+delta}},f);}catch(e){setError(String(e));}};
 const repeatHandle = (f:StructureFocus, id:string) => {
  const ids = selection && focus && equal(f,focus) && selection.ids.includes(id) ? selection.ids : [id];
  return <button type="button" aria-label={labels.handle} title={labels.handle} className="shrink-0 cursor-ew-resize touch-none rounded px-1 text-xs text-cyan-200 focus-visible:outline" onClick={event=>{
    event.stopPropagation();
    if(event.detail===0) setRepeatDialog({focus:f,ids,count:2});
  }} onPointerDown={event=>{
    if(event.button!==0)return;
    event.stopPropagation();
    const viewport=event.currentTarget.closest<HTMLElement>('[data-arranger-viewport]');
    if(!viewport)return;
    try {
      // Measure the same pending music that applyCommand resolves on release.
      // Keep the original IDs for release so a cancelled drag never flushes an editor.
      const original=target(f);
      const base=hasPendingLaneEdit(f.laneId)?rebaseStructure(original,arrangementForCopy(),timings):original;
      const command = {kind:'repeat' as const, parent:f.parent, ids, count:1};
      const preview = base===original ? command : remapStructureCommand(command,original.roots,base.roots);
      if(preview.kind!=='repeat')throw Error(t.selectionChanged);
      const clip=base.basis.clips.find(c=>c.id===base.clipId)!;
      const space=repeatSpace(base.roots,preview.parent,preview.ids,clip,base.basis,timings[f.laneId],base.pass,base.editorTarget?.loopIteration);
      viewport.setPointerCapture(event.pointerId);
      repeating.current={focus:f,ids,preview,start:event.clientX,scroll:viewport.scrollLeft,period:space.duration*unit,max:space.maximum,count:1,base,viewport};
      setResizeFeedback(labels.count+' · 1');
    }catch(cause){setError(String(cause));}
  }}>↦</button>;
 };
 const resizeDown=(e:PointerEvent,f:StructureFocus,id:string,edge:'left'|'right',visibleTicks?:number)=>{
  if(e.button!==0)return;e.stopPropagation();
  const viewport=e.currentTarget.closest<HTMLElement>('[data-arranger-viewport]');if(!viewport)return;
  try {
   const base=target(f);viewport.setPointerCapture(e.pointerId);
   resizing.current={focus:f,id,edge,x:e.clientX,scroll:viewport.scrollLeft,viewport,base,visibleTicks};
   setError(null);
  }catch(error){setError(String(error));}
 };
 const resizeAt=(x:number)=>{
  const r=resizing.current!;
  return resizeCommand(r.base,r.focus,r.id,r.edge,Math.round((x-r.x+r.viewport.scrollLeft-r.scroll)/unit),r.visibleTicks);
 };
 const previewResize=(x:number)=>{
  const r=resizing.current;if(!r)return;
  try {
   const command=resizeAt(x),next=x===r.x&&r.viewport.scrollLeft===r.scroll?r.base:applyStructure(r.base,command,timings,model);
   prepareStructure(model,next,'local',timings);
   const node=structureChildren(next.roots,r.focus.parent).find(n=>n.id===r.id);
   setPreviewDraft(next);setResizeFeedback(`${c.length}: ${Math.round((node?nodeTicks(node,timings[r.focus.laneId]):0)/20160*100)/100} ${c.beats}`);setError(null);
  }catch(error){setResizeFeedback(null);setError(String(error));}
 };
 const pointerMove=(e:PointerEvent)=>{
  const r=repeating.current;
  if(r){
   const update = () => {
    const count=Math.min(r.max,Math.max(1,1+Math.round((e.clientX-r.start+r.viewport.scrollLeft-r.scroll)/r.period)));
    if(count!==r.count)try{
      const next=applyStructure(r.base,{...r.preview,count},timings,model);
      setPreviewDraft(next);r.count=count;setResizeFeedback(labels.count+' · '+count);setError(null);
    }catch(cause){setError(String(cause));}
   };
   update();
   if(scrollFrame.current!==null)cancelAnimationFrame(scrollFrame.current);
   const scroll = () => {
     if(repeating.current!==r)return;
     const bounds=r.viewport.getBoundingClientRect();
     const direction=e.clientX<bounds.left+45?-1:e.clientX>bounds.right-45?1:0;
     if(!direction || direction>0&&r.count>=r.max || direction<0&&r.viewport.scrollLeft===0)return;
     r.viewport.scrollLeft+=direction*12;
     update();
     scrollFrame.current=requestAnimationFrame(scroll);
   };
   scrollFrame.current=requestAnimationFrame(scroll);
    return;
  }
  if(resizing.current){
  previewResize(e.clientX);
  if(scrollFrame.current!==null)cancelAnimationFrame(scrollFrame.current);
  const scroll=()=>{const r=resizing.current;if(!r)return;const bounds=r.viewport.getBoundingClientRect();const direction=e.clientX<bounds.left+45?-1:e.clientX>bounds.right-45?1:0;if(!direction)return;r.viewport.scrollLeft+=direction*12;previewResize(e.clientX);scrollFrame.current=requestAnimationFrame(scroll);};
  scrollFrame.current=requestAnimationFrame(scroll);return;
 }const d=drag.current;if(!d)return;if(Math.hypot(e.clientX-d.x,e.clientY-d.y)<5&&!d.active)return;if(!d.active)d.viewport.setPointerCapture(e.pointerId);d.active=true;setGhost({x:e.clientX+12,y:e.clientY+12,count:d.selection.ids.length});
  const update=()=>{const candidate=hitTarget(e.clientX,e.clientY);try{if(candidate){const command=dropCommand(d,candidate);const base=candidate.focus.clipId===d.focus.clipId?target(d.focus):beginStructure(model,candidate.focus.laneId,candidate.focus.clipId,candidate.focus.pass);applyStructure(base,command,timings,model);}setDrop(candidate);}catch{setDrop(null);}};update();
  if(scrollFrame.current!==null)cancelAnimationFrame(scrollFrame.current);
  const viewport=d.viewport;
  const scroll=()=>{if(!drag.current||!viewport)return;const r=viewport.getBoundingClientRect();const direction=e.clientX<r.left+45?-1:e.clientX>r.right-45?1:0;if(!direction)return;viewport.scrollLeft+=direction*12;update();scrollFrame.current=requestAnimationFrame(scroll);};
  if(viewport)scrollFrame.current=requestAnimationFrame(scroll);
 };
 const pointerUp=(e:PointerEvent)=>{const r=repeating.current;if(r){pointerMove(e);cancelDrag();if(r.count>1)run({kind:'repeat',parent:r.focus.parent,ids:r.ids,count:r.count},r.focus);return;}
  if(resizing.current){
   const r=resizing.current;e.stopPropagation();
   try {if(e.clientX!==r.x||r.viewport.scrollLeft!==r.scroll){const command=resizeAt(e.clientX);prepareStructure(model,applyStructure(r.base,command,timings,model),'local',timings);run(command,r.focus);}}catch(error){setError(String(error));}
   cancelDrag();suppressClick.current=true;return;
  }
  const d=drag.current;if(!d)return;e.stopPropagation();const candidate=d.active?hitTarget(e.clientX,e.clientY):null;
  if(candidate)try{const command=dropCommand(d,candidate);const apply=()=>run(command,candidate.focus);if(draft&&(draft.laneId!==candidate.focus.laneId||draft.clipId!==candidate.focus.clipId))guard((saved,_structural,paths)=>{
    if(!saved||!paths){setError(t.selectionChanged);return;}
    try{const mapped=d.selection.ids.map(id=>paths.find(p=>equal(p.before,[...d.selection.parent,id]))?.after);if(mapped.some(p=>!p))throw Error(t.selectionChanged);const parent=mapped[0]!.slice(0,-1),ids=mapped.map(p=>p![p!.length-1]);const sourceClip=saved.lanes.find(l=>l.id===d.focus.laneId)!.clips.find(c=>c.id===d.focus.clipId)!;const source={...d,focus:{...d.focus,pass:sourceClip.mode==='once'?0:d.focus.pass,parent},selection:{...d.selection,parent,ids}};run(dropCommand(source,candidate),candidate.focus);}catch(error){setError(String(error));}
   });else apply();}catch(e){setError(String(e));}
  cancelDrag();if(d.active){suppressClick.current=true;}
 };

 const remove = (f = focus, id?: string) => {
   if (!f) return;
   if (id && !isSelected(f, id)) {
     run({kind: 'remove', parent: f.parent, ids: [id]}, f);
   } else if (selection && !spansPasses) {
     run({kind: 'remove', parent: f.parent, ids: selection.ids}, f);
   }
 };

 const boundary=(f:StructureFocus,index:number)=>{const data={focus:f,target:{path:f.parent,index}};return <button type="button" key={`insert-${index}`} data-structure-target={JSON.stringify(data)} aria-label={`${t.add} ${index+1}`} title={`${t.add} ${index+1}`} onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();add(f,index);}} className={`relative z-20 flex h-[15px] w-[21px] shrink-0 items-center justify-center rounded border text-[13.5px] font-semibold leading-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200 ${equal(drop,data)?'border-cyan-200 bg-cyan-300 text-slate-950':'border-emerald-400/55 bg-emerald-950 text-emerald-300 hover:bg-emerald-900'}`}>+{equal(drop,data)&&<span className="pointer-events-none absolute left-0 top-0 h-24 border-l-2 border-cyan-200"/>}</button>;};
 const source=focus?model.lanes.find(l=>l.id===focus.laneId):undefined;
 const focusedLane=focus?.laneId,focusedClip=focus?.clipId,focusedPass=focus?.pass??0;
 const roots=useMemo(()=>draft?.roots??(focusedLane&&focusedClip&&model.lanes.find(l=>l.id===focusedLane)?.clips.some(c=>c.id===focusedClip)?beginStructure(model,focusedLane,focusedClip,focusedPass).roots:[]),[draft?.roots,model,focusedLane,focusedClip,focusedPass]);
 let items:StructureNode[]=[];try{items=structureChildren(roots,focus?.parent??[]);}catch{/* A save or external undo invalidated the selection. */}
 const previousRoots=useRef(draft?.roots);
 useEffect(()=>{
  if(previousRoots.current===draft?.roots)return;
  const opening = !previousRoots.current;
  previousRoots.current=draft?.roots;
  if(!draft || (shell && opening && !draft.cursor))return;
  const last=draft?.cursor?draft.commands[draft.cursor-1]:undefined;
  // Keep the same content menu available for repeated A/B comparisons.
  if (last?.kind === 'mute') {
    setSelection({parent:last.parent, ids:last.ids, anchor:last.ids[0]});
    setFocus(current => current && {...current, parent:last.parent, pass:draft.pass});
    return;
  }
  if(last?.kind==='rename'&&selection?.ids.length===1&&equal([...selection.parent,selection.ids[0]],last.path))return;
  const previousDefinitions=new Set<string>();
  const collect=(nodes:StructureNode[])=>{for(const node of nodes){if(node.definition)previousDefinitions.add(node.definition.id);if(node.children)collect(node.children);}};
  collect(draft.history[Math.max(0,draft.cursor-1)]);
  const chosen=last&&(last.kind==='group'||last.kind==='groupRepetitions')
   ?structureChildren(draft.roots,last.kind==='group'?last.parent:[]).find(n=>n.definition?.kind===last.level&&!previousDefinitions.has(n.definition.id))
   :undefined;
  setSelection(chosen?{parent:last?.kind==='group'?last.parent:[],ids:[chosen.id],anchor:chosen.id}:null);
  setFocus(current=>{
   if(!current||!draft||current.laneId!==draft.laneId||current.clipId!==draft.clipId)return current;
   const parent=[...current.parent];
   while(parent.length){try{structureChildren(draft.roots,parent);break;}catch{parent.pop();}}
   return equal(parent,current.parent)&&current.pass===draft.pass?current:{...current,pass:draft.pass,parent};
  });
 },[draft?.roots]);
 const selectionSize=selection?.range ? selection.range.last-selection.range.first+1 : selection?.ids.length??0;
 // A range larger than a complete source cycle includes every source child. Avoid
 // allocating virtual selection nodes just to determine hierarchy compatibility.
 const selectedNodes=selection?.range?.tail ? items.filter(n=>n.id===selection.anchor) : selection?.range
  ?Array.from({length:Math.min(selectionSize,roots.length)},(_,i)=>roots[(selection.range!.first+i)%roots.length])
  :items.filter(n=>selection?.ids.includes(n.id));
 const canGroup=(level:'group'|'supergroup')=>{
  const requiredKind=level==='group'?'pattern':'group';
  if(selection?.range?.tail)return selectionSize>=2&&selectedNodes[0]?.definition?.kind===requiredKind;
  const compatible=selectedNodes.every(n=>!n.definition||n.definition.kind===requiredKind);
  const definitions=selection?.range
   ?Array.from({length:Math.min(selectionSize,roots.length*2)},(_,i)=>roots[(selection.range!.first+i)%roots.length]).filter(n=>n.definition).length
   :selectedNodes.filter(n=>n.definition).length;
  const parentAllows=!focus?.parent.length||level==='group'&&focus.parent.length===1&&roots.find(n=>n.id===focus.parent[0])?.definition?.kind==='supergroup';
  return selectionSize>=2&&compatible&&definitions>=(level==='group'?1:2)&&parentAllows;
 };
 const canUngroup=!!selection&&!spansPasses&&selectedNodes.length>0&&selectedNodes.every(n=>!!n.children);
 const linkedMutes = useMemo(() => draft?.editIntent?.scope === 'all' ? linkedMuteOverrides(draft) : undefined, [draft]);
 const unmute = selectedNodes.every(node => !node.definition || (linkedMutes?.get(node.id) ?? node.muted));
 const musicalSelection = !!selection && !spansPasses && selectedNodes.some(n => !!n.definition);
 const duplicate=()=>{
  if(!selection||!focus||!musicalSelection)return;
  const command:StructureCommand={kind:'duplicate',parent:selection.parent,ids:selection.ids};
  const clip=model.lanes.find(l=>l.id===focus.laneId)?.clips.find(c=>c.id===focus.clipId);
  if(clip?.mode==='loop'&&draft?.cursor&&!isExpandedStructure(draft)){
   setMenu(null);
   guard(()=>{setSelection(null);setError(t.selectionChanged);});
  }else run(command);
 };
 const group=(level:'group'|'supergroup')=>{
  if(!selection||!focus||!canGroup(level))return;
  const name=`${c[level]} ${Date.now().toString().slice(-4)}`;
  if(selection.range){
   const clip=model.lanes.find(l=>l.id===focus.laneId)!.clips.find(c=>c.id===focus.clipId)!;
   const point=(ordinal:number)=>selection.range?.tail?{pass:ordinal,id:selection.anchor}:{pass:Math.floor(ordinal/clip.children.length),id:clip.children[ordinal%clip.children.length].id};
   run({kind:'groupRepetitions',range:{first:point(selection.range.first),last:point(selection.range.last)},level,name},focus);
  }else run({kind:'group',parent:selection.parent,ids:selection.ids,level,name});
 };
 const firstSelected = selectedNodes.length ? items.indexOf(selectedNodes[0]) : -1;
 const afterSelected = firstSelected + selectedNodes.length;
 const moveTo = (path:string[], index:number) => {
  if (selection && !spansPasses) run({kind:'move',parent:selection.parent,ids:selection.ids,target:{path,index}});
 };
 const destinations:{path:string[];label:string;length:number}[]=[];
 const visit = (nodes:StructureNode[], path:string[], label:string) => {
  const sameParent = equal(path, selection?.parent);
  if (!sameParent || afterSelected < nodes.length) destinations.push({path,label,length:nodes.length});
  for (const [index, node] of nodes.entries()) {
   if (!node.children || (sameParent && selection?.ids.includes(node.id))) continue;
   if (selectedNodes.some(item => item.definition?.kind === 'supergroup' ||
     (item.definition?.kind === 'group' && node.definition?.kind !== 'supergroup'))) continue;
   visit(node.children, [...path,node.id], `${label} / ${index + 1}. ${node.definition!.name}`);
  }
 };
 if (selection && !spansPasses && firstSelected >= 0) visit(roots, [], c.window);
 const containerLabel=(path:string[])=>{
  let nodes=roots;const names=[c.window];
  for(const id of path){const node=nodes.find(n=>n.id===id);if(!node)break;names.push(node.definition?.name??c.rest);nodes=node.children??[];}
  return names.join(' / ');
 };
 const chooseStructureScope=(scope:EditScope,variationName?:string)=>{
  const current=useStructureDraft.getState().draft;
  if(!current)return;
  const editIntent = { ...current.editIntent, scope, explicit: true, createVariation: !!containerEditing && scope === 'local',
    ...(variationName !== undefined && {variationName}) };
  useStructureDraft.setState({ draft: {...current, editIntent} });
 };
 const acceptPendingScope=(scope:EditScope)=>{
  if(!pendingScope)return;
  if(!equal(workingArrangement(useAppStore.getState().sequencer),pendingScope.model) || useStructureDraft.getState().draft!==pendingScope.previous){setError(t.changed);setPendingScope(null);return;}
  const next={...pendingScope.next,editIntent:{...pendingScope.next.editIntent,scope,explicit:true}};
  useStructureDraft.setState({draft:next});setFocus({...pendingScope.focus,pass:next.pass});setSelection(null);setPendingScope(null);setError(null);
 };
 const scopeModal=pendingScope?<EditScopeDialog language={language} onCancel={()=>setPendingScope(null)}>
   <p>{pendingScope.incompatible?sc.incompatible:sc.pending}</p>
   <EditScopeControls language={language} kind="structure" scope={null} localOnly={pendingScope.incompatible} repeat={!isExpandedStructure(pendingScope.next)&&pendingScope.next.basis.clips.find(c=>c.id===pendingScope.next.clipId)?.mode==='loop'} splitWindows={localLoopWindows(pendingScope.next.basis,pendingScope.next.clipId,pendingScope.next.pass,timings[pendingScope.next.laneId])} onChoose={acceptPendingScope}>
    <p>{sc.effects}: {structureDefinitionChanges(pendingScope.next).definitions.map(d=>d.name).join(', ')||c.content} · {affectedClipIds(relationships.get(pendingScope.next.laneId),structureDefinitionChanges(pendingScope.next).definitions).length||1} {sc.clips}</p>
   </EditScopeControls>
  </EditScopeDialog>:null;
 const currentEditor=useAppStore(s=>s.clipEditingKey?s.clipDrafts[s.clipEditingKey]:undefined);
 const containerEditing=currentEditor&&currentEditor.definition.kind!=='pattern'&&currentEditor.target.laneId===draft?.laneId&&currentEditor.target.clipId===draft?.clipId;



 const scopeControls=draft?<EditScopeControls language={language} kind={containerEditing?currentEditor.definition.kind:'structure'} relationship={containerEditing?relationships.get(draft.laneId)?.get(currentEditor.definition.id):undefined} scope={draft.editIntent?.scope??null} localOnly={!!impact?.localOnly} repeat={!isExpandedStructure(draft)&&draft.basis.clips.find(c=>c.id===draft.clipId)?.mode==='loop'} splitWindows={localLoopWindows(draft.basis,draft.clipId,draft.pass,timings[draft.laneId])} onChoose={chooseStructureScope} variationName={draft.editIntent?.variationName} onNameChange={containerEditing?name=>chooseStructureScope('local',name):undefined}>
   {impact&&<p>{sc.effects}: {impact.definitions.map(d=>d.name).join(', ')||c.content} · {scope==='local'?1:affectedClipIds(relationships.get(draft.laneId),impact.definitions).length||1} {sc.clips}</p>}
  </EditScopeControls>:null;
 const preview=useMemo(()=>reviewStructureDraft(model,draft,timings),[model,draft,timings]);
 const editOccurrence = (requested: OccurrenceTarget, edit: (base: ClipArrangement, target: OccurrenceTarget) => ClipArrangement) => {
   try {
     stageOccurrenceEdit(requested, edit);
     setSelection(null);
     setError(null);
   } catch (error) {
     setError(error instanceof UnrepresentableStepChord ? t.chordError : String(error));
   }
 };
 const applyTranspose = (target: OccurrenceTarget) =>
   editOccurrence(target, (base, resolved) => applyOccurrenceTransposition(base, resolved, timings));
 const openReplacement = (requested: OccurrenceTarget) => {
   setMenu(null);
   try {
     const resolved = inspectArrangementOccurrence(requested), { target } = resolved;
     const lane = resolved.model.lanes.find(l => l.id === target.laneId)!;
     const definition = definitionAt(lane, target), path = target.path.slice(0, -1);
     const ticks = contentLength(lane, [{ id: "duration", definitionId: definition.id }], timings[lane.id]);
     const parentKind = path.length ? definitionAt(lane, { ...target, path }).kind : undefined;
     setPicker({ path, index: 0, replace: { target: requested, lane, parentKind, id: definition.id, name: definition.name, ticks } });
     setQuery("");
     setError(null);
   } catch (error) { setError(String(error)); }
 };
 const pickerLane = picker?.replace?.lane ?? source;
 const parentKind = picker?.replace ? picker.replace.parentKind : picker?.path.length
   ? structureChildren(roots, picker.path.slice(0,-1)).find(n => n.id === picker.path[picker.path.length-1])?.definition?.kind : undefined;
 const pickerDefinitions = useMemo(() => {
   if (!picker || !pickerLane) return;
   return new Map(pickerLane.definitions.map(definition => [
     definition.id, { definition, ticks: contentLength(pickerLane, [{id: 'preview', definitionId: definition.id}], timings[pickerLane.id]) }
   ] as const));
 }, [picker, pickerLane, timings]);
 const choices = Array.from(pickerDefinitions?.values() ?? []).filter(({definition, ticks}) =>
   fitsOccurrence(definition, parentKind, ticks, picker?.replace) &&
   definition.name.toLowerCase().includes(query.toLowerCase())
 );
 const modal=<dialog ref={dialog} aria-label={picker?.replace ? t.replaceWith : t.add} onCancel={e=>{e.preventDefault();setPicker(null);}} className="max-h-[80vh] w-[min(95vw,620px)] overflow-auto rounded-xl border border-slate-600 bg-slate-900 p-4 text-sm text-slate-200 backdrop:bg-black/70">
 {picker&&pickerLane?<>{picker.replace && <h3 className="mb-2 font-semibold">{picker.replace.name} · {picker.replace.ticks / QUARTER_TICKS} {c.beats}</h3>}{picker.ticks!==undefined&&<p className="mb-2 text-cyan-200">{t.insert}: {picker.ticks/20160} {c.beats} · {containerLabel(picker.path)}</p>}<input aria-label={t.search} placeholder={t.search} className={`${clipInput} !w-full`} value={query} onChange={e=>setQuery(e.target.value)}/>
 {picker.replace && !choices.length && <p className="my-3 text-slate-300">{t.noMatches}</p>}
 {choices.map(({definition, ticks}) => <div key={definition.id} className={`my-2 rounded border p-2 ${contentColors[definition.kind]}`}>
   <div><span aria-hidden="true">{contentSymbols[definition.kind]} </span>{definition.name} · {c[definition.kind]} · {ticks / QUARTER_TICKS} {c.beats}</div>
   {definition.kind === 'pattern'
     ? <PatternPreview definition={definition} timing={timings[pickerLane.id]} controller={sequencer.controllerSequencers.find(track=>track.id===pickerLane.id)}/>
     : <div className="my-1 flex overflow-hidden">{definition.children.map(item => {
         const child = 'definitionId' in item ? pickerDefinitions?.get(item.definitionId) : undefined;
         const kind = child?.definition.kind ?? 'rest';
         const label = child ? `${child.definition.name} · ${c[kind]}` : c.rest;
         return <span key={item.id} title={label} className={`min-w-0 truncate rounded border text-[10px] ${contentColors[kind]}`}
           style={{flex: `${'restTicks' in item ? item.restTicks : child?.ticks ?? 0} 1 0%`}}>
           {child && <span aria-hidden="true">{contentSymbols[child.definition.kind]} </span>}{child?.definition.name ?? c.rest}
         </span>;
       })}</div>}
   {picker.replace ? <button className={clipButtonClass("edit")} aria-label={`${t.replace} · ${definition.name}`} onClick={() => {
     editOccurrence(picker.replace!.target, (base, target) => replaceOccurrence(base, target, definition.id, timings));
     setPicker(null);
   }}>{t.replace}</button> : <><button className={clipButtonClass("add")} onClick={()=>{run({kind:'insert',target:picker,definition,variation:false});setPicker(null);}}>{c.addContent}</button>
   <button className={clipButtonClass("add")} onClick={()=>{run({kind:'insert',target:picker,definition,variation:true});setPicker(null);}}>{c.copy}</button></>}
 </div>)}
 {!picker.replace && <><button className={clipButtonClass("add")} onClick={()=>{run({kind:'insert',target:picker,definition:newStructurePattern(pickerLane,sequencer,language),variation:false});setPicker(null);}}>{c.newPattern}</button><button className={clipButtonClass("add")} onClick={()=>{run({kind:'rest',target:picker,ticks:20160});setPicker(null);}}>{c.rest} +1</button></>}<button className={clipButton} onClick={()=>setPicker(null)}>{c.cancel}</button></>:null}</dialog>;
 const selectedDefinition=selectionSize===1&&!spansPasses?selectedNodes[0]?.definition:undefined;
 const selectedTarget=selectedDefinition&&focus&&selection?{laneId:focus.laneId,clipId:focus.clipId,pass:focus.pass,path:[...selection.parent,selectedNodes[0].id], ...(focus.loopIteration !== undefined && {loopIteration:focus.loopIteration})}:undefined;
 const selectedRelationship = useMemo(() => {
   if (!selectedDefinition || !focus || !selection) return;
   // The pending insertion can be the second use of a previously independent group.
   const result = preview.result;
   if (result && draft?.cursor && sameStructureOccurrence(draft, focus)) {
     const path = [...selection.parent, selection.ids[0]];
     const mapped = result.previewPaths.find(pair => equal(pair.before, path));
     const lane = result.model.lanes.find(l => l.id === focus.laneId);
     if (mapped && lane) {
       const placed = definitionAt(lane, { ...focus, path: mapped.after });
       return definitionRelationships(lane, timings[lane.id]).get(placed.id);
     }
   }
   return relationships.get(focus.laneId)?.get(selectedDefinition.id);
 }, [selectedDefinition, focus, selection, preview, draft, timings, relationships]);
 const editSelected=(scope:EditScope)=>{if(selectedTarget)openEditor(selectedTarget,scope,ready=>openClipEditor(ready,scope));setMenu(null);};
 const repeatButtons=(menu=false)=>selection && focus && !spansPasses && selectedNodes.some(n=>n.definition) && <>
   <button role={menu?'menuitem':undefined} className={clipButtonClass('add')} onClick={()=>{setMenu(null);setRepeatDialog({focus,ids:selection.ids,count:2});}}>{labels.repeat}</button>
   <button role={menu?'menuitem':undefined} className={clipButtonClass('add')} onClick={()=>run({kind:'repeat',parent:focus.parent,ids:selection.ids,count:'fill'})}>{labels.fill}</button>
  </>;
 const editButtons=(menu=false)=><>{repeatButtons(menu)}{selectionSize>1 && selection && <button role={menu?'menuitem':undefined} className={clipButtonClass('edit')} onClick={()=>{
     if(selection.range && focus){
       const clip=model.lanes.find(l=>l.id===focus.laneId)!.clips.find(c=>c.id===focus.clipId)!;
       const point=(n:number)=>selection.range?.tail?{pass:n,id:selection.anchor}:{pass:Math.floor(n/clip.children.length),id:clip.children[n%clip.children.length].id};
       run({kind:'varyRepetitions',range:{first:point(selection.range.first),last:point(selection.range.last)},suffix:sc.variationSuffix});
     }else run({kind:'vary',parent:selection.parent,ids:selection.ids,suffix:sc.variationSuffix});
   }}>{labels.vary}</button>}<button role={menu?"menuitem":undefined} disabled={!selectedDefinition} className={clipButtonClass('edit')} onClick={()=>editSelected('all')}>{selectedDefinition?sc[selectedDefinition.kind]:c.edit}{selectedRelationship?` (${selectedRelationship.occurrences})`:''}</button><button role={menu?"menuitem":undefined} disabled={!selectedDefinition||!selectedRelationship?.shared} className={clipButtonClass('add')} onClick={()=>editSelected('local')}>{sc.variation}</button></>;
 const contextMenu = menu && <div role="menu" className="fixed z-50 flex flex-wrap gap-2 overflow-y-auto rounded border border-slate-500 bg-slate-900 p-2"
   style={{ width: "min(440px, calc(100vw - 16px))", left: `clamp(8px, ${menu.x}px, 100vw - 448px)`, top: menu.y,
     transform: menu.y > window.innerHeight / 2 ? "translateY(-100%)" : undefined, maxHeight: "calc(50dvh - 8px)" }}>
   {selectedDefinition?.kind === "pattern" && selectedTarget && <button role="menuitem" autoFocus className={clipButtonClass("edit")} onClick={() => {
     setMenu(null);
     guardEdit(selectedTarget, target=>guardPattern(target, undefined, onRenamePattern));
   }}>{arrangeCopy(language).renamePattern}</button>}
   {selection && musicalSelection && <button role="menuitem" className={clipButtonClass("edit")}
     onClick={() => run({kind:"mute", parent:selection.parent, ids:selection.ids, muted:!unmute})}>
     {unmute ? t.unmute : t.mute}
   </button>}
   {selectedTarget && <button role="menuitem" className={clipButtonClass("edit")} onClick={() => openReplacement(selectedTarget)}>{t.replaceWith}</button>}
   {editButtons(true)}
   <button role="menuitem" disabled={!canGroup("group")&&!canGroup("supergroup")} className={clipButtonClass("add")} onClick={() => group(canGroup("group")?"group":"supergroup")}>{c.group}</button>
   {canUngroup && <button role="menuitem" className={clipButtonClass("edit")} onClick={() => selection && run({kind:"ungroup", parent:selection.parent, ids:selection.ids})}>{c.ungroup}</button>}
   <button role="menuitem" className={clipButtonClass("add")} disabled={!musicalSelection} onClick={duplicate}>{t.duplicate}</button>
   <button role="menuitem" className={clipButtonClass("add")} onClick={() => { setMenu(null); if (focus) add(focus,items.length); }}>{c.addContent}</button>
   <div className="arranger-remove-actions">
     <button role="menuitem" className={clipButtonClass("remove")} disabled={!selection || spansPasses} onClick={() => remove()}>{t.remove}</button>
   </div>
 </div>;
 const inspectorControls = <>
  {focus && <div className="flex w-full flex-wrap items-center gap-2 text-xs text-slate-200">
   {selectedDefinition && <div className="w-full text-slate-400"><RelationshipSummary relationship={selectedRelationship} language={language}/></div>}
   {selection && editButtons()}
   <button className={clipButtonClass("add")} onClick={()=>add(focus,items.length)}>{t.add}</button>
   {selection && <>
    <button disabled={!canGroup('group')&&!canGroup('supergroup')} className={clipButtonClass("add")} onClick={()=>group(canGroup('group')?'group':'supergroup')}>{c.group}</button>
    {canUngroup && <button className={clipButtonClass("edit")} onClick={()=>run({kind:'ungroup',parent:selection.parent,ids:selection.ids})}>{c.ungroup}</button>}
    <div className="flex w-full flex-wrap items-center gap-2">
     <button disabled={spansPasses || firstSelected <= 0} className={clipButton} onClick={()=>moveTo(selection.parent, firstSelected-1)}><span aria-hidden="true">←</span> {t.earlier}</button>
     <button disabled={spansPasses || firstSelected < 0 || afterSelected >= items.length} className={clipButton} onClick={()=>moveTo(selection.parent, afterSelected+1)}>{t.later} <span aria-hidden="true">→</span></button>
     <select disabled={!destinations.length} aria-label={t.move} className={`${clipInput} !w-auto max-w-full disabled:opacity-50`} value="" onChange={event=>{
      const dest=destinations[Number(event.currentTarget.value)];
      if (dest) moveTo(dest.path,dest.length);
     }}>
      <option value="" disabled>{t.move}</option>
      {destinations.map((dest,index)=><option key={JSON.stringify(dest.path)} value={index}>{dest.label}</option>)}
     </select>
    </div>
   <div className="arranger-remove-actions">
      <button disabled={spansPasses} className={clipButtonClass("remove")} onClick={()=>remove()}>{t.remove}</button>
   </div>
   </>}
  </div>}
 </>;
 const repeatModal=repeatDialog && <dialog ref={countDialog} aria-label={labels.repeat} onCancel={()=>setRepeatDialog(null)} className="rounded border border-slate-600 bg-slate-900 p-4 text-slate-100">
   <form onSubmit={e=>{e.preventDefault();run({kind:'repeat',parent:repeatDialog.focus.parent,ids:repeatDialog.ids,count:repeatDialog.count},repeatDialog.focus);setRepeatDialog(null);}}>
    <label>{labels.count} <input autoFocus type="number" min={1} step={1} required className={clipInput} value={repeatDialog.count||''} onChange={e=>setRepeatDialog({...repeatDialog,count:e.currentTarget.valueAsNumber})}/></label>
    <button className={clipButtonClass('add')}>{labels.apply}</button> <button type="button" className={clipButton} onClick={()=>setRepeatDialog(null)}>{c.cancel}</button>
   </form></dialog>;
 const toolbar=<>{drop&&ghost&&<div aria-hidden className="pointer-events-none fixed z-50 h-16 border-l-2 border-cyan-300" style={{left:drop.screenX??ghost.x-12,top:drop.screenY??ghost.y-12}}/>}{resizeFeedback&&<p role="status" className="text-cyan-300">{resizeFeedback}</p>}{ghost&&<div className="pointer-events-none fixed z-50 rounded border border-cyan-300 bg-slate-900 px-3 py-2 text-xs text-cyan-100" style={{left:ghost.x,top:ghost.y}}>{ghost.count} · {c.content}</div>}{contextMenu}{!containerEditing && scopeControls && <WorkspacePanel name="inspector">{scopeControls}</WorkspacePanel>}{error&&error!==preview.error&&<p role="alert" className="text-rose-300">{error}</p>}{drop&&<p className="text-cyan-300">{t.insert} {drop.target.ticks!==undefined?`${drop.target.ticks/20160} ${c.beats}`:drop.target.index+1} · {containerLabel(drop.target.path)}</p>}{preview.error&&<p role="alert" className="text-rose-300">{preview.error}</p>}{preview.result&&draft&&<p className="text-xs text-slate-400">{sc.effects}: {preview.result.model.lanes.find(l=>l.id===draft.laneId)?.clips.filter(cl=>!equal(cl,draft.basis.clips.find(old=>old.id===cl.id))||scope==='all'&&affectedClipIds(relationships.get(draft.laneId),impact?.definitions??[]).includes(cl.id)).map(cl=>`${cl.name} (${cl.start/20160}–${(cl.start+cl.length)/20160})`).join(", ")}</p>}<WorkspacePanel name="dialogs">{modal}{scopeModal}{repeatModal}</WorkspacePanel></>;
 const repeatDrag = repeating.current;
 const repeatScrollWidth = repeatDrag && repeatDrag.count < repeatDrag.max ? repeatDrag.viewport.scrollLeft + repeatDrag.viewport.clientWidth + repeatDrag.period : 0;
 return {repeatScrollWidth,repeatHandle,applyTranspose,inspectorControls,scopeControls,selectedDefinition,selectedRelationship,selectedTarget,selectedMode:selectedNodes[0]?.mode,relationships,startPointer:()=>{suppressClick.current=false;},consumeGestureClick:()=>{const suppressed=suppressClick.current;suppressClick.current=false;return suppressed;},add,nudge,resize,resizeDown,dragDestinationLane,draft,previewDraft,selection,focus,select,isSelected,extendSelection,clearSelection:()=>{setFocus(null);setSelection(null);cancelDrag();},guard,guardEdit,guardPattern,openEditor,remove,run,contextMenu:(f:StructureFocus,id:string,x:number,y:number,onSelected:()=>void)=>{
   const show=()=>{onSelected();setMenu({x,y});};
   const hit = [...f.parent, id];
   const depth = selection?.parent.length ?? hit.length;
   const withinSelectedAncestor = depth < hit.length && selection && equal(selection.parent,hit.slice(0,depth))
     && isSelected({...f,parent:selection.parent}, hit[depth]);
   if(withinSelectedAncestor || isSelected(f,id))show();else select(f,id,false,show);
 },keepSelectionAt:setSelectionRevision,focusContainer:(f:StructureFocus)=>{setFocus(f);setSelection(null);},toolbar,boundary,lostCapture:()=>{if(drag.current||resizing.current||repeating.current)cancelDrag();},pointerDown,pointerMove,pointerUp,cancelDrag,setFocus};
}
