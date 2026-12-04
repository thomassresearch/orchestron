import { CLIP_LIMITS, ClipError, contentLength, occurrenceLoop, occurrenceLoopOwner, resolveContent, sourcePassAt, validateArrangement, type Clip, type ClipArrangement, type ClipLane, type LaneTiming, type PatternTiming } from './model';
import { offsetAt, TRANSPOSE_LIMITS } from './transposition';

export function placementCount(lane: ClipLane, clip: Clip, timing?: PatternTiming) {
  if (clip.placementCount !== undefined) return clip.placementCount;
  const duration = contentLength(lane, clip.children, timing);
  const tail = occurrenceLoop(lane, clip, timing);
  return clip.mode === 'loop' || tail ? sourcePassAt(clip.offset + clip.length - 1, duration, tail?.start ?? 0) + 1 : 1;
}

/** Contiguous cuts with a shared source origin retain the same hidden placements. */
export function placementPeers(lane: ClipLane, clip: Clip) {
  if (!clip.continuityId) return [clip];
  return lane.clips.filter(peer => peer.continuityId === clip.continuityId && peer.mode === clip.mode &&
    peer.start - peer.offset === clip.start - clip.offset && peer.repeatIndexBase === clip.repeatIndexBase &&
    peer.children.length === clip.children.length && peer.children.every((item, i) => {
      const other = clip.children[i];
      return 'definitionId' in item ? 'definitionId' in other && item.definitionId === other.definitionId && item.mode === other.mode
        : 'restTicks' in other && item.restTicks === other.restTicks;
    }));
}

export function retainedPlacementCount(lane: ClipLane, clip: Clip, timing?: PatternTiming) {
  return clip.placementCount ?? Math.max(...placementPeers(lane, clip).map(peer => placementCount(lane, peer, timing)));
}

/** New copies of a legacy source retain the placements available when it was copied. */
export function freezeCopiedPlacements(lane: ClipLane, copies: Clip[], timing?: PatternTiming) {
  if (lane.cycleTicks !== null) return;
  const copiedLane = {...lane, clips:copies};
  for (const clip of copies) {
    if (clip.mode === 'loop' || occurrenceLoopOwner(lane,clip)) clip.placementCount ??= retainedPlacementCount(copiedLane,clip,timing);
  }
}

/** Expand a bounded source interval only. The ordinary tree editors then address physical siblings. */
export function expandPlacementWindow(lane: ClipLane, clip: Clip, timing: PatternTiming | undefined, first: number, last: number, id: () => string) {
  const tail = occurrenceLoop(lane, clip, timing);
  const duration = contentLength(lane, clip.children, timing);
  const period = duration - (tail?.start ?? 0);
  const repeated = tail ? [tail.item] : clip.children;
  const prefix = first === 0 && tail ? clip.children.slice(0, -1) : [];
  const count = last - first + 1;
  const repeatedIds = new Set(repeated.map(item => item.id));
  const repeatedPlans = clip.transposePlacements?.filter(p => repeatedIds.has(p.path[0])).length ?? 0;
  const planCount = (clip.transposePlacements?.length ?? 0) + (count - 1) * repeatedPlans;
  if (tail && tail.path.length !== 1 || count < 1 || count * repeated.length + prefix.length > CLIP_LIMITS.children ||
      planCount > TRANSPOSE_LIMITS.placements ||
      count * resolveContent(lane, repeated, timing).length + resolveContent(lane, prefix, timing).length > CLIP_LIMITS.leaves) {
    throw new ClipError('limit', 'Keep this sequence compact.');
  }
  const children = [...prefix];
  const placements = (clip.transposePlacements ?? []).filter(p => prefix.some(item => item.id === p.path[0]));
  for (let pass = first; pass <= last; pass++) for (const item of repeated) {
    const next = { ...item, id: pass === 0 ? item.id : id() };
    if ('definitionId' in next) {
      delete next.mode;
      next.repeatIndex ??= (clip.repeatIndexBase ?? 0) + (tail ? 0 : pass);
    }
    children.push(next);
    for (const entry of clip.transposePlacements ?? []) {
      if (entry.path[0] !== item.id) continue;
      placements.push({...entry, path:[next.id, ...entry.path.slice(1)],
        ...(entry.loopPlan && {loopPlan:{base:offsetAt(entry.loopPlan,tail ? pass : 0),repetitions:[]}})});
    }
  }
  const offset = clip.offset - (first ? first * period + (tail?.start ?? 0) : 0);
  const result: Clip = { ...clip, offset, mode: 'once', children };
  delete result.placementCount;
  if (clip.transposePlacements) result.transposePlacements = placements;
  return result;
}

