import { repeatNodes, repeatSpace } from './placementRepeat';
import { reconcileClipGroups } from "./clipGroups";
import { contentFingerprint, equalContent } from "./comparison";
import { isolatePass } from "./operations";
import type { EditIntent } from "./relationships";
import { nodeTicks, placeAt, resizeNode } from './timedStructure';
import { sumPlans, offsetAt, TRANSPOSE_LIMITS, type OffsetPlan } from "./transposition";
import { remapPlacementChildren } from "./transposeEdits";
import { CLIP_LIMITS, ClipError, occurrenceLoopOwner, resolveContent, contentLength, definitionMap, newClipId, validateArrangement, type ClipArrangement, type Clip, type ClipLane, type ContentItem, type Definition, type LaneTiming, type OccurrenceTarget, type PatternDefinition } from './model';

/** Nodes represent occurrences, including repeated uses of the same definition. */
export type StructureNode = { id: string; muted?: true; duplicate?: boolean; mode?: Clip["mode"]; repeatIndex?: number; originalPass?: number; definition?: Definition; restTicks?: number; children?: StructureNode[]; transpose?: OffsetPlan; placement?: OffsetPlan; loopPlan?: OffsetPlan; originalPath?: string[]; variationOf?: string };
export type ContainerTarget = { path: string[]; index: number; ticks?: number };
// Generated occurrence loops share an authored pass but occupy distinct song times.
export type StructureFocus = { laneId: string; clipId: string; pass: number; parent: string[]; repeatOffset?: number; loopIteration?: number };
export type StructureSelection = { parent: string[]; ids: string[]; anchor: string; anchorPass?: number; tip?: {pass:number;id:string}; range?: {first:number;last:number;tail?:true} };
export type RepetitionRange = { first: {pass:number;id:string}; last: {pass:number;id:string} };
export type StructureCommand =
  | { kind: 'mute'; parent: string[]; ids: string[]; muted: boolean }
  | { kind: 'duplicate'; parent: string[]; ids: string[]; sourcePass?: number }
  | { kind: 'repeat'; parent: string[]; ids: string[]; count: number | 'fill'; compactCount?: number }
  | { kind: 'vary'; parent: string[]; ids: string[]; suffix: string }
  | { kind: 'resizeRest'; parent: string[]; ids: string[]; ticks: number }
  | { kind: 'timed'; parent: string[]; ids: string[]; target: ContainerTarget; nodes?: StructureNode[]; resize?: { edge: 'left'|'right'; delta: number } }
  | { kind: 'varyRepetitions'; range: RepetitionRange; suffix:string }
  | { kind: 'groupRepetitions'; range: RepetitionRange; level:'group'|'supergroup'; name:string }
  | { kind: 'insert'; target: ContainerTarget; definition: Definition; variation: boolean }
  | { kind: 'rest'; target: ContainerTarget; ticks: number }
  | { kind: 'editDuplicate'; path: string[]; pattern: PatternDefinition }
  | { kind: 'rename'; path: string[]; name: string }
  | { kind: 'move'; parent: string[]; ids: string[]; target: ContainerTarget }
  | { kind: 'group'; parent: string[]; ids: string[]; level: 'group' | 'supergroup'; name: string }
  | { kind: 'remove'; parent: string[]; ids: string[] }
  | { kind: 'ungroup'; parent: string[]; ids: string[]; selectedPassOnly?: boolean };
export type StructureDraft = { editorTarget?: OccurrenceTarget; editIntent?: EditIntent; laneId: string; clipId: string; pass: number; basis: ClipLane; roots: StructureNode[]; history: StructureNode[][]; commands: StructureCommand[]; cursor: number; emptied: string[]; emptyHistory: string[][]; followingPassClipIds?: string[]; expanded?: {at:number;sourcePass:number;contentTicks:number;offset:number;repeatIndexBase:number} };
export function hasStructureEdits(draft: StructureDraft | null | undefined): draft is StructureDraft {
  return !!draft && (!!draft.cursor || !!draft.editorTarget && draft.editIntent?.scope === 'local' && !!draft.editIntent.createVariation);
}
const copy = <T,>(value: T): T => structuredClone(value);
const fail = (message: string): never => { throw new ClipError('invalid', message); };
function expand(lane: ClipLane, items: ContentItem[], clip?: Clip, path: string[] = []): StructureNode[] {
  const defs = definitionMap(lane);
  return items.map(item => {
    if ('restTicks' in item) return {id:item.id, restTicks:item.restTicks};
    const definition = defs.get(item.definitionId)!;
    const itemPath = [...path, item.id];
    const placement = clip?.transposePlacements?.find(p => equalContent(p.path, itemPath));
    return {
      id:item.id, muted:item.muted, mode:item.mode, repeatIndex:item.repeatIndex, definition:copy(definition), transpose:copy(item.transpose),
      ...(clip && {originalPath:itemPath, placement:copy(placement?.plan), loopPlan:copy(placement?.loopPlan)}),
      ...(definition.kind !== 'pattern' && {children:expand(lane, definition.children, clip, itemPath)})
    };
  });
}
export function sameStructureOccurrence(draft: StructureDraft, target: Pick<OccurrenceTarget, 'laneId' | 'clipId' | 'pass' | 'loopIteration'>) {
  return draft.laneId === target.laneId && draft.clipId === target.clipId && draft.pass === target.pass
    && draft.editorTarget?.loopIteration === target.loopIteration;
}

export function beginStructure(model: ClipArrangement, laneId: string, clipId: string, pass: number, loopIteration?: number): StructureDraft {
  const lane = model.lanes.find(l => l.id === laneId)!, clip = lane.clips.find(c => c.id === clipId)!;
  const roots = expand(lane, clip.children, clip);
  const owner = loopIteration !== undefined ? occurrenceLoopOwner(lane, clip) : undefined;
  const editorTarget = owner && { laneId, clipId, pass, path: owner.path, loopIteration };
  return { laneId, clipId, pass, editorTarget, basis: copy(lane), roots, history: [copy(roots)], commands: [], cursor: 0, emptied: [], emptyHistory: [[]] };
}
export function structureDependencies(draft: StructureDraft) {
  const ids = new Set<string>(), profiles = new Set<string>();
  function visit(nodes: StructureNode[]) {
    for (const node of nodes) {
      if (node.definition) ids.add(node.definition.id);
      if (node.variationOf) ids.add(node.variationOf);
      if (node.definition?.transposeProfileId) profiles.add(node.definition.transposeProfileId);
      if (node.children) visit(node.children);
    }
  }
  draft.history.forEach(visit);
  visit(draft.roots);
  return { ids, profiles };
}

/** Rebase onto current lane data only when the draft still owns the same clip content
 * and definitions. Include adopted content and Undo/Redo snapshots in its dependencies. */
