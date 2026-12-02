import { reconcileClipGroups } from './clipGroups';
import { CLIP_LIMITS, ClipError, contentLength, newClipId, occurrenceLoop, validateArrangement, type Clip, type ClipArrangement, type ClipLane, type ContentItem, type LaneTiming } from './model';
import { retainedPlacementCount } from './finitePlacements';
import { offsetAt, sumPlans, TRANSPOSE_LIMITS } from './transposition';
import { logicalRepeatIndex, transposeContributions } from './transposeModel';
import { freshClip } from './operations';
import { applyStructure, beginStructure, prepareStructure, type StructureCommand } from './structure';

type RangeCommand = Extract<StructureCommand, {kind:'groupRepetitions'|'varyRepetitions'}>;

function splitPlacementRange(model: ClipArrangement, lane: ClipLane, original: Clip, start: number, end: number, timings: LaneTiming) {
  const group = original.windowGroupId ?? newClipId();
  const count = retainedPlacementCount(lane, original, timings[lane.id]);
  const parts: Clip[] = [];
  function part(offset: number, length: number, keepPaths: boolean): Clip {
    const source = keepPaths ? original : freshClip(original, newClipId);
    return {
      ...source,
      id: offset === 0 ? original.id : newClipId(),
      start: original.start + offset,
      offset: original.offset + offset,
      length,
      placementCount: count,
      windowGroupId: group,
      continuityId: original.continuityId
    };
  }
  if (start > 0) parts.push(part(0, start, false));
  const selected = part(start, end - start, true);
  parts.push(selected);
  if (end < original.length) parts.push(part(end, original.length - end, false));

  const clips = lane.clips.flatMap(c => c === original ? parts : [c]);
  const next: ClipArrangement = {...model, version: 10, lanes: model.lanes.map(l => l === lane ? {...lane, clips} : l)};
  reconcileClipGroups(model, next, new Map(parts.map(c => [c.id, original.id])), timings);
  return {next, selected};
}

/** A legacy nested occurrence can repeat a suffix of a shared group. Split only at
 * the requested boundaries so every untouched use retains its original ancestry. */
export function editTailPlacementRange(model: ClipArrangement, laneId: string, clipId: string, command: RangeCommand, timings: LaneTiming) {
  const lane = model.lanes.find(l => l.id === laneId)!;
  const original = lane.clips.find(c => c.id === clipId)!;
  const timing = timings[laneId], tail = occurrenceLoop(lane, original, timing);
  const { first, last } = command.range;
  if (!tail || first.id !== tail.item.id || last.id !== tail.item.id || first.pass < 0 || last.pass < first.pass ||
      last.pass >= (original.placementCount ?? Infinity)) throw new ClipError('missing','Select visible placements of the same phrase.');
  const duration = contentLength(lane,[tail.item],timing);
  if (tail.start + (first.pass+1)*duration <= original.offset ||
      tail.start + last.pass*duration >= original.offset+original.length) throw new ClipError('missing','The selected placements are outside the clip.');
  const start = Math.max(0, tail.start + first.pass * duration - original.offset);
  const end = Math.min(original.length, tail.start + (last.pass + 1) * duration - original.offset);
  if (start >= end) throw new ClipError('missing','The selection is outside the clip.');
  const {next, selected} = splitPlacementRange(model, lane, original, start, end, timings);
  let action: StructureCommand;
  if (command.kind === 'varyRepetitions') {
    action = {kind:'vary',parent:tail.path.slice(0,-1),ids:[tail.item.id],suffix:command.suffix};
  } else {
    const count = last.pass - first.pass + 1;
    if (count > CLIP_LIMITS.children) throw new ClipError('limit','A group can contain up to 256 placements.');
    const inherited = transposeContributions(lane,original,tail.path.slice(0,-1)).map(c => ({
      base:offsetAt(c.plan,c.repeatIndex ?? original.repeatIndexBase ?? 0),repetitions:[]}));
    const index = logicalRepeatIndex(lane,original,tail.path,0);
    const children: ContentItem[] = [];
    const placements: NonNullable<Clip['transposePlacements']> = [];
    const entries = original.transposePlacements?.filter(e => tail.path.every((p,i) => e.path[i]===p)) ?? [];
    const addInherited = inherited.length > 0 && !entries.some(e=>e.path.length===tail.path.length);
    if (count * (entries.length + Number(addInherited)) > TRANSPOSE_LIMITS.placements) throw new ClipError('limit','The selected pitch plans exceed clip capacity.');
    for (let pass=first.pass; pass<=last.pass; pass++) {
      const child = {...tail.item,id:newClipId(),repeatIndex:index};
      delete child.mode;
      children.push(child);
      for (const entry of entries) {
        const plan = entry.path.length===tail.path.length && inherited.length ? sumPlans([...inherited, entry.plan]) : entry.plan;
        placements.push({...entry,plan,path:[child.id,...entry.path.slice(tail.path.length)],
          ...(entry.loopPlan && {loopPlan:{base:offsetAt(entry.loopPlan,pass),repetitions:[]}})});
      }
      if (addInherited) placements.push({path:[child.id],plan:sumPlans(inherited)});
    }
    Object.assign(selected, {mode:'once', children, offset:original.offset+start-tail.start-first.pass*duration, transposePlacements:placements});
    delete selected.placementCount;
    action = {kind:'group',parent:[],ids:children.map(n=>n.id),name:command.name,level:command.level};
  }
  const draft = applyStructure(beginStructure(next,laneId,selected.id,0),action,timings,next);
  return prepareStructure(next,draft,'local',timings).model;
}

