import { equalContent } from "./comparison";
import { contentLength, occurrenceLoop, type ClipArrangement, type DefinitionDraft, type LaneTiming, type OccurrenceTarget } from './model';
import { beginDraft, definitionAt } from './operations';
import { draftKey } from './editorAdapter';
import { hasChangedClipDrafts } from './draftResolution';
import { transposeFingerprint } from './transposeEdits';
import { applyStructure, beginStructure, stepStructure, structureChildren, type StructureCommand, type StructureDraft, type StructureNode } from './structure';

/** An editor on another repeat still belongs to the linked part of the split window. */
export function targetsOtherVariationPass(draft: StructureDraft, target: OccurrenceTarget) {
  const editor = draft.editorTarget;
  if (!editor || draft.editIntent?.scope !== 'local' || target.clipId !== editor.clipId) return false;
  return editor.loopIteration !== undefined ? (target.loopIteration ?? 0) !== editor.loopIteration
    : !draft.cursor && draft.editIntent.createVariation && target.pass !== editor.pass;
}

/** Musical saves preserve sibling order, but local forks/splits can change occurrence IDs. */
export function remapMusicalTarget(before: ClipArrangement, after: ClipArrangement, target: OccurrenceTarget, timings: LaneTiming): OccurrenceTarget {
  const oldLane = before.lanes.find(l => l.id === target.laneId)!;
  const newLane = after.lanes.find(l => l.id === target.laneId)!;
  const oldClip = oldLane.clips.find(c => c.id === target.clipId)!;
  const duration = contentLength(oldLane, oldClip.children, timings[oldLane.id]);
  const scoped = occurrenceLoop(oldLane, oldClip, timings[oldLane.id]);
  const iteration = target.loopIteration ?? 0;
  const sourceStart = scoped && iteration > 0 ? scoped.start + iteration * (duration - scoped.start) : target.pass * duration;
  const anchor = Math.max(oldClip.start, oldClip.start - oldClip.offset + sourceStart);
  let clip = newLane.clips.find(c => c.id === target.clipId);
  const split = oldClip.mode === 'loop' && clip?.mode === 'once' ||
    !!scoped && !!clip && (clip.start !== oldClip.start || clip.length < oldClip.length || clip.offset !== oldClip.offset);
  if (split) clip = newLane.clips.find(c => c.start <= anchor && c.start + c.length > anchor);
  if (!clip) throw Error('The edited occurrence no longer exists.');
  const pass = clip.mode === 'once' ? 0 : split
    ? Math.floor((clip.offset + anchor - clip.start) / contentLength(newLane, clip.children, timings[newLane.id])) : target.pass;
  let oldItems = oldClip.children, newItems = clip.children;
  const path = target.path.map(id => {
    const index = oldItems.findIndex(i => i.id === id), oldItem = oldItems[index], newItem = newItems[index];
    if (!oldItem || !newItem || !('definitionId' in oldItem) || !('definitionId' in newItem)) throw Error('The edited path changed.');
    const oldDef = oldLane.definitions.find(d => d.id === oldItem.definitionId)!;
    const newDef = newLane.definitions.find(d => d.id === newItem.definitionId)!;
    oldItems = oldDef.kind === 'pattern' ? [] : oldDef.children;
    newItems = newDef.kind === 'pattern' ? [] : newDef.children;
    return newItem.id;
  });
  return { ...target, clipId: clip.id, pass, path,
    ...(split && scoped && clip.id === oldClip.id && target.loopIteration !== undefined && {loopIteration: 0}) };
}

export function remapStructureCommand(command: StructureCommand, before: StructureNode[], after: StructureNode[]): StructureCommand {
  if(command.kind==='groupRepetitions'||command.kind==='varyRepetitions') {
    const point=(p:{pass:number;id:string})=>{const index=before.findIndex(n=>n.id===p.id);if(index<0||!after[index])throw Error('The structural selection changed.');return {...p,id:after[index].id};};
    return {...command,range:{first:point(command.range.first),last:point(command.range.last)}};
  }
  const path = (ids: string[]) => {
    let oldItems = before, newItems = after;
    return ids.map(id => {
      const index = oldItems.findIndex(n => n.id === id), node = newItems[index];
      if (index < 0 || !node) throw Error('The structural selection changed.');
      oldItems = oldItems[index].children ?? []; newItems = node.children ?? [];
      return node.id;
    });
  };
  if (command.kind === 'insert' || command.kind === 'rest') return { ...command, target: { ...command.target, path: path(command.target.path) } };
  if (command.kind === 'rename' || command.kind === 'editDuplicate') return { ...command, path: path(command.path) };
  const parent = path(command.parent), oldItems = structureChildren(before, command.parent), newItems = structureChildren(after, parent);
  const ids = command.kind==='timed'&&command.nodes?[]:command.ids.map(id => {
    const item = newItems[oldItems.findIndex(n => n.id === id)];
    if (!item) throw Error('The structural selection changed.');
    return item.id;
  });
  return (command.kind === 'move'||command.kind === 'timed') ? { ...command, parent, ids, target: { ...command.target, path: path(command.target.path) } } : { ...command, parent, ids };
}