export function currentStructureDraft(model: ClipArrangement, draft: StructureDraft): StructureDraft | undefined {
  const lane = model.lanes.find(l => l.id === draft.laneId), basis = draft.basis;
  if (!lane) return;
  if (equalContent(lane, basis)) return draft;
  if (lane.source !== basis.source || lane.cycleTicks !== basis.cycleTicks) return;

  const clip = lane.clips.find(c => c.id === draft.clipId), original = basis.clips.find(c => c.id === draft.clipId);
  if (!clip || !original || (draft.expanded && clip.offset !== original.offset)) return;
  const content = ({start: _start, length: _length, offset: _offset, name: _name, nameIsExplicit: _explicit, ...rest}: Clip) => rest;
  if (!equalContent(content(clip), content(original))) return;

  const { ids, profiles } = structureDependencies(draft);
  const previous = definitionMap(basis), current = definitionMap(lane);
  for (const id of ids) {
    if (!equalContent(previous.get(id), current.get(id))) return;
  }
  for (const id of profiles) {
    if (!equalContent(basis.transposeProfiles?.find(p => p.id === id), lane.transposeProfiles?.find(p => p.id === id))) return;
  }
  return {...draft, basis: copy(lane)};
}
export function structureChildren(roots: StructureNode[], path: string[]): StructureNode[] {
  let items = roots;
  for (const id of path) {
    const node = items.find(n => n.id === id);
    if (!node?.children) fail('The selected container no longer exists.');
    items = node!.children!;
  }
  return items;
}
/** Only copies created in this structural transaction can open a provisional note editor. */
export function duplicatePattern(draft: StructureDraft | null, target: OccurrenceTarget) {
  if (!draft || draft.laneId !== target.laneId || draft.clipId !== target.clipId || draft.pass !== target.pass) return;
  let nodes = draft.roots;
  let node: StructureNode | undefined;
  for (const id of target.path) {
    node = nodes.find(item => item.id === id);
    nodes = node?.children ?? [];
  }
  return node?.duplicate && node.definition?.kind === 'pattern' ? node.definition : undefined;
}
function fixedIndexAt(roots: StructureNode[], path: string[]): number | undefined {
  let index: number | undefined, nodes = roots;
  for (const id of path) {
    const node = nodes.find(n => n.id === id)!;
    index = node.repeatIndex ?? index;
    nodes = node.children ?? [];
  }
  return index;
}
function parentRank(roots: StructureNode[], path: string[]): number {
  if (!path.length) return 3;
  const node = structureChildren(roots, path.slice(0,-1)).find(n => n.id === path[path.length-1])!;
  return node.definition?.kind === 'group' ? 1 : 2;
}
const rank = (n: StructureNode) => !n.definition || n.definition.kind === 'pattern' ? 0 : n.definition.kind === 'group' ? 1 : 2;
function selection(items: StructureNode[], ids: string[]) {
  const indices = ids.map(id => items.findIndex(n => n.id === id)).sort((a,b)=>a-b);
  if (!indices.length || indices[0] < 0 || indices.some((v,i)=>v!==indices[0]+i)) fail('Select consecutive items in one container.');
  return indices;
}
function clean(nodes: StructureNode[], emptied: Set<string>): StructureNode[] {
  return nodes.flatMap(n => { if (!n.children) return [n]; n.children = clean(n.children, emptied); if (!n.children.length && n.definition) emptied.add(n.definition.id); return n.children.length ? [n] : []; });
}
export function applyStructure(draft: StructureDraft, command: StructureCommand, timings: LaneTiming = {}, model?: ClipArrangement): StructureDraft {
  if (command.kind === 'groupRepetitions' || command.kind === 'varyRepetitions') return groupRepetitions(draft, command, timings, model);
  if (command.kind === 'duplicate' && command.sourcePass!==undefined && !isExpandedStructure(draft) && structureClip(draft).mode!=='loop')fail('The selected repetitions changed. Select the content again.');
  if (command.kind === 'duplicate' && !isExpandedStructure(draft) && structureClip(draft).mode === 'loop') return duplicateRepetitions(draft, command, timings, model);
  if(draft.expanded&&!isExpandedStructure(draft))draft={...draft,expanded:undefined};
  if (draft.basis.cycleTicks !== null) fail('Convert the repeating lane to song clips first.');
  let roots = copy(draft.roots);
  let recordedCommand = command;
  if(command.kind==='resizeRest') {
    const items=structureChildren(roots,command.parent),index=selection(items,command.ids)[0];
    if(command.ids.length!==1||index!==items.length-1||items[index].restTicks===undefined)fail('Select a trailing rest to resize.');
    if(!Number.isSafeInteger(command.ticks)||command.ticks<0||command.ticks>CLIP_LIMITS.ticks)fail('Invalid rest duration.');
    if(command.ticks===items[index].restTicks)return draft;
    if(command.ticks===0){if(items.length===1)fail('Keep a positive duration for an empty clip or container.');items.pop();}
    else items[index].restTicks=command.ticks;
  } else if (command.kind === 'timed') {
    const source=structureChildren(roots,command.parent), timing=timings[draft.laneId];
    const indices=command.nodes?[]:selection(source,command.ids);
    let chosen=copy(command.nodes??source.slice(indices[0],indices[0]+indices.length));
    let at=command.target.ticks??0;
    if(command.resize){
      const old=nodeTicks(chosen[0],timing);
      chosen=[resizeNode(chosen[0],old+(command.resize.edge==='right'?command.resize.delta:-command.resize.delta),timing)];
      if(old===nodeTicks(chosen[0],timing))return draft;
      if(command.resize.edge==='left')at+=old-nodeTicks(chosen[0],timing);
    }
    if(!command.nodes)for(const index of indices)source[index]={id:newClipId(),restTicks:nodeTicks(source[index],timing)};
    const destination=structureChildren(roots,command.target.path);
    if(chosen.some(n=>rank(n)>=parentRank(roots,command.target.path)))fail('This content cannot be nested here.');
    const placed=placeAt(destination,chosen,at,timing);destination.splice(0,destination.length,...placed);
  } else if (command.kind === 'insert' || command.kind === 'rest') {
    const items = structureChildren(roots, command.target.path);
    let node: StructureNode;
    if (command.kind === 'rest') node = { id: newClipId(), restTicks: command.ticks };
    else {
      const def = copy(command.definition);
      if (command.variation) { def.id = newClipId(); def.revision = 0; def.name += ' variation'; }
      node = { id: newClipId(), definition: def, ...(command.variation ? { variationOf: command.definition.id } : {}), ...(def.kind !== 'pattern' ? { children: expand(draft.basis, def.children) } : {}) };
    }
    if (rank(node) >= parentRank(roots, command.target.path)) fail('This content cannot be nested here.');
    if(command.target.ticks!==undefined){const placed=placeAt(items,[node],command.target.ticks,timings[draft.laneId]);items.splice(0,items.length,...placed);}else items.splice(command.target.index, 0, node);
  } else if (command.kind === 'editDuplicate') {
    const node = structureChildren(roots, command.path.slice(0, -1)).find(n => n.id === command.path[command.path.length - 1]);
    if (!node?.duplicate || node.definition?.kind !== 'pattern' || node.definition.source !== command.pattern.source) {
      throw new ClipError('invalid', 'The duplicated pattern no longer exists.');
    }
    node.variationOf ??= node.definition.id;
    node.definition = { ...command.pattern, transposeProfileId: node.definition.transposeProfileId, revision: 0 };
  } else if (command.kind === 'rename') {
    const node = structureChildren(roots, command.path.slice(0, -1)).find(n => n.id === command.path[command.path.length - 1]);
    if (!node?.definition || node.definition.kind === 'pattern') fail('Select a container to rename.');
    node!.definition!.name = command.name.trim();
  } else {
    const items = structureChildren(roots, command.parent), indices = selection(items, command.ids), start = indices[0];
    const chosen = items.slice(start, start + indices.length);
    if (command.kind === 'mute') {
      for (const node of chosen) {
        if (!node.definition) continue;
        if (command.muted) node.muted = true;
        else delete node.muted;
      }
    } else if (command.kind === 'vary') {
      const copies = new Map<string, Definition>();
      for (const node of chosen) {
        if (!node.definition) continue;
        const source = node.definition;
        let variation = copies.get(source.id);
        if (!variation) {
          const names = new Set([...draft.basis.definitions, ...copies.values()].map(d => d.name));
          let number = 1, name: string;
          do { const tail = ' ' + command.suffix + ' ' + number++; name = source.name.slice(0, 128 - tail.length) + tail; } while (names.has(name));
          variation = { ...source, id: newClipId(), revision: 0, name };
          copies.set(source.id, variation);
        }
        node.variationOf = source.id;
        node.definition = variation;
      }
    } else if (command.kind === 'repeat') {
      const sourceClip = structureClip(draft, timings);
      const space = repeatSpace(roots, command.parent, command.ids, sourceClip, draft.basis, timings[draft.laneId], draft.pass, draft.editorTarget?.loopIteration);
      const count = command.count === 'fill' ? space.fillCount : Math.min(command.count, space.maximum);
      if (!Number.isSafeInteger(count) || count < 1) fail('Enter a positive total placement count.');
      if (count === 1) return draft;
      // A full root phrase can be addressed by pass and path even for a million placements.
      if (sourceClip.mode === 'loop' && sourceClip.placementCount === draft.pass + 1 && !command.parent.length &&
          chosen.length === roots.length && roots.every(n => !n.definition || n.repeatIndex !== undefined)) {
        recordedCommand = {...command, compactCount: sourceClip.placementCount + count - 1};
      } else if (count * chosen.length > CLIP_LIMITS.children && command.parent.length === 0 && start === 0 &&
          roots.slice(chosen.length).every(n => !n.definition) && structureClip(draft).mode === 'once') {
        const index = (structureClip(draft).repeatIndexBase ?? 0) + draft.pass;
        roots = chosen.map(n => n.definition ? {...n, repeatIndex:n.repeatIndex ?? index} : n);
        recordedCommand = {...command, compactCount: count};
      } else {
        repeatNodes(space, count, timings[draft.laneId]);
      }
    } else if (command.kind === 'duplicate') {
      if (!chosen.some(n => n.definition)) fail('Select musical content to duplicate.');
      let inherited = (structureClip(draft).repeatIndexBase ?? 0) + draft.pass;
      let ancestors = roots;
      const inheritedPlans: OffsetPlan[] = [];
      for (const id of command.parent) {
        const node = ancestors.find(n => n.id === id)!;
        inherited = node.repeatIndex ?? inherited;
        const profile = draft.basis.transposeProfiles?.find(p => p.id === node.definition?.transposeProfileId)?.plan;
        for (const plan of [profile, node.transpose, node.placement]) if (plan) inheritedPlans.push({base:offsetAt(plan,inherited),repetitions:[]});
        ancestors = node.children!;
      }
      const duplicates = copy(chosen);
      const forgetOrigin = (nodes: StructureNode[]) => nodes.forEach(n => {
        delete n.originalPath; delete n.originalPass;
        n.duplicate = true;
        if (n.children) forgetOrigin(n.children);
      });
      forgetOrigin(duplicates);
      for (const node of duplicates) {
        node.id = newClipId();
        if (node.definition) {
          node.repeatIndex ??= inherited;
          if (inheritedPlans.length) node.placement = sumPlans([...inheritedPlans, ...(node.placement ? [node.placement] : [])]);
        }
      }
      roots = placeAt(roots, duplicates, musicalEnd(roots,timings[draft.laneId]), timings[draft.laneId]);
      const count=(nodes:StructureNode[]):number=>nodes.reduce((sum,n)=>sum+(n.children?count(n.children):1),0);
      if(roots.length>CLIP_LIMITS.children||count(roots)>CLIP_LIMITS.leaves||roots.reduce((sum,n)=>sum+nodeTicks(n,timings[draft.laneId]),0)>CLIP_LIMITS.ticks)fail('Duplicating exceeds the clip content limit.');
    } else if (command.kind === 'remove') {
      items.splice(start, chosen.length);
    } else if (command.kind === 'move') {
      if (command.target.path.length > command.parent.length && command.parent.every((id,i)=>command.target.path[i]===id) && command.ids.includes(command.target.path[command.parent.length])) fail('Cannot move a container into itself.');
      const destination = structureChildren(roots, command.target.path);
      if (chosen.some(n=>rank(n)>=parentRank(roots, command.target.path))) fail('This content cannot be nested here.');
      const index = command.target.index - (destination===items ? indices.filter(i=>i<command.target.index).length : 0);
      items.splice(start, chosen.length);
      // Child IDs are shared inside repeated definitions. Crossing into another
      // occurrence of that definition must not create ambiguous sibling IDs.
      const existingIds = new Set(destination.map(node => node.id));
      const inherited = fixedIndexAt(roots, command.parent);
      destination.splice(index, 0, ...chosen.map(node => ({...node,
        ...(existingIds.has(node.id) ? {id:newClipId()} : {}),
        ...(node.definition && inherited !== undefined ? {repeatIndex:node.repeatIndex??inherited} : {})
      })));
    } else if (command.kind === 'group') {
      const required = command.level==='group' ? 0 : 1;
      if (chosen.length<2 || chosen.some(n=>n.definition && rank(n)!==required) || chosen.filter(n=>n.definition).length < (required ? 2 : 1)) fail('Select adjacent patterns for a group, or adjacent groups for a supergroup.');
      if (required+1>=parentRank(roots,command.parent)) fail('This grouping is not valid at this level.');
      const def: Definition = { id:newClipId(),name:command.name,kind:command.level,revision:0,children:[] };
      items.splice(start,chosen.length,{id:newClipId(),definition:def,children:chosen,...(chosen[0].repeatIndex !== undefined ? {repeatIndex:chosen[0].repeatIndex} : {})});
    } else {
      if (chosen.some(n=>!n.children)) fail('Select groups to ungroup.');
      const inherited = fixedIndexAt(roots, command.parent);
      const clip = structureClip(draft, timings);
      const sourceIndex = (clip.repeatIndexBase ?? 0) + draft.pass;
      // Only a root supergroup can contain another container.
      const parent = roots.find(node => node.id === command.parent[0]);
      const parentId = parent?.definition?.id;
      const reusedParent = parentId && (roots.some(n => n !== parent && n.definition?.id === parentId) ||
        draft.basis.clips.some(c => c.id !== clip.id && c.children.some(i => 'definitionId' in i && i.definitionId === parentId)));
      let selectedPassOnly = false;
      const lifted = chosen.flatMap(container => {
        const ownerIndex = container.repeatIndex ?? inherited ?? sourceIndex;
        const profile = draft.basis.transposeProfiles?.find(p => p.id === container.definition?.transposeProfileId)?.plan;
        const contextual = [profile, container.transpose].filter((p): p is OffsetPlan => !!p);
        const placement = container.placement ? [container.placement] : [];
        const ownerCanVary = container.repeatIndex === undefined && ((inherited === undefined && clip.mode === 'loop') || reusedParent);
        if (ownerCanVary && container.children!.some(child => child.repeatIndex !== undefined)) {
          selectedPassOnly ||= [...contextual, ...placement].some(p => p.repetitions.some(e =>
            e.offset.diatonicSteps !== p.base.diatonicSteps || e.offset.chromaticSemitones !== p.base.chromaticSemitones));
        }
        return container.children!.map(child => {
          const node = {...child, id: newClipId()};
          if (!node.definition) return node;
          if (container.muted) node.muted = true;
          // A pinned child reads every plan on its reference at its own index.
          // Resolve the removed owner's contribution before transferring it there.
          const index = child.repeatIndex !== undefined ? ownerIndex : container.repeatIndex;
          const snapshot = (p: OffsetPlan): OffsetPlan => index === undefined ? p : {base: offsetAt(p, index), repetitions: []};
          // The surviving parent still supplies its own index in every linked use.
          node.repeatIndex = child.repeatIndex ?? container.repeatIndex;
          if (contextual.length) node.transpose = sumPlans([...contextual.map(snapshot), ...(child.transpose ? [child.transpose] : [])]);
          if (container.loopPlan) node.loopPlan = child.loopPlan ? sumPlans([container.loopPlan,child.loopPlan]) : copy(container.loopPlan);
          if (placement.length) node.placement = sumPlans([...placement.map(snapshot), ...(child.placement ? [child.placement] : [])]);
          return node;
        });
      });
      items.splice(start, chosen.length, ...lifted);
      recordedCommand = {...command, selectedPassOnly};
    }
  }
  if(command.kind==='timed'||command.kind==='repeat'||command.kind==='resizeRest') {
    // Rebuild only enclosing rows at their old positions; nested growth consumes
    // neighboring silence instead of pushing another container along the song.
    const paths=command.kind==='timed'?[command.parent,command.target.path]:[command.parent];
    const repair=(before:StructureNode[],after:StructureNode[],path:string[]):StructureNode[]=>{
      if(!paths.some(p=>path.every((id,index)=>p[index]===id)))return after;
      for(const n of after){const old=before.find(b=>b.id===n.id);if(n.children&&old?.children)n.children=repair(old.children,n.children,[...path,n.id]);}
      if(paths.some(p=>JSON.stringify(p)===JSON.stringify(path)))return after;
      const timing=timings[draft.laneId];let cursor=0;
      const positions=new Map(before.map(n=>{const at=cursor;cursor+=nodeTicks(n,timing);return [n.id,at] as const;}));
      // A shortened trailing rest can shorten trailing ancestors too. Gaps
      // before unedited siblings still retain their original timeline positions.
      const extent=command.kind==='resizeRest'?Math.max(...after.map(n=>positions.get(n.id)!+nodeTicks(n,timing))):cursor;
      let result:StructureNode[]=[{id:newClipId(),restTicks:extent}];
      for(const n of after.filter(n=>n.definition))result=placeAt(result,[n],positions.get(n.id)!,timing);
      return result;
    };
    roots=repair(draft.roots,roots,[]);
  }
  const emptied = new Set(draft.emptied);
  roots = clean(roots, emptied);
  // A linked sibling can already have the requested local state.
  if (command.kind !== 'mute' && equalContent(roots, draft.roots) && !(recordedCommand.kind === 'repeat' && recordedCommand.compactCount)) return draft;
  return { ...draft, roots, history:[...draft.history.slice(0,draft.cursor+1),copy(roots)], commands:[...draft.commands.slice(0,draft.cursor),recordedCommand], cursor:draft.cursor+1, emptied:[...emptied], emptyHistory:[...draft.emptyHistory.slice(0,draft.cursor+1),[...emptied]] };
}
export function stepStructure(draft: StructureDraft, direction: number): StructureDraft {
  const cursor = Math.max(0,Math.min(draft.history.length-1,draft.cursor+direction));
  return {...draft,cursor,pass:draft.expanded?(cursor>=draft.expanded.at?0:draft.expanded.sourcePass):draft.pass,roots:copy(draft.history[cursor]),emptied:[...draft.emptyHistory[cursor]]};
}
export const isExpandedStructure = (draft:StructureDraft) => !!draft.expanded && draft.cursor >= draft.expanded.at;
function musicalEnd(nodes:StructureNode[], timing:LaneTiming[string]):number {
  let cursor=0,end=0;
  for(const node of nodes){cursor+=nodeTicks(node,timing);if(node.definition)end=cursor;}
  return end;
}
export function structureClip(draft:StructureDraft, timings:LaneTiming={}):Clip {
  const original = draft.basis.clips.find(c=>c.id===draft.clipId)!;
  const clip = isExpandedStructure(draft) ? {...original,mode:'once' as const,placementCount:undefined,offset:draft.expanded!.offset,repeatIndexBase:draft.expanded!.repeatIndexBase} : original;
  const last = draft.commands[draft.cursor-1];
  if (last?.kind === 'repeat' && last.compactCount) {
    const duration = draft.roots.reduce((sum, node) => sum + nodeTicks(node, timings[draft.laneId]), 0);
    return {...clip, mode: 'loop', placementCount: last.compactCount,
      length: last.count === 'fill' ? clip.length : Math.max(clip.length, duration * last.compactCount - clip.offset)};
  }
  return draft.commands.slice(0,draft.cursor).some(c=>c.kind==='duplicate')
    ? {...clip,length:Math.max(clip.length,musicalEnd(draft.roots,timings[draft.laneId])-clip.offset)} : clip;
}