/** Keep the unselected prefix and suffix compact when editing distant placements. */
export function editLargePlacementRange(model: ClipArrangement, laneId: string, clipId: string, command: RangeCommand, timings: LaneTiming) {
  const lane = model.lanes.find(l => l.id === laneId)!;
  const original = lane.clips.find(c => c.id === clipId)!;
  const duration = contentLength(lane, original.children, timings[laneId]);
  const fromPass = command.range.first.pass, toPass = command.range.last.pass;
  const count = original.placementCount ?? Math.ceil((original.offset + original.length) / duration);
  if (original.mode !== 'loop' || fromPass < Math.floor(original.offset / duration) || toPass < fromPass ||
      toPass >= Math.min(count,Math.ceil((original.offset+original.length)/duration))) {
    throw new ClipError('missing', 'The placement range changed. Select it again.');
  }
  const first = Math.max(0, fromPass * duration - original.offset);
  const end = Math.min(original.length, (toPass + 1) * duration - original.offset);
  if (first >= end) throw new ClipError('missing', 'The placement range is outside the clip.');
  const {next, selected} = splitPlacementRange(model, lane, original, first, end, timings);

  // Varying whole passes needs one definition map regardless of the length of the selection.
  const whole = command.range.first.id === original.children[0].id && command.range.last.id === original.children[original.children.length-1].id;
  if (whole && command.kind === 'varyRepetitions') {
    const passCount = toPass-fromPass+1;
    const offset = selected.offset - fromPass*duration;
    const base = (original.repeatIndexBase ?? 0) + fromPass;
    const one: Clip = {...selected, mode:'once', offset, length:Math.min(selected.length,duration-offset), repeatIndexBase:base};
    delete one.placementCount;
    const single = {...next,lanes:next.lanes.map(l=>l.id!==laneId?l:{...l,clips:l.clips.map(c=>c===selected?one:c)})};
    const draft = applyStructure(beginStructure(single,laneId,selected.id,0),{kind:'vary',parent:[],ids:one.children.map(n=>n.id),suffix:command.suffix},timings);
    const result = prepareStructure(single,draft,'local',timings).model;
    Object.assign(result.lanes.find(l=>l.id===laneId)!.clips.find(c=>c.id===selected.id)!, {mode:'loop',placementCount:passCount,length:selected.length});
    validateArrangement(result,timings);
    return result;
  }
  const draft = applyStructure(beginStructure(next,laneId,selected.id,fromPass),command,timings,next);
  return prepareStructure(next,draft,'local',timings).model;
}

export function needsBoundedRange(clip: Clip, duration: number) {
  return clip.mode === 'loop' && Math.min(clip.placementCount ?? Infinity, Math.ceil((clip.offset + clip.length) / duration)) * clip.children.length > CLIP_LIMITS.children;
}
