import { freezeCopiedPlacements, placementCount, placementPeers, retainedPlacementCount } from './finitePlacements';
import { reconcileClipGroups, updateClipGroupVersion } from "./clipGroups";
import { contentFingerprint } from "./comparison";
import { ClipError, clipWindows, occurrenceLoop, patternDuration, contentLength, definitionMap, exactTick, newClipId, validateArrangement, type Clip, type ClipArrangement, type ClipLane, type ClipGroup, type ContentItem, type Definition, type DefinitionDraft, type LaneTiming, type OccurrenceTarget } from "./model";
import { offsetAt } from "./transposition";
import { remapPlacementChildren } from './transposeEdits';

type IdFactory = () => string;
const clone = <T>(value: T): T => structuredClone(value);
export function laneFor(model: ClipArrangement, id: string): ClipLane {
  const lane = model.lanes.find(l => l.id === id);
  if (!lane) throw new ClipError("missing", "The source lane no longer exists.");
  return lane;
}
export function clipFor(lane: ClipLane, id: string): Clip {
  const clip = lane.clips.find(c => c.id === id);
  if (!clip) throw new ClipError("missing", "The clip no longer exists.");
  return clip;
}
export function definitionAt(lane: ClipLane, target: OccurrenceTarget): Definition {
  let items = clipFor(lane, target.clipId).children;
  const defs = definitionMap(lane);
  let definition: Definition | undefined;
  for (const id of target.path) {
    const item = items.find(item => item.id === id);
    if (!item || !("definitionId" in item)) throw new ClipError("missing", "The selected occurrence no longer exists.");
    definition = defs.get(item.definitionId);
    if (!definition) throw new ClipError("missing", "The selected definition no longer exists.");
    items = definition.kind === "pattern" ? [] : definition.children;
  }
  if (!definition) throw new ClipError("missing", "Select a pattern, group or supergroup.");
  return definition;
}
/** Fresh single-pattern windows inherit a numbered pad title. Show its current definition name. */
export function clipDisplayName(lane: ClipLane, clip: Clip): string {
  const first = clip.children[0];
  if (clip.nameIsExplicit === true || !/^#\d+$/.test(clip.name) || clip.children.length !== 1 || !("definitionId" in first)) return clip.name;
  return lane.definitions.find(d => d.id === first.definitionId && d.kind === "pattern")?.name ?? clip.name;
}

export function occurrenceNames(lane: ClipLane, target: OccurrenceTarget): string[] {
  return target.path.map((_, index) => definitionAt(lane, { ...target, path: target.path.slice(0, index + 1) }).name);
}
export function beginDraft(model: ClipArrangement, target: OccurrenceTarget): DefinitionDraft {
  const definition = definitionAt(laneFor(model, target.laneId), target);
  return { target: clone(target), baseRevision: definition.revision, baseFingerprint: contentFingerprint(definition), definition: clone(definition) };
}
function finish(next: ClipArrangement, timings: LaneTiming): ClipArrangement {
  next.revision++;
  validateArrangement(next, timings);
  return next;
}
function keepPlacementCount(model: ClipArrangement, lane: ClipLane, clip: Clip, timing: LaneTiming[string]) {
  if (clip.placementCount === undefined && (clip.mode === 'loop' || occurrenceLoop(lane, clip, timing))) {
    const peers = placementPeers(lane, clip);
    const count = Math.max(...peers.map(c => placementCount(lane,c,timing)));
    for (const peer of peers) peer.placementCount ??= count;
    if (model.version < 10) model.version = 10;
  }
}
export function updateClip(model: ClipArrangement, laneId: string, clipId: string, patch: Partial<Omit<Clip, "id" | "children">>, timings: LaneTiming = {}): ClipArrangement {
  const next = clone(model), lane = laneFor(next, laneId), clip = clipFor(lane, clipId);
  if (patch.start !== undefined && Object.keys(patch).length === 1 && clip.windowGroupId) {
    const window = clipWindows(lane).find(w => w.clip.id === clipId);
    if (window) {
      const delta = patch.start - clip.start;
      for (const part of window.parts.slice(1)) part.start += delta;
      next.end = Math.max(next.end, window.end + delta);
    }
  }
  if (patch.length !== undefined || patch.offset !== undefined) keepPlacementCount(next, lane, clip, timings[laneId]);
  Object.assign(clip, patch);
  if (clip.windowGroupId && (patch.start !== undefined || patch.length !== undefined)) reconcileClipGroups(model, next, undefined, timings);
  next.end = Math.max(next.end, clip.start + clip.length);
  return finish(next, timings);
}
/** Called on a private lane. Fork shared ancestors and move their full-path offsets with them. */
export function writableOccurrence(lane: ClipLane, clip: Clip, target: OccurrenceTarget, forceCopy = false) {
  const path: string[] = [];
  let items = clip.children;
  // A lone root owns the legacy window mode. Inside a mixed window the last
  // branch can take over the unused time, unless an enclosing item owns it.
  let trailing = items.length > 1 || target.path.length === 1;
  for (let depth = 0; depth < target.path.length; depth++) {
    const item = items.find(i => i.id === target.path[depth]);
    if (!item || !("definitionId" in item)) throw new ClipError("missing", "The selected occurrence changed.");
    trailing &&= item === items[items.length - 1];
    path.push(item.id);
    if (depth === target.path.length - 1) {
      return { item, path, trailing };
    }
    trailing &&= item.mode !== "loop";
    let parent = lane.definitions.find(d => d.id === item.definitionId)!;
    if (parent.kind === "pattern") throw new ClipError("missing", "The selected container changed.");
    if (directLinks(lane, parent.id) > 1 || forceCopy) {
      const copy = { ...clone(parent), id: newClipId(), revision: 0, children: freshChildren(parent.children, newClipId) };
      const ids = new Map(parent.children.map((child, index) => [child.id, copy.children[index].id]));
      for (const placement of clip.transposePlacements ?? []) {
        if (placement.path.length > path.length && path.every((part, i) => placement.path[i] === part)) {
          placement.path[path.length] = ids.get(placement.path[path.length])!;
        }
      }
      target = { ...target, path: target.path.map((part, i) => i === depth + 1 ? ids.get(part)! : part) };
      item.definitionId = copy.id;
      lane.definitions.push(copy);
      parent = copy;
    } else parent.revision++;
    items = parent.children;
  }
  throw new ClipError("missing", "Select a pattern, group or supergroup.");
}

/** A mode belongs to this placement. Fork shared ancestors before editing a nested reference. */
export function setOccurrenceMode(model: ClipArrangement, target: OccurrenceTarget, mode: Clip["mode"], timings: LaneTiming) {
  const next = clone(model), lane = laneFor(next, target.laneId), clip = clipFor(lane, target.clipId);
  if (!target.path.length || !Number.isSafeInteger(target.pass) || target.pass < 0) {
    throw new ClipError("missing", "Select a pattern, group or supergroup.");
  }
  const timing = timings[lane.id];
  const cycle = contentLength(lane, clip.children, timing);
  const first = clip.mode === "loop" ? Math.floor(clip.offset / cycle) : 0;
  const last = clip.mode === "loop" ? Math.floor((clip.offset + clip.length - 1) / cycle) : 0;
  if (target.pass < first || target.pass > last) throw new ClipError("missing", "The selected repetition changed.");
  const { item, path, trailing } = writableOccurrence(lane, clip, target, clip.mode === "loop" && target.pass > 0);
  item.mode = mode;
  if (clip.mode === "loop" && trailing) {
    const pass = target.pass;
    const elapsed = Math.max(0, pass * cycle - clip.offset);
    if (elapsed > 0) {
      const original = clipFor(laneFor(model, target.laneId), clip.id);
      const before = freshClip(original, newClipId);
      // The earlier window must also retain the original nested definitions.
      before.id = newClipId();
      before.length = elapsed;
      clip.windowGroupId ??= newClipId();
      before.windowGroupId = clip.windowGroupId;
      lane.clips.splice(lane.clips.indexOf(clip), 0, before);
    }
    clip.start += elapsed;
    clip.length -= elapsed;
    clip.offset = clip.offset + elapsed - pass * cycle;
    clip.repeatIndexBase = (clip.repeatIndexBase ?? 0) + pass;
    clip.mode = "once";
    target = { ...target, pass: 0 };
  }
  if (next.version < 6) next.version = 6;
  return { model: finish(next, timings), target: { ...target, path } };
}

export function trimClip(model: ClipArrangement, laneId: string, clipId: string, edge: "left" | "right", at: number, timings: LaneTiming = {}): ClipArrangement {
  const clip = clipFor(laneFor(model, laneId), clipId);
  exactTick(at);
  return updateClip(model, laneId, clipId, edge === "right" ? { length: at - clip.start } : {
    start: at, length: clip.start + clip.length - at, offset: clip.offset + at - clip.start
  }, timings);
}
export type WindowGesture = "move" | "left" | "right" | "delete";

/** Local edits can split a selected loop while pending editors are being resolved. */
export function resolvedWindowIds(before: ClipArrangement, after: ClipArrangement, ids: Set<string>, mode: "delete" | "left") {
  if (before === after) return ids;
  const resolved = new Set<string>();
  for (const lane of before.lanes) {
    const selected = clipWindows(lane).filter(w => ids.has(w.clip.id));
    if (!selected.length) continue;
    const next = clipWindows(laneFor(after, lane.id));
    const existing = new Set(lane.clips.map(c => c.id));
    for (const window of selected) {
      const parts = new Set(window.parts.map(p => p.id));
      const split = next.filter(w => parts.has(w.clip.id) || !existing.has(w.clip.id) &&
        w.clip.start >= window.clip.start && w.clip.start < window.end);
      // A left trim belongs to the first resulting window. Delete covers the full original selection.
      for (const w of mode === "left" ? split.slice(0, 1) : split) resolved.add(w.clip.id);
    }
  }
  return resolved;
}

/** Edit the final layout once so selected neighbors can move through one another's old positions. */
export function editClipWindows(model: ClipArrangement, ids: ReadonlySet<string>, mode: WindowGesture, delta: number, timings: LaneTiming = {}): ClipArrangement {
  const next = clone(model);
  let matched = 0;
  for (const lane of next.lanes) {
    const removed = new Set<string>();
    for (const {clip, parts} of clipWindows(lane)) {
      if (!ids.has(clip.id)) continue;
      matched++;
      const last = parts[parts.length - 1];
      switch (mode) {
        case "move":
          for (const part of parts) part.start += delta;
          break;
        case "left":
          keepPlacementCount(next, lane, clip, timings[lane.id]);
          clip.start += delta;
          clip.offset += delta;
          clip.length -= delta;
          break;
        case "right":
          keepPlacementCount(next, lane, last, timings[lane.id]);
          last.length += delta;
          break;
        case "delete":
          for (const part of parts) removed.add(part.id);
          continue;
      }
      next.end = Math.max(next.end, last.start + last.length);
    }
    if (removed.size) lane.clips = lane.clips.filter(part => !removed.has(part.id));
  }
  if (!matched || matched !== ids.size) throw new ClipError("missing", "The selected clips have changed.");
  reconcileClipGroups(model, next, undefined, timings);
  return finish(next, timings);
}
export function fitClip(model: ClipArrangement, laneId: string, clipId: string, timings: LaneTiming = {}): ClipArrangement {
  const lane = laneFor(model, laneId), clip = clipFor(lane, clipId);
  const timing = timings[laneId];
  const duration = contentLength(lane, clip.children, timing);
  const remaining = duration + ((clip.placementCount ?? 1) - 1) * (duration - (occurrenceLoop(lane, clip, timing)?.start ?? 0)) - clip.offset;
  if (remaining <= 0) throw new ClipError("offset", "Reset the source offset before fitting this clip.");
  return updateClip(model, laneId, clipId, { length: remaining }, timings);
}
export function addClip(model: ClipArrangement, laneId: string, clip: Clip, timings: LaneTiming = {}): ClipArrangement {
  const next = clone(model);
  laneFor(next, laneId).clips.push(clone(clip));
  next.end = Math.max(next.end, clip.start + clip.length);
  return finish(next, timings);
}
export function deleteClip(model: ClipArrangement, laneId: string, clipId: string, timings: LaneTiming = {}): ClipArrangement {
  const next = clone(model), lane = laneFor(next, laneId);
  clipFor(lane, clipId);
  const window = clipWindows(lane).find(w => w.parts.some(p => p.id === clipId))!;
  const removed = new Set(window.parts.map(p => p.id));
  lane.clips = lane.clips.filter(c => !removed.has(c.id));
  reconcileClipGroups(model, next, undefined, timings);
  return finish(next, timings); // preserve trailing space and all definitions
}
const freshChildren = (items: ContentItem[], id: IdFactory) => items.map(item => ({ ...clone(item), id: id() }));
export function splitPlacementRange(model: ClipArrangement, lane: ClipLane, original: Clip, start: number, end: number, timings: LaneTiming, selectedId?: IdFactory) {
  const id = selectedId ?? newClipId;
  const group = original.windowGroupId ?? id();
  const count = retainedPlacementCount(lane, original, timings[lane.id]);
  const parts: Clip[] = [];
  function part(offset: number, length: number, keepPaths: boolean): Clip {
    const source = keepPaths ? original : freshClip(original, id);
    return {
      ...source,
      id: (selectedId ? keepPaths : offset === 0) ? original.id : id(),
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
  const next: ClipArrangement = {...model, version: model.version >= 10 ? model.version : 10, lanes: model.lanes.map(l => l === lane ? {...lane, clips} : l)};
  reconcileClipGroups(model, next, new Map(parts.map(c => [c.id, original.id])), timings);
  return {next, selected};
}

export function freshClip(clip: Clip, id: IdFactory) {
  const copy = remapPlacementChildren(clone(clip), freshChildren(clip.children, id));
  delete copy.windowGroupId;
  delete copy.continuityId;
  return copy;
}
/** New copies form an independent set of joins and seamless cuts. */
export function copyClipWindows(parts: Clip[], id: () => string): Clip[] {
  const groups = new Map<string, string>();
  const sources = new Map<string, string>();
  const copyId = (keys: Map<string, string>, key: string) => {
    if (!keys.has(key)) keys.set(key, id());
    return keys.get(key)!;
  };
  return parts.map(part => {
    const copy = freshClip(part, id);
    copy.id = id();
    if (part.windowGroupId) copy.windowGroupId = copyId(groups, part.windowGroupId);
    if (part.continuityId) copy.continuityId = copyId(sources, part.continuityId);
    return copy;
  });
}

/** A whole-window copy shares definitions and owns its placement paths. */
export function duplicateClip(model: ClipArrangement, laneId: string, clipId: string, timings: LaneTiming = {}, id: IdFactory = newClipId) {
  const next = clone(model), lane = laneFor(next, laneId);
  const windows = clipWindows(lane);
  const source = windows.find(w => w.parts.some(p => p.id === clipId));
  if (!source) throw new ClipError("missing", "The clip no longer exists.");
  const length = source.end - source.clip.start;
  let start = source.end;
  for (const other of windows) {
    if (other.end <= start) continue;
    if (other.clip.start >= start + length) break;
    start = other.end;
  }
  const copies = copyClipWindows(source.parts, id);
  freezeCopiedPlacements(lane,copies,timings[laneId]);
  if (next.version < 10 && copies.some(c => c.placementCount !== undefined)) next.version = 10;
  for (const part of copies) part.start += start - source.clip.start;
  lane.clips.push(...copies);
  next.end = Math.max(next.end, start + length);
  return { model: finish(next, timings), clip: copies[0] };
}
export function directLinks(lane: ClipLane, definitionId: string): number {
  return [...lane.clips.flatMap(c => c.children), ...lane.definitions.flatMap(d => d.kind === "pattern" ? [] : d.children)]
    .filter(item => "definitionId" in item && item.definitionId === definitionId).length;
}

/** Keep exactly one generated source pass editable; preserve the original window coverage. */
export function isolatePass(lane: ClipLane, clip: Clip, target: OccurrenceTarget, timing: LaneTiming[string], id: IdFactory, origins?: Map<string, string>): Clip {
  const duration = contentLength(lane, clip.children, timing);
  const scoped = target.loopIteration !== undefined && occurrenceLoop(lane, clip, timing);
  const pass = scoped ? target.loopIteration! : target.pass;
  if (!Number.isSafeInteger(pass) || pass < 0 || pass >= (clip.placementCount ?? Infinity) || !duration) throw new ClipError("invalid", "Invalid repeat pass.");
  if (clip.mode === "once" && !scoped) {
    if (pass !== 0) throw new ClipError("missing", "That pass is not present.");
    return clip;
  }
  const period = duration - (scoped ? scoped.start : 0);
  const origin = clip.start - clip.offset + pass * period;
  const start = Math.max(clip.start, origin + (scoped && pass > 0 ? scoped.start : 0));
  const end = Math.min(clip.start + clip.length, origin + duration);
  if (end <= start) throw new ClipError("missing", "That pass is not present.");
  const parts: Clip[] = [];
  if (start > clip.start) parts.push({ ...freshClip(clip, id), ...(clip.windowGroupId && {windowGroupId: clip.windowGroupId}), id: id(), length: start - clip.start });
  const selected = { ...clip, start, length: end - start, offset: start - origin, mode: "once" as const,
    ...(lane.transposeProfiles || clip.repeatIndexBase !== undefined || clip.transposePlacements ? { repeatIndexBase: (clip.repeatIndexBase ?? 0) + target.pass } : {}) };
  delete selected.placementCount;
  if (scoped && pass > 0 && selected.transposePlacements) {
    selected.transposePlacements = selected.transposePlacements.map(placement =>
      placement.loopPlan && scoped.path.every((id, i) => id === placement.path[i])
        ? { ...placement, loopPlan: { base: offsetAt(placement.loopPlan, pass), repetitions: [] } }
        : placement);
  }
  parts.push(selected);
  if (end < clip.start + clip.length) parts.push({ ...freshClip(clip, id), ...(clip.windowGroupId && {windowGroupId: clip.windowGroupId}), id: id(), start: end, length: clip.start + clip.length - end,
    offset: clip.offset + end - clip.start });
  if (clip.placementCount && parts.length > 1) {
    const group = clip.windowGroupId ?? id();
    for (const part of parts) part.windowGroupId = group;
  }
  for (const part of parts) origins?.set(part.id, clip.id);
  lane.clips.splice(lane.clips.indexOf(clip), 1, ...parts);
  return selected;
}

/** Atomic copy-on-write. Never mutate the supplied draft or an authored object. */
export function saveDraft(model: ClipArrangement, draft: DefinitionDraft, scope: "local" | "all", timings: LaneTiming = {}, id: IdFactory = newClipId): ClipArrangement {
  const next = clone(model), lane = laneFor(next, draft.target.laneId);
  const origins = new Map<string, string>();
  const previous = definitionAt(lane, draft.target);
  if (previous.id !== draft.definition.id || previous.kind !== draft.definition.kind || previous.revision !== draft.baseRevision || (draft.baseFingerprint !== undefined && contentFingerprint(previous) !== draft.baseFingerprint)) throw new ClipError("conflict", "This definition changed after editing began. Reopen or copy your draft.");
  lane.definitions.push(...clone(draft.additions ?? []));
  const replacement = clone(draft.definition);
  replacement.revision = previous.revision + 1;
  if (scope === 'all' && previous.kind === 'pattern' && replacement.kind === 'pattern' &&
      patternDuration(previous, timings[lane.id]) !== patternDuration(replacement, timings[lane.id])) {
    const contains = (items: ContentItem[]): boolean => items.some(item => {
      if (!('definitionId' in item)) return false;
      const child = lane.definitions.find(d => d.id === item.definitionId)!;
      return child.id === previous.id || child.kind !== 'pattern' && contains(child.children);
    });
    for (const candidate of lane.clips) if (contains(candidate.children)) keepPlacementCount(next, lane, candidate, timings[lane.id]);
  }
  if (scope === "all") lane.definitions[lane.definitions.findIndex(d => d.id === previous.id)] = replacement;
  else {
    const clip = isolatePass(lane, clipFor(lane, draft.target.clipId), draft.target, timings[lane.id], id, origins);
    if (next.version >= 3) clip.repeatIndexBase = (clipFor(laneFor(model, lane.id), draft.target.clipId).repeatIndexBase ?? 0) + draft.target.pass;
    replacement.id = id(); replacement.revision = 0;
    if (replacement.transposeProfileId) {
      const profile = lane.transposeProfiles!.find(p => p.id === replacement.transposeProfileId)!;
      const variation = { ...clone(profile), id: id(), revision: 0 };
      lane.transposeProfiles!.push(variation); replacement.transposeProfileId = variation.id;
    }
    if (replacement.kind !== "pattern") replacement.children = freshChildren(replacement.children, id);
    lane.definitions.push(replacement);
    const fork = (items: ContentItem[], depth: number, sharedParent: boolean): ContentItem[] => items.map(item => {
      if (item.id !== draft.target.path[depth]) return item;
      if (!("definitionId" in item)) throw new ClipError("missing", "Cannot edit a rest as a definition.");
      if (depth === draft.target.path.length - 1) return { ...item, definitionId: replacement.id };
      const ancestor = lane.definitions.find(d => d.id === item.definitionId);
      if (!ancestor || ancestor.kind === "pattern") throw new ClipError("missing", "The selected path changed.");
      const needsCopy = sharedParent || directLinks(lane, ancestor.id) > 1;
      const updated = { ...clone(ancestor), children: fork(ancestor.children, depth + 1, needsCopy) };
      if (needsCopy) {
        updated.id = id(); updated.revision = 0; updated.children = freshChildren(updated.children, id);
        lane.definitions.push(updated);
      } else {
        updated.revision++;
        lane.definitions[lane.definitions.findIndex(d => d.id === ancestor.id)] = updated;
      }
      return { ...item, definitionId: updated.id };
    });
    clip.children = fork(clip.children, 0, false);
    if (clip.transposePlacements) {
      const originalLane = laneFor(model, lane.id), originalClip = clipFor(originalLane, draft.target.clipId);
      clip.transposePlacements = clip.transposePlacements.map(p => {
        let before = originalClip.children, after = clip.children;
        return { ...p, path: p.path.map(part => {
          const index = before.findIndex(i => i.id === part), old = before[index], current = after[index];
          if (!old || !current || !('definitionId' in old) || !('definitionId' in current)) throw new ClipError('conflict', 'Cannot remap the transposed placement.');
          const a = originalLane.definitions.find(d => d.id === old.definitionId)!, b = lane.definitions.find(d => d.id === current.definitionId)!;
          before = a.kind === 'pattern' ? [] : a.children; after = b.kind === 'pattern' ? [] : b.children;
          return current.id;
        }) };
      });
    }
  }
  reconcileClipGroups(model, next, origins, timings);
  return finish(next, timings);
}

/** Groups are authored definitions with occurrence IDs, not a second pattern workspace. */
export function groupChildren(lane: ClipLane, items: ContentItem[], selectedIds: string[], kind: "group" | "supergroup", name: string, id: IdFactory = newClipId): { definition: Definition; children: ContentItem[] } {
  const indexes = selectedIds.map(selected => items.findIndex(item => item.id === selected)).sort((a, b) => a - b);
  if (!indexes.length || indexes[0] < 0 || new Set(indexes).size !== indexes.length || indexes.some((index, i) => index !== indexes[0] + i)) throw new ClipError("invalid", "Select consecutive children to group.");
  const chosen = items.slice(indexes[0], indexes[indexes.length - 1] + 1), defs = definitionMap(lane);
  for (const item of chosen) if ("definitionId" in item) {
    const def = defs.get(item.definitionId);
    if (!def || def.kind === "supergroup" || kind === "group" && def.kind !== "pattern") throw new ClipError("invalid", "This content cannot be nested at that level.");
  }
  const definition: Definition = { id: id(), name, revision: 0, kind, children: freshChildren(chosen, id) };
  const children = clone(items);
  children.splice(indexes[0], chosen.length, { id: id(), definitionId: definition.id });
  return { definition, children };
}

/** Explicit insert/close time is atomic across selected lanes, including cuts through clips. */
export function editTime(model: ClipArrangement, laneIds: string[], start: number, length: number, operation: "insert" | "close", timings: LaneTiming = {}, id: IdFactory = newClipId): ClipArrangement {
  exactTick(start); exactTick(length, true);
  const next = clone(model);
  const origins = new Map<string, string>();
  for (const laneId of laneIds) {
    const lane = laneFor(next, laneId);
    if (lane.cycleTicks !== null) throw new ClipError("invalid", "Convert the repeating legacy cycle before editing song time.");
    lane.clips = lane.clips.flatMap(clip => {
      const end = clip.start + clip.length, cutEnd = operation === "close" ? start + length : start;
      if (end <= start) return [clip];
      if (clip.start >= cutEnd) return [{ ...clip, start: clip.start + (operation === "insert" ? length : -length) }];
      const pieces: Clip[] = [];
      if (clip.start < start) pieces.push({ ...clip, length: start - clip.start });
      if (end > cutEnd) {
        const from = Math.max(clip.start, cutEnd);
        pieces.push({ ...(pieces.length ? remapPlacementChildren(clone(clip), freshChildren(clip.children, id)) : clip), id: pieces.length ? id() : clip.id, start: from + (operation === "insert" ? length : -length),
          offset: clip.offset + from - clip.start, length: end - from });
      }
      for (const piece of pieces) origins.set(piece.id, clip.id);
      return pieces;
    });
  }
  reconcileClipGroups(model, next, origins, timings);
  const extent = Math.max(0, ...next.lanes.flatMap(l => l.clips.map(c => c.start + c.length)));
  next.end = Math.max(1, extent, operation === "insert" ? next.end + length : next.end - Math.min(length, Math.max(0, next.end - start)));
  return finish(next, timings);
}
export { emptyClipHistory, recordClipEdit, replayClipEdit, readClipHistory } from "./history";

export type ClipSection = { clipGroups?: ClipGroup[]; length: number; lanes: { id: string; clips: Clip[] }[] };
function sliceWindow(clip: Clip, start: number, end: number, id: IdFactory): Clip | null {
  const left = Math.max(start, clip.start), right = Math.min(end, clip.start + clip.length);
  return right <= left ? null : { ...remapPlacementChildren(clone(clip), freshChildren(clip.children, id)), id: id(), start: left, length: right - left,
    offset: clip.offset + left - clip.start };
}
export function copyClipRange(model: ClipArrangement, laneIds: string[], start: number, length: number, id: IdFactory = newClipId): ClipSection {
  exactTick(start); exactTick(length, true);
  const complete = new Map<string, string>();
  const lanes = laneIds.map(identity => {
    const lane = laneFor(model, identity);
    if (lane.cycleTicks !== null) throw new ClipError("invalid", "Convert the repeating legacy cycle before copying song time.");
    const slices = lane.clips.flatMap(clip => {
      const left = Math.max(start, clip.start), right = Math.min(start + length, clip.start + clip.length);
      return right > left ? [{ ...clip, start: left - start, length: right - left, offset: clip.offset + left - clip.start }] : [];
    });
    const copies = copyClipWindows(slices, id);
    if (model.clipGroups?.length) {
      const copiedIds = new Map(slices.map((part, index) => [part.id, copies[index].id]));
      for (const window of clipWindows(lane)) {
        if (window.clip.start >= start && window.end <= start + length) complete.set(window.clip.id, copiedIds.get(window.clip.id)!);
      }
    }
    return { id: identity, clips: copies };
  });
  const clipGroups = model.clipGroups?.filter(g => g.memberIds.every(member => complete.has(member)))
    .map(g => ({ ...g, memberIds: g.memberIds.map(member => complete.get(member)!) }));
  return { length, lanes, ...(clipGroups?.length && { clipGroups }) };
}
export function pasteClipRange(model: ClipArrangement, section: ClipSection, at: number, mode: "place" | "overwrite" | "insert", timings: LaneTiming, id: IdFactory = newClipId): ClipArrangement {
  exactTick(at);
  const next = mode === "insert" ? editTime(model, section.lanes.map(l => l.id), at, section.length, "insert", timings, id) : clone(model);
  const original = next.clipGroups?.length ? { ...next, lanes: next.lanes.map(l => ({ ...l, clips: l.clips })) } : next;
  const origins = new Map<string, string>();
  const copies = new Map<string, string>();
  for (const copied of section.lanes) {
    const lane = laneFor(next, copied.id);
    if (mode !== "place" && lane.cycleTicks !== null) throw new ClipError("invalid", "Convert the repeating legacy cycle before pasting song time.");
    if (mode === "overwrite") lane.clips = lane.clips.flatMap(clip => {
      if (clip.start + clip.length <= at || clip.start >= at + section.length) return [clip];
      const pieces = [sliceWindow(clip, 0, at, id), sliceWindow(clip, at + section.length, next.end, id)].filter((c): c is Clip => c !== null);
      for (const piece of pieces) origins.set(piece.id, clip.id);
      return pieces;
    });
    const pasted = copyClipWindows(copied.clips, id);
    freezeCopiedPlacements(lane,pasted,timings[lane.id]);
    if (next.version < 10 && pasted.some(c => c.placementCount !== undefined)) next.version = 10;
    pasted.forEach((part, index) => copies.set(copied.clips[index].id, part.id));
    if (next.version < 6 && pasted.some(clip => clip.children.some(item => "mode" in item))) next.version = 6;
    if (next.version < 5 && pasted.some(clip => clip.windowGroupId || clip.continuityId)) next.version = 5;
    lane.clips.push(...pasted.map(clip => ({ ...clip, start: at + clip.start })));
    lane.clips.sort((a, b) => a.start - b.start);
  }
  if (mode === "overwrite") reconcileClipGroups(original, next, origins, timings);
  for (const group of section.clipGroups ?? []) {
    const memberIds = group.memberIds.map(member => copies.get(member)!);
    (next.clipGroups ??= []).push({ id: id(), label: group.label, memberIds });
  }
  if (section.clipGroups?.length) updateClipGroupVersion(next, timings);
  next.end = Math.max(next.end, at + section.length);
  return finish(next, timings);
}

/** Materialize an independent legacy lane only across the authored song window. */
export function convertLaneCycle(model: ClipArrangement, laneId: string, timings: LaneTiming, id: IdFactory = newClipId): ClipArrangement {
  const next = clone(model), lane = laneFor(next, laneId), cycle = lane.cycleTicks;
  if (cycle === null) return model;
  const repeats = Math.ceil(model.end / cycle);
  if (repeats * lane.clips.length > 2048) throw new ClipError("limit", "The repeating lane exceeds the clip limit. Shorten the song before converting.");
  const origins = new Map<string, string>();
  lane.clips = Array.from({ length: repeats }, (_, pass) => copyClipWindows(lane.clips, id).flatMap((clip, index) => {
    origins.set(clip.id, lane.clips[index].id);
    const start = clip.start + pass * cycle;
    return start >= model.end ? [] : [{ ...clip, start, length: Math.min(clip.length, model.end - start) }];
  })).flat();
  lane.cycleTicks = null;
  reconcileClipGroups(model, next, origins, timings);
  return finish(next, timings);
}