function groupRepetitions(
  draft: StructureDraft,
  command: Extract<StructureCommand, {kind:'groupRepetitions'|'varyRepetitions'}>,
  timings: LaneTiming,
  model?: ClipArrangement
): StructureDraft {
  if (draft.cursor || draft.basis.cycleTicks !== null) fail('Apply or discard the current structure before grouping repetitions.');
  const original = draft.basis.clips.find(c => c.id === draft.clipId)!;
  if (original.mode !== 'loop') fail('The selected repetitions no longer exist.');
  const duration = contentLength(draft.basis, original.children, timings[draft.laneId]);
  const firstPass = Math.floor(original.offset / duration);
  const lastPass = Math.min((original.placementCount ?? Infinity)-1, Math.floor((original.offset + original.length - 1) / duration));
  const passes = lastPass - firstPass + 1;
  const locate = (point: {pass:number;id:string}) => {
    const index = original.children.findIndex(i => i.id === point.id);
    if (!Number.isSafeInteger(point.pass) || point.pass < firstPass || point.pass > lastPass || index < 0) {
      fail('The selected repetitions changed. Select the range again.');
    }
    return (point.pass - firstPass) * original.children.length + index;
  };
  const start = locate(command.range.first), end = locate(command.range.last);
  if (end <= start) fail('Select adjacent content across repetitions.');

  // Bound the complete materialized source before cloning any virtual occurrences.
  const count = passes * original.children.length;
  const leaves = resolveContentCount(draft.basis, original.children);
  if ((command.kind === 'varyRepetitions' ? count : count - (end-start)) > CLIP_LIMITS.children || end-start+1 > CLIP_LIMITS.children ||
      leaves * passes > CLIP_LIMITS.leaves || draft.basis.definitions.length+1 > CLIP_LIMITS.definitions ||
      duration * passes > CLIP_LIMITS.ticks || (original.transposePlacements?.length??0) * passes > TRANSPOSE_LIMITS.placements) {
    fail('Grouping repetitions exceeds the clip content limit. Shorten the clip first.');
  }
  preflightRepeatedPlans(model?.lanes ?? [draft.basis], original, passes);

  const {roots,expanded}=expandRepetitions(draft,duration,firstPass,lastPass);
  const ids=roots.slice(start,end+1).map(n => n.id);
  const grouped = applyStructure({...draft, roots, expanded:undefined}, command.kind==='groupRepetitions'
    ? {kind:'group', parent:[], ids, level:command.level, name:command.name}
    : {kind:'vary',parent:[],ids,suffix:command.suffix}, timings);
  // A leading rest has no reference on which to carry its logical index.
  if(command.kind==='groupRepetitions')grouped.roots[start].repeatIndex = roots[start].repeatIndex??(original.repeatIndexBase??0)+command.range.first.pass;
  return {...grouped, expanded, pass:0,
    history:[...draft.history.slice(0,draft.cursor+1),copy(grouped.roots)],
    commands:[...draft.commands.slice(0,draft.cursor),command]
  };
}
/** Shared expansion keeps hidden first/last content and logical repetition indices. */
function expandRepetitions(draft:StructureDraft, duration:number, firstPass:number, lastPass:number) {
  const original=draft.basis.clips.find(c=>c.id===draft.clipId)!;
  const passes=lastPass-firstPass+1;
  const roots: StructureNode[] = [];
  for (let pass = firstPass; pass <= lastPass; pass++) {
    const nodes = expand(draft.basis, original.children, original);
    const provenance = (nodes: StructureNode[]) => {
      for (const node of nodes) {
        node.originalPass = pass;
        if (node.children) provenance(node.children);
      }
    };
    provenance(nodes);
    roots.push(...nodes.map(node => ({...node, id:newClipId(),
      ...(node.definition ? {repeatIndex:node.repeatIndex??(original.repeatIndexBase??0)+pass} : {})
    })));
  }
  const expanded = {
    at:draft.cursor+1, sourcePass:draft.pass, contentTicks:duration*passes,
    offset:original.offset-firstPass*duration, repeatIndexBase:(original.repeatIndexBase??0)+firstPass
  };
  return {roots,expanded};
}

