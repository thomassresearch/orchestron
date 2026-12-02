import { CLIP_LIMITS, ClipError, newClipId, occurrenceLoop, sourcePassAt, type Clip, type ClipLane, type LaneTiming } from './model';
import { nodeTicks, placeAt } from './timedStructure';
import type { StructureNode } from './structure';

/** Find the first occupied sibling at every enclosing level, in clip-source ticks. */
export function repeatSpace(roots: StructureNode[], parent: string[], ids: string[], clip: Clip, lane: ClipLane, timing: LaneTiming[string], pass = 0, iteration?: number) {
  let items = roots;
  const sourceTicks = roots.reduce((sum, item) => sum + nodeTicks(item, timing), 0);
  const tail = occurrenceLoop(lane,clip,timing);
  const period = sourceTicks - (tail?.start ?? 0);
  const sourcePass = tail ? iteration ?? 0 : pass;
  let origin = clip.mode === 'loop' || tail ? sourcePass * period : 0;
  const neighbor = lane.clips.filter(other => other.start > clip.start).reduce((end, other) => Math.min(end, other.start), lane.cycleTicks ?? CLIP_LIMITS.ticks);
  const windowLimit = clip.offset + neighbor - clip.start;
  let occupied = Infinity;
  const passes = clip.placementCount ?? sourcePassAt(clip.offset + clip.length - 1, sourceTicks, tail?.start ?? 0) + 1;
  if ((tail || clip.mode === 'loop') && sourcePass + 1 < passes) {
    occupied = origin + sourceTicks;
    for (const item of tail ? [] : roots) {
      if (item.definition) break;
      occupied += nodeTicks(item, timing);
    }
  }
  function locate(selected: string[]) {
    const start = items.findIndex(item => item.id === selected[0]);
    if (start < 0 || !selected.length || !selected.every((id, i) => items[start + i]?.id === id)) {
      throw new ClipError('missing', 'Select consecutive placements in one container.');
    }
    const chosen = items.slice(start, start + selected.length);
    const ticks = (nodes: StructureNode[]) => nodes.reduce((sum, n) => sum + nodeTicks(n, timing), 0);
    const at = origin + ticks(items.slice(0, start));
    const duration = ticks(chosen);
    let next = at + duration;
    for (const item of items.slice(start + selected.length)) {
      if (item.definition) { occupied = Math.min(occupied, next); break; }
      next += nodeTicks(item, timing);
    }
    return { at, chosen, duration };
  }
  for (const id of parent) {
    const { at, chosen } = locate([id]);
    origin = at;
    if (!chosen[0].children) throw new ClipError('missing', 'The enclosing group changed.');
    items = chosen[0].children;
  }
  const { at, chosen, duration } = locate(ids);
  if (!chosen.some(n => n.definition)) throw new ClipError('invalid', 'Select musical content to repeat.');
  const windowEnd = clip.offset + clip.length;
  const boundary = Math.min(occupied, windowLimit);
  const fillCount = Math.max(1, Math.min(Math.floor((occupied - at) / duration), Math.ceil((Math.min(windowEnd, windowLimit) - at) / duration)));
  return { items, chosen, duration, end: at + duration - origin, maximum: Math.max(1, Math.floor((boundary - at) / duration)), fillCount, windowEnd };
}

export function repeatNodes(space: ReturnType<typeof repeatSpace>, count: number, timing: LaneTiming[string]) {
  if (!Number.isSafeInteger(count) || count < 1) throw new ClipError('invalid', 'Enter a positive total placement count.');

  if (count === 1) return;
  const leaves = (nodes: StructureNode[]): number => nodes.reduce((n, item) => n + (item.children ? leaves(item.children) : 1), 0);
  if (space.chosen.length * count > CLIP_LIMITS.children || leaves(space.chosen) * count > CLIP_LIMITS.leaves) {
    throw new ClipError('limit', 'The selected phrase exceeds the container capacity.');
  }
  const additions: StructureNode[] = [];
  for (let i = 1; i < count; i++) for (const node of space.chosen) {
    const added = structuredClone(node);
    added.id = newClipId();
    delete added.mode;
    additions.push(added);
  }
  const row = placeAt(space.items, additions, space.end, timing);
  space.items.splice(0, space.items.length, ...row);
}