const views = new WeakMap<ClipArrangement, {timing: string; view: ClipArrangement}>();
const originals = new WeakMap<ClipArrangement, ClipArrangement>();
export function placementBasis(model: ClipArrangement) { return originals.get(model) ?? model; }

/** Reading an old song never writes to it. Keep source IDs stable across editor refreshes. */
export function placementView(model: ClipArrangement, timings: LaneTiming): ClipArrangement {
  const timingKey = JSON.stringify(timings);
  const cached = views.get(model);
  if (cached?.timing === timingKey) return cached.view;
  const grouped = new Set(model.clipGroups?.flatMap(g => g.memberIds));
  // Ordinary placements need no conversion. In particular, skip walking notes or
  // allocating a fresh global ID set on transport and editor refreshes.
  const needsView = (lane: ClipLane, clip: Clip) => !!occurrenceLoopOwner(lane, clip) ||
    (clip.mode === 'loop' && lane.cycleTicks === null && (grouped.has(clip.id) || clip.placementCount !== undefined && clip.placementCount <= CLIP_LIMITS.children));
  if (!model.lanes.some(lane => lane.clips.some(clip => needsView(lane,clip)))) return model;
  const used = new Set<string>();
  for (const lane of model.lanes) {
    used.add(lane.id);
    for (const d of lane.definitions) { used.add(d.id); if (d.kind !== 'pattern') for (const i of d.children) used.add(i.id); }
    for (const c of lane.clips) { used.add(c.id); for (const i of c.children) used.add(i.id); }
    for (const p of lane.transposeProfiles ?? []) used.add(p.id);
  }
  for (const g of model.clipGroups ?? []) used.add(g.id);
  let serial = 0;
  const id = () => {
    let value: string;
    do { value = 'placement-' + (++serial).toString(36); } while (used.has(value));
    used.add(value);
    return value;
  };
  let changed = false, compact = false;
  let sparePlans = TRANSPOSE_LIMITS.totalPlacements - model.lanes.reduce((total,l) =>
    total + l.clips.reduce((n,c) => n + (c.transposePlacements?.length ?? 0), 0), 0);
  const lanes = model.lanes.map(lane => {
    let laneChanged = false;
    if (!lane.clips.some(clip => needsView(lane, clip))) return lane;
    const leaves = (items: Clip['children']) => resolveContent(lane,items,timings[lane.id]).length;
    let spareLeaves = CLIP_LIMITS.leaves - lane.clips.reduce((sum,c) => sum + leaves(c.children), 0);
    const clips = lane.clips.map(clip => {
      const timing = timings[lane.id], tail = occurrenceLoop(lane, clip, timing);
      if (!needsView(lane,clip)) return clip;
      const count = retainedPlacementCount(lane,clip,timing);
      // Seamless cuts share a source on both sides of their boundary.
      const extraLeaves = (count - 1) * leaves(tail ? [tail.item] : clip.children);
      const extraPlans = (count - 1) * (clip.transposePlacements?.filter(p => !tail || p.path[0] === tail.item.id).length ?? 0);
      if (!clip.continuityId && (!tail || tail.path.length === 1) && count <= CLIP_LIMITS.children && extraLeaves <= spareLeaves && extraPlans <= sparePlans) {
        try {
          const result = expandPlacementWindow(lane, clip, timing, 0, count - 1, id);
          if (!occurrenceLoop(lane, result, timing)) {
            laneChanged = true;
            spareLeaves -= extraLeaves;
            sparePlans -= extraPlans;
            return result;
          }
        } catch (error) { if (!(error instanceof ClipError && error.code === 'limit')) throw error; }
      }
      compact = true;
      if (clip.placementCount !== undefined) return clip;
      laneChanged = true;
      return { ...clip, placementCount: count };
    });
    changed ||= laneChanged;
    return laneChanged ? { ...lane, clips } : lane;
  });
  let view: ClipArrangement = model;
  if (changed) {
    view = { ...model, lanes, version: compact && model.version < 10 ? 10 : Math.max(model.version, 4) as ClipArrangement['version'] };
    try { validateArrangement(view, timings); }
    catch {
      validateArrangement(model, timings);
      // Duplicating sparse pitch plans across many small clips may exceed the global budget.
      // The counted representation retains those plans exactly once.
      view = { ...model, version: model.version > 10 ? model.version : 10, lanes: model.lanes.map(lane => ({...lane, clips: lane.clips.map(c =>
        needsView(lane,c) ? {...c,placementCount:retainedPlacementCount(lane,c,timings[lane.id])} : c)})) };
    }
    if (view.version >= 10) validateArrangement(view, timings);
    originals.set(view, model);
  }
  if (view !== model) views.set(model, {timing: timingKey, view});
  return view;
}