function duplicateRepetitions(draft:StructureDraft, command:Extract<StructureCommand,{kind:'duplicate'}>, timings:LaneTiming, model?:ClipArrangement):StructureDraft {
  if(draft.cursor || draft.basis.cycleTicks!==null)fail('Apply or discard the current structure before duplicating repetitions.');
  const sourcePass=command.sourcePass??draft.pass;
  const original=structureClip(draft),duration=contentLength(draft.basis,original.children,timings[draft.laneId]);
  const firstPass=Math.floor(original.offset/duration),lastPass=Math.min((original.placementCount??Infinity)-1, Math.floor((original.offset+original.length-1)/duration)),passes=lastPass-firstPass+1;
  if(sourcePass<firstPass||sourcePass>lastPass)fail('The selected repetition no longer exists.');
  const items=structureChildren(draft.roots,command.parent),indices=selection(items,command.ids);
  const chosen=items.slice(indices[0],indices[0]+indices.length);
  const leaves=(nodes:StructureNode[]):number=>nodes.reduce((sum,n)=>sum+(n.children?leaves(n.children):1),0);
  if(!chosen.some(n=>n.definition))fail('Select musical content to duplicate.');
  if(original.children.length*passes+chosen.length-(draft.roots[draft.roots.length-1]?.restTicks!==undefined?1:0)>CLIP_LIMITS.children ||
      resolveContentCount(draft.basis,original.children)*passes+leaves(chosen)>CLIP_LIMITS.leaves ||
      duration*passes+chosen.reduce((sum,n)=>sum+nodeTicks(n,timings[draft.laneId]),0)>CLIP_LIMITS.ticks)fail('Duplicating repetitions exceeds the clip content limit. Shorten the clip first.');
  preflightRepeatedPlans(model?.lanes??[draft.basis],original,passes);
  const {roots,expanded}=expandRepetitions({...draft,pass:sourcePass},duration,firstPass,lastPass);
  const rootId=(id:string)=>{const index=draft.roots.findIndex(n=>n.id===id);if(index<0)fail('The structural selection changed.');return roots[(sourcePass-firstPass)*original.children.length+index].id;};
  const mapped={...command,sourcePass:undefined,parent:command.parent.length?[rootId(command.parent[0]),...command.parent.slice(1)]:[],ids:command.parent.length?command.ids:command.ids.map(rootId)};
  // Use a Once baseline for the inner transaction, then restore the original
  // loop basis/history so a single Undo restores the complete compact loop.
  const basis={...draft.basis,clips:draft.basis.clips.map(c=>c.id===draft.clipId?{...c,mode:'once' as const}:c)};
  const next=applyStructure({...draft,basis,roots,expanded:undefined},mapped,timings,model);
  return {...next,basis:draft.basis,expanded,pass:0,history:[...draft.history.slice(0,draft.cursor+1),copy(next.roots)],commands:[...draft.commands.slice(0,draft.cursor),{...command,sourcePass}]};
}