/** Replay every draft-history step, including redo, against a musical-only saved change. */
export function rebaseStructure(draft: StructureDraft, model: ClipArrangement, timings: LaneTiming): StructureDraft {
  const before = { ...model, lanes: model.lanes.map(l => l.id === draft.laneId ? draft.basis : l) };
  const target = remapMusicalTarget(before, model, { laneId: draft.laneId, clipId: draft.clipId, pass: draft.pass, path: [] }, timings);
  let next = beginStructure(model, target.laneId, target.clipId, target.pass);
  const lane=model.lanes.find(l=>l.id===draft.laneId)!,oldClip=draft.basis.clips.find(c=>c.id===draft.clipId)!,clip=lane.clips.find(c=>c.id===target.clipId)!;
  const following=new Set(draft.followingPassClipIds??[]);
  const inherited=draft.basis.clips.filter(c=>following.has(c.id));
  if(oldClip.mode==='loop'&&clip.mode==='once') inherited.push({...oldClip,start:clip.start+clip.length,length:oldClip.start+oldClip.length-clip.start-clip.length});
  for(const window of inherited)for(const candidate of lane.clips)if(candidate.start>=window.start&&candidate.start+candidate.length<=window.start+window.length)following.add(candidate.id);
  next.followingPassClipIds=[...following].filter(id=>lane.clips.some(c=>c.id===id));
  for (let i = 0; i < draft.commands.length; i++) {
    let command = remapStructureCommand(draft.commands[i], draft.history[i], next.roots);
    if (command.kind === 'insert') {
      const definition = command.definition;
      command = { ...command, definition: next.basis.definitions.find(d => d.id === definition.id) ?? definition };
    }
    next = applyStructure(next, command, timings, model);
  }
  return { ...stepStructure(next, draft.cursor - next.cursor), editIntent: draft.editIntent, editorTarget: draft.editorTarget ? remapMusicalTarget(before,model,draft.editorTarget,timings) : undefined };
}

/** Include descendants whose parent forks/changes even if their own definition is unchanged. */
export function affectedDraftKeys(before: ClipArrangement, after: ClipArrangement, drafts: Record<string, DefinitionDraft>): string[] {
  return Object.entries(drafts).filter(([, draft]) => {
    try {
      if (draft.transposeEdits?.length && transposeFingerprint(before,draft.target)!==transposeFingerprint(after,draft.target)) return true;
      const oldLane = before.lanes.find(l => l.id === draft.target.laneId)!;
      const newLane = after.lanes.find(l => l.id === draft.target.laneId)!;
      const oldClip = oldLane.clips.find(c => c.id === draft.target.clipId)!;
      const newClip = newLane.clips.find(c => c.id === draft.target.clipId);
      if (!newClip || newClip.mode !== oldClip.mode || newClip.offset !== oldClip.offset) return true;
      return !equalContent(definitionAt(oldLane, draft.target), definitionAt(newLane, draft.target));
    } catch { return true; }
  }).map(([key]) => key);
}

/** A name-only save can rebase pending notes and transposition onto the same music. */
function rebaseAfterRename(before: ClipArrangement, after: ClipArrangement, draft: DefinitionDraft, target: OccurrenceTarget, renamedHere: boolean): DefinitionDraft {
  const original = beginDraft(before, draft.target);
  if (draft.baseFingerprint !== original.baseFingerprint) return { ...draft, target };
  const saved = beginDraft(after, target);
  const forkedHere = renamedHere && original.definition.id !== saved.definition.id;
  const definition = saved.definition.kind === "pattern" && draft.definition.kind === "pattern"
    ? { ...draft.definition, id: saved.definition.id, revision: saved.definition.revision, transposeProfileId: saved.definition.transposeProfileId,
        name: renamedHere || draft.definition.name === original.definition.name ? saved.definition.name : draft.definition.name }
    : saved.definition;
  const transposeEdits = draft.transposeEdits?.map(edit => edit.fingerprint === transposeFingerprint(before, draft.target)
    ? { ...edit, fingerprint: transposeFingerprint(after, target) } : edit);
  return { ...draft, ...saved, definition, transposeEdits,
    editIntent: forkedHere ? { scope: "all", explicit: true } : draft.editIntent };
}

export function retainMusicalDrafts(before: ClipArrangement, after: ClipArrangement, drafts: Record<string, DefinitionDraft>, savedKey: string, timings: LaneTiming, nameOnly = false) {
  const result: Record<string, DefinitionDraft> = {}, keys = new Map<string, string>();
  for (const [key, draft] of Object.entries(drafts)) {
    // Replayed structural commands own the copy's notes and create fresh occurrence paths.
    if (draft.provisionalDuplicate || (key === savedKey && !nameOnly)) continue;
    let next = draft;
    try {
      const target = remapMusicalTarget(before, after, draft.target, timings);
      if (nameOnly) next = rebaseAfterRename(before, after, draft, target, key === savedKey);
      else next = hasChangedClipDrafts(before, { draft }) ? { ...draft, target } : { ...beginDraft(after, target), editIntent: draft.editIntent };
    } catch { /* Retain conflicting drafts for explicit resolution, never silently discard them. */ }
    const nextKey = draftKey(next);
    keys.set(key, nextKey); result[nextKey] = next;
  }
  return { drafts: result, keys };
}