function preflightRepeatedPlans(lanes: ClipLane[], original: Clip, passes: number): void {
  const entries = (plans: OffsetPlan[]) => plans.reduce((count, plan) => count+plan.repetitions.length, 0);
  const referencePlans = (items: ContentItem[]) => items.flatMap(i => 'definitionId' in i && i.transpose ? [i.transpose] : []);
  const placements = lanes.flatMap(l => l.clips.flatMap(c => c.transposePlacements??[]));
  const plans = lanes.flatMap(l => [
    ...(l.transposeProfiles??[]).map(p => p.plan),
    ...l.clips.flatMap(c => referencePlans(c.children)),
    ...l.definitions.flatMap(d => d.kind === 'pattern' ? [] : referencePlans(d.children))
  ]);
  const copiedPlans = [...(original.transposePlacements??[]).map(p => p.plan), ...referencePlans(original.children)];
  const entryCount = entries(plans)+entries(placements.map(p => p.plan))+entries(copiedPlans)*(passes-1);
  const placementCount = placements.length+(original.transposePlacements?.length??0)*(passes-1);
  if (placementCount > TRANSPOSE_LIMITS.totalPlacements || entryCount > TRANSPOSE_LIMITS.totalEntries) {
    fail('Grouping repetitions exceeds the transposition placement/entry limit.');
  }
}
function resolveContentCount(lane: ClipLane, items: ContentItem[]): number {
  const defs = definitionMap(lane);
  return items.reduce((count, item) => {
    const definition = 'definitionId' in item ? defs.get(item.definitionId)! : undefined;
    return count+(definition && definition.kind !== 'pattern' ? resolveContentCount(lane,definition.children) : 1);
  }, 0);
}

function structureVersion(model: ClipArrangement, draft: StructureDraft, timed: boolean): ClipArrangement["version"] {
  const commands = draft.commands.slice(0, draft.cursor);
  if (model.version < 12 && commands.some(c => c.kind === 'mute')) return 12;
  if (model.version < 10 && commands.some(c => c.kind === 'repeat' && c.compactCount)) return 10;
  if (model.version >= 4) return model.version;
  const duplicated = commands.some(command => command.kind === "duplicate");
  return isExpandedStructure(draft) || duplicated || (timed && model.version >= 3) ? 4 : model.version;
}

function contentReference(node: StructureNode, definitionId: string): ContentItem {
  return {
    id: node.id, definitionId,
    ...(node.muted && {muted: true}),
    ...(node.mode && {mode: node.mode}),
    ...(node.repeatIndex !== undefined && {repeatIndex: node.repeatIndex}),
    ...(node.transpose && {transpose: copy(node.transpose)})
  };
}

// Expanded copies of the same container share child IDs. Keep the original
// per-occurrence edits in the draft so switching back to local scope is reversible.
export function linkedMuteOverrides(draft: StructureDraft) {
  const overrides = new Map<string, boolean>();
  for (const command of draft.commands.slice(0, draft.cursor)) {
    if (command.kind === 'mute' && command.parent.length) {
      for (const id of command.ids) overrides.set(id, command.muted);
    }
  }
  return overrides;
}

function onlyMuteChanges(draft: StructureDraft) {
  return draft.cursor > 0 && draft.commands.slice(0, draft.cursor).every(command => command.kind === 'mute');
}

/** Materialize occurrence changes without mutating the shared baseline. */
function materialize(draft: StructureDraft, scope: 'local'|'all', preview = false): { lane: ClipLane; children: ContentItem[]; shared: boolean; placements: NonNullable<Clip['transposePlacements']>; pathRules: Map<string, {before:string[];after:string[]}[]>; occurrences: {from:OccurrenceTarget;to:OccurrenceTarget}[]; previewPaths: {before:string[];after:string[]}[] } {
  if (scope === 'all' && draft.commands.slice(0, draft.cursor).some(c => c.kind === 'ungroup' && c.selectedPassOnly)) {
    fail('Ungrouping this transposition depends on the selected repetition. Apply to this occurrence only.');
  }
  const lane = copy(draft.basis), changes = new Map<string,string>(); let shared=false;
  const linkedCopies=draft.commands.slice(0,draft.cursor).some(c=>c.kind==='duplicate'||c.kind==='repeat'||c.kind==='vary'||c.kind==='varyRepetitions')?new Map<string,string>():null;
  const pathRules = new Map<string, {before:string[];after:string[]}[]>();
  // Muting does not reorder or replace placements. Retain their IDs and pitch paths.
  const keepIds = preview || onlyMuteChanges(draft);
  const linkedMutes = scope === 'all' || (preview && draft.editIntent?.scope === 'all')
    ? linkedMuteOverrides(draft) : undefined;
  const visit = (nodes: StructureNode[]): ContentItem[] => nodes.map(node => {
    const mute = linkedMutes?.get(node.id);
    const n = mute === undefined ? node : {...node, muted: mute || undefined};
    if (!n.definition) return {id:n.id,restTicks:n.restTicks!};
    const original = draft.basis.definitions.find(d=>d.id===n.definition!.id);
    const def = copy(n.definition);
    if (n.variationOf && def.transposeProfileId) {
      const existing = lane.definitions.find(d => d.id === def.id);
      if (existing?.transposeProfileId) def.transposeProfileId = existing.transposeProfileId;
      else {
        const profile = lane.transposeProfiles!.find(p => p.id === def.transposeProfileId)!;
        const fork = { ...copy(profile), id: newClipId(), revision: 0 };
        lane.transposeProfiles!.push(fork);
        def.transposeProfileId = fork.id;
      }
    }
    if (def.kind!=='pattern') def.children=visit(n.children!);
    const localTarget = scope === 'local' && draft.editIntent?.scope === 'local' && !!draft.editorTarget && equalContent(n.originalPath, draft.editorTarget.path);
    const changed = !original || !equalContent(def, original) || (localTarget && draft.editIntent?.createVariation);
    if (!changed) return contentReference(n, def.id);
    // The proposed local name never mutates the shared definition or the draft tree.
    if (localTarget && draft.editIntent?.variationName?.trim()) def.name=draft.editIntent.variationName.trim();
    if (original) shared=true;
    if (scope==='all' && original && !n.duplicate) {
      const signature=contentFingerprint(def.kind==='pattern'?def:{...def,children:def.children.map(i=>'definitionId' in i?{definitionId:i.definitionId,muted:i.muted,mode:i.mode,transpose:i.transpose,repeatIndex:i.repeatIndex}:{restTicks:i.restTicks})});
      if (changes.has(def.id) && changes.get(def.id)!==signature) fail('Different occurrences require incompatible structures. Apply to this occurrence only.');
      changes.set(def.id,signature); def.revision=original.revision+1;
      if (!keepIds && def.kind!=='pattern') def.children=def.children.map(i=>({...i,id:newClipId()}));
      lane.definitions[lane.definitions.findIndex(d=>d.id===def.id)]=def;
    } else {
      const signature=linkedCopies ? contentFingerprint(def) : "",linkedId=linkedCopies?.get(signature);
      if(linkedId)return contentReference(n, linkedId);
      if (original) {
        def.id=newClipId(); def.revision=0;
        if (localTarget && def.transposeProfileId) {
          const profile = lane.transposeProfiles!.find(p => p.id === def.transposeProfileId)!;
          const fork = { ...copy(profile), id: newClipId(), revision: 0 };
          lane.transposeProfiles!.push(fork);
          def.transposeProfileId = fork.id;
        }
      }
      linkedCopies?.set(signature,def.id);
      if (!preview && def.kind!=='pattern') def.children=def.children.map(i=>({...i,id:newClipId()}));
      if (!lane.definitions.some(d=>d.id===def.id)) lane.definitions.push(def);
    }
    if(scope==='all' && original && original.kind!=='pattern' && def.kind!=='pattern' && n.originalPath) {
      const mappings: {before:string[];after:string[]}[]=[];
      const trace=(nodes:StructureNode[],items:ContentItem[],path:string[])=>nodes.forEach((node,index)=>{
        const item=items[index],after=[...path,item.id];
        if(node.originalPath && n.originalPath!.every((id,i)=>node.originalPath![i]===id))mappings.push({before:node.originalPath.slice(n.originalPath!.length),after});
        if(node.children && 'definitionId' in item){const child=lane.definitions.find(d=>d.id===item.definitionId)!;if(child.kind!=='pattern')trace(node.children,child.children,after);}
      });
      trace(n.children!,def.children,[]);pathRules.set(original.id,mappings);
    }
    return contentReference(n, def.id);
  });
  const children=visit(draft.roots).map(i=>keepIds?i:{...i,id:newClipId()});
  const placements: NonNullable<Clip['transposePlacements']> = [];
  const occurrences: {from:OccurrenceTarget;to:OccurrenceTarget}[]=[];
  const previewPaths: {before:string[];after:string[]}[]=[];
  const collect = (nodes:StructureNode[],items:ContentItem[],path:string[],previewPath:string[]=[]) => nodes.forEach((n,i)=>{
    const item=items[i], nextPath=[...path,item.id], before=[...previewPath,n.id];
    previewPaths.push({before,after:nextPath});
    if(n.originalPath)occurrences.push({from:{laneId:draft.laneId,clipId:draft.clipId,pass:n.originalPass??draft.pass,path:n.originalPath},to:{laneId:draft.laneId,clipId:draft.clipId,pass:0,path:nextPath}});
    if(n.placement && 'definitionId' in item) placements.push({path:nextPath,plan:copy(n.placement), ...(n.loopPlan && {loopPlan:copy(n.loopPlan)})});
    if(n.children && 'definitionId' in item){const def=lane.definitions.find(d=>d.id===item.definitionId)!;if(def.kind!=='pattern')collect(n.children,def.children,nextPath,before);}
  });
  collect(draft.roots,children,[]);
  return {lane,children,shared,placements,pathRules,occurrences,previewPaths};
}

/** Scope eligibility is independent of clip-growth/collision validation. */
export function structureDefinitionChanges(draft: StructureDraft): { definitions: Definition[]; localOnly: boolean; issue?: string } {
  if (isExpandedStructure(draft) || draft.commands.slice(0,draft.cursor).some(c => c.kind === 'vary')) return { definitions: [], localOnly: true };
  try {
    const { lane } = materialize(draft, 'all', true);
    const definitions = draft.basis.definitions.filter(before => draft.emptied.includes(before.id) || !equalContent(lane.definitions.find(d => d.id === before.id), before));
    return { definitions, localOnly: !definitions.length };
  } catch (error) { return { definitions: [], localOnly: true, issue: error instanceof Error ? error.message : String(error) }; }
}
const scaled = (value: number, before: number, after: number) => Number((BigInt(value)*BigInt(after)+BigInt(Math.floor(before/2)))/BigInt(before));
/** The timeline preview and local commit must use the same partial-pass geometry. */
export function structurePassWindow(original:Clip,before:number,after:number,pass:number) {
  if (!Number.isSafeInteger(pass)||pass<0||before<=0) fail('Invalid repeat pass.');
    const start=Math.max(original.start,original.start-original.offset+pass*before);
    const end=Math.min(original.start+original.length,original.start-original.offset+(pass+1)*before);
    if (end<=start) fail('That repeat pass no longer exists.');
    const offset=(original.offset+start-original.start)%before;
    const newOffset=after>before ? scaled(offset,before,after) : offset;
    const length=after>before ? scaled(offset+end-start,before,after)-newOffset : end-start;
    const growth=length-(end-start);
  return {start,end,newOffset,length,growth};
}
export function structureDisplayGeometry(original:Clip,before:number,after:number,pass:number) {
  if(original.mode==='once')return {length:after>before?Math.max(original.length,after-original.offset):original.length, left:(_pass:number)=>-original.offset};
  // A trim may hide the edited pass; keep rendering the remaining window.
  // Saving still rejects that missing occurrence until the trim is undone.
  if((pass+1)*before<=original.offset||pass*before>=original.offset+original.length)return {length:original.length,left:(index:number)=>index*before-original.offset};
  const window=structurePassWindow(original,before,after,pass);
  return {length:original.length+window.growth,left:(index:number)=>index===pass?window.start-original.start-window.newOffset:index*before-original.offset+(index>pass?window.growth:0)};
}
export function prepareStructure(model: ClipArrangement, draft: StructureDraft, scope: 'local'|'all', timings: LaneTiming): { model: ClipArrangement; shared: boolean; occurrences: {from:OccurrenceTarget;to:OccurrenceTarget}[]; previewPaths: {before:string[];after:string[]}[] } {
  const origins = new Map<string, string>();
  if(isExpandedStructure(draft)&&scope==='all')fail('Expanding repetitions changes only this clip. Definitions remain linked.');
  const current = currentStructureDraft(model, draft);
  if (!current) throw new ClipError('conflict','The track changed. Discard this structure draft and reopen it.');
  draft = current;
  // A loop owned by a child repeats only the tail of its clip. Keep adjacent passes
  // on the original definitions before applying changes to the selected container.
  if (scope === 'local' && draft.editorTarget?.loopIteration !== undefined) {
    const basis = copy(draft.basis);
    const selected = isolatePass(basis, basis.clips.find(c => c.id === draft.clipId)!, draft.editorTarget, timings[basis.id], newClipId, origins);
    const roots = copy(draft.roots);
    for (const placement of selected.transposePlacements ?? []) {
      if (placement.loopPlan) {
        let nodes = roots;
        for (const id of placement.path) {
          const node = nodes.find(n => n.id === id);
          if (!node) break;
          if (id === placement.path[placement.path.length - 1]) node.loopPlan = placement.loopPlan;
          nodes = node.children ?? [];
        }
      }
    }
    draft = { ...draft, basis, roots };
  }
  const timed=draft.commands.slice(0,draft.cursor).some(c=>c.kind==='repeat'||c.kind==='duplicate'||c.kind==='timed'||c.kind==='resizeRest'||('target' in c&&c.target.ticks!==undefined));
  const materialized=materialize(draft,scope); const lane=materialized.lane, shared=materialized.shared||draft.emptied.length>0; let children=materialized.children;
  if(scope==='all' && draft.emptied.length){
    const removed=new Set(draft.emptied);
    const inspect=(nodes:StructureNode[])=>{for(const node of nodes){
      if(node.definition && removed.has(node.definition.id)) {
        const original=draft.basis.definitions.find(d=>d.id===node.definition!.id);
        const currentChildren = node.children?.map(child => child.definition
          ? contentReference(child, child.definition.id)
          : {id: child.id, restTicks: child.restTicks});
        if(!original||original.kind==='pattern'||!equalContent(currentChildren, original.children)) fail('Different occurrences require incompatible structures. Apply to this occurrence only.');
      }
      if(node.children)inspect(node.children);
    }};
    inspect(draft.roots);
    let grew=true;
    while(grew){grew=false;for(const d of lane.definitions) if(d.kind!=='pattern'&&!removed.has(d.id)&&d.children.every(i=>'definitionId' in i&&removed.has(i.definitionId))){removed.add(d.id);grew=true;}}
    const retain=(items:ContentItem[])=>items.filter(i=>!('definitionId' in i)||!removed.has(i.definitionId));
    lane.definitions=lane.definitions.map(d=>d.kind==='pattern'||removed.has(d.id)||retain(d.children).length===d.children.length?d:{...d,revision:d.revision+1,children:retain(d.children)});
    lane.clips=lane.clips.map(c=>({...c,children:retain(c.children)}));
    children=retain(children);
  }
  if(scope==='all') for(const candidate of lane.clips) {
    if(candidate.id===draft.clipId || !candidate.transposePlacements)continue;
    const oldClip=draft.basis.clips.find(c=>c.id===candidate.id)!;
    const remapped: NonNullable<Clip['transposePlacements']>=[];
    for(const placement of candidate.transposePlacements){
      let items=oldClip.children,targets=[placement.path];
      for(let depth=0;depth<placement.path.length;depth++){
        const item=items.find(i=>i.id===placement.path[depth]);
        if(!item || !('definitionId' in item))fail('Cannot remap transposition placement.');
        const def=draft.basis.definitions.find(d=>d.id===(item as {definitionId:string}).definitionId)!;
        const rules=materialized.pathRules.get(def.id),suffix=placement.path.slice(depth+1);
        if(rules && suffix.length){
          const exact=rules.filter(r=>JSON.stringify(r.before)===JSON.stringify(suffix));
          const matches=exact.length?exact:rules.filter(r=>suffix.every((id,i)=>r.before[i]===id));
          const shortest=matches.filter(r=>!matches.some(other=>other!==r&&other.after.length<r.after.length&&other.after.every((id,i)=>r.after[i]===id)));
          targets=shortest.map(r=>[...placement.path.slice(0,depth+1),...r.after]);break;
        }
        items=def.kind==='pattern'?[]:def.children;
      }
      for (const path of targets) {
        const existing = remapped.find(p => equalContent(p.path,path));
        if (!existing) remapped.push({...copy(placement), path});
        else {
          existing.plan = sumPlans([existing.plan, placement.plan]);
          if (placement.loopPlan) existing.loopPlan = existing.loopPlan ? sumPlans([existing.loopPlan, placement.loopPlan]) : copy(placement.loopPlan);
        }
      }
    }
    candidate.transposePlacements=remapped;
  }
  if(timed&&scope==='all') {
    const expected=materialize(draft,'local',true);
    const beforeLeaves=resolveContent(expected.lane,expected.children,timings[lane.id]);
    const afterLeaves=resolveContent(lane,children,timings[lane.id]);
    if(beforeLeaves.some((leaf,index)=>leaf.definition&&afterLeaves[index]?.start!==leaf.start))fail('Linked resizing would move other content. Make room or save only this occurrence.');

    const keepPositions=(old:ContentItem[],items:ContentItem[]):ContentItem[]=>{
      if(!equalContent(old, items)||old.every(item=>contentLength(draft.basis,[item],timings[lane.id])===contentLength(lane,[item],timings[lane.id])))return items;
      const timing=timings[lane.id];let at=0;
      let result:StructureNode[]=[{id:newClipId(),restTicks:contentLength(draft.basis,old,timing)}];
      for(const item of old){if('definitionId' in item)result=placeAt(result,expand(lane,[item]),at,timing);at+=contentLength(draft.basis,[item],timing);}
      return result.map(n=>n.definition?contentReference(n, n.definition.id):{id:n.id,restTicks:n.restTicks!});
    };
    for(const kind of ['group','supergroup'])for(const def of lane.definitions){const old=draft.basis.definitions.find(d=>d.id===def.id);if(def.kind===kind&&def.kind!=='pattern'&&old&&old.kind!=='pattern')def.children=keepPositions(old.children,def.children);}
    for(const candidate of lane.clips)if(candidate.id!==draft.clipId){const old=draft.basis.clips.find(c=>c.id===candidate.id)!;candidate.children=keepPositions(old.children,candidate.children);}
    for(const candidate of lane.clips){const old=draft.basis.clips.find(c=>c.id===candidate.id)!;const before=contentLength(draft.basis,old.children,timings[lane.id]),after=contentLength(lane,candidate.id===draft.clipId?children:candidate.children,timings[lane.id]);if(old.mode==='loop'&&after!==before&&old.offset+old.length>before)fail('Resizing would change another loop repetition. Apply to this occurrence only.');}
  }
  const original=draft.basis.clips.find(c=>c.id===draft.clipId)!;
  const clip=lane.clips.find(c=>c.id===draft.clipId)!;
  const timing=timings[lane.id], before=contentLength(draft.basis,original.children,timing);
  const after=children.length ? contentLength(lane,children,timing) : 0;
  if (original.transposePlacements || materialized.placements.length) clip.transposePlacements=materialized.placements;
  const lastCommand = draft.commands[draft.cursor-1];
  if (lastCommand?.kind === 'repeat' && lastCommand.compactCount) {
    Object.assign(clip, structureClip(draft, timings), {children});
  } else if(isExpandedStructure(draft)) {
    Object.assign(clip,structureClip(draft,timings),{children,...(original.transposePlacements||materialized.placements.length?{transposePlacements:materialized.placements}:{})});
    if(after>draft.expanded!.contentTicks)clip.length=Math.max(clip.length,after-clip.offset);
  } else if (scope==='local' && clip.mode==='loop') {
    const {start,end,newOffset,length,growth}=structurePassWindow(original,before,after,draft.pass);
    const fresh=(items:ContentItem[])=>items.map(i=>({...i,id:newClipId()}));
    const pieces: Clip[] = [
      ...(start>original.start?[{...remapPlacementChildren(copy(original),fresh(original.children)),id:newClipId(),length:start-original.start}]:[]),
      ...(after?[{...clip,start,length,offset:newOffset,placementCount:undefined,mode:'once' as const,children,...(model.version>=3?{repeatIndexBase:(original.repeatIndexBase??0)+draft.pass}:{})}]:[]),
      ...(end<original.start+original.length?[{...remapPlacementChildren(copy(original),fresh(original.children)),id:newClipId(),start:end+(timed?0:growth),length:original.start+original.length-end,offset:original.offset+end-original.start}]:[])];
    if (original.placementCount !== undefined && pieces.length > 1) {
      const windowGroupId = original.windowGroupId ?? newClipId();
      for (const piece of pieces) piece.windowGroupId = windowGroupId;
    }
    for (const piece of pieces) origins.set(piece.id, clip.id);
    lane.clips.splice(lane.clips.indexOf(clip), 1, ...pieces);
  } else {
    clip.children=children;
    for (const candidate of lane.clips) {
      if (!candidate.children.length) continue;
      const old=draft.basis.clips.find(c=>c.id===candidate.id)!;
      const oldDuration=contentLength(draft.basis,old.children,timing), duration=contentLength(lane,candidate.children,timing);
      if (duration<=oldDuration) continue;
      if (candidate.mode==='loop') {
        candidate.offset=scaled(old.offset,oldDuration,duration);
        candidate.length=scaled(old.offset+old.length,oldDuration,duration)-candidate.offset;
      } else candidate.length=Math.max(old.length,duration-old.offset);
    }
  }
  if (draft.commands[draft.cursor-1]?.kind === 'repeat' && (draft.commands[draft.cursor-1] as {count?: number|'fill'}).count === 'fill') clip.length = original.length;
  if(draft.commands.slice(0,draft.cursor).some(c=>c.kind==='duplicate'))clip.length=Math.max(clip.length,structureClip(draft,timings).length);
  // A musical local save can split the source loop while resolving a conflict.
  // These session-only IDs retain which following windows came from that source.
  const selectedGrowth = Math.max(0, (lane.clips.find(c=>c.id===draft.clipId)?.length ?? original.length) - original.length);
  if (!timed && original.mode==='once' && selectedGrowth) for (const following of lane.clips) {
    if(draft.followingPassClipIds?.includes(following.id)) following.start += selectedGrowth;
  }
  lane.clips=lane.clips.filter(c=>c.children.length);
  const sorted=[...lane.clips].sort((a,b)=>a.start-b.start);
  for(let i=1;i<sorted.length;i++) if(sorted[i].start<sorted[i-1].start+sorted[i-1].length) throw new ClipError('collision',`Growth overlaps “${sorted[i-1].name}” and “${sorted[i].name}”. Make room before saving.`);
  const next:ClipArrangement={...copy(model),version:structureVersion(model, draft, timed),revision:model.revision+1,lanes:model.lanes.map(l=>l.id===lane.id?lane:copy(l)),end:Math.max(model.end,...lane.clips.map(c=>c.start+c.length))};
  reconcileClipGroups(model, next, origins, timings);
  validateArrangement(next,timings);
  return {model:next,shared,occurrences:materialized.occurrences,previewPaths:materialized.previewPaths};
}
/** Preview uses a private lane; it never enters authored state or audio configuration. */
export function structurePreview(model:ClipArrangement,draft:StructureDraft,timings:LaneTiming={}):ClipArrangement {
  draft = currentStructureDraft(model, draft) ?? draft;
  const timed=draft.commands.slice(0,draft.cursor).some(c=>c.kind==='repeat'||c.kind==='duplicate'||c.kind==='timed'||c.kind==='resizeRest'||('target' in c&&c.target.ticks!==undefined));
  const linkedMuteOnly = draft.editIntent?.scope === 'all' && onlyMuteChanges(draft);
  const {lane,children,placements}=materialize(draft,linkedMuteOnly ? 'all' : 'local',true);
  const original=structureClip(draft,timings);
  const before=isExpandedStructure(draft)?draft.expanded!.contentTicks:contentLength(draft.basis,original.children,timings[lane.id]),after=contentLength(lane,children,timings[lane.id]);
  const growth=original.mode==='once'&&after>before?Math.max(0,after-original.offset-original.length):0;
  lane.clips=lane.clips.map(c=>c.id===draft.clipId?{...c,...(isExpandedStructure(draft)||original.placementCount?original:{}),children,...(c.transposePlacements||placements.length?{transposePlacements:placements}:{})}:draft.followingPassClipIds?.includes(c.id)?{...c,start:c.start+growth}:c);
  return {...model,version:structureVersion(model, draft, timed),lanes:model.lanes.map(l=>l.id===lane.id?lane:l)};
}
