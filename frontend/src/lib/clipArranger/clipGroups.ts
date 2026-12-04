import { equalContent } from "./comparison";
import { ClipError, clipWindows, newClipId, validateArrangement, type ClipArrangement, type ClipGroup, type ContentItem, type LaneTiming } from "./model";

/** The lowest authored format that retains the musical fields after the last group is removed. */
export function versionWithoutClipGroups(model: ClipArrangement, timings: LaneTiming): ClipArrangement["version"] {
  if (model.version >= 11) return model.version;
  if (model.lanes.some(l => l.clips.some(c => c.placementCount !== undefined))) return 10;
  if (model.version < 8) return model.version;
  let version: ClipArrangement["version"] = 1;
  const content = (children: ContentItem[]) => {
    for (const child of children) {
      if ("mode" in child) version = 6;
      else if ("repeatIndex" in child && version < 4) version = 4;
      else if ("transpose" in child && version < 3) version = 3;
    }
  };
  for (const lane of model.lanes) {
    if (lane.instrumentId) return 7;
    if (lane.transposeProfiles && version < 3) version = 3;
    if (lane.source === "controller" && (timings[lane.id]?.automation ?? !timings[lane.id]) && version < 2) version = 2;
    for (const definition of lane.definitions) {
      if (definition.kind !== "pattern") content(definition.children);
      else if (definition.source === "controller" && definition.payload.curveDurationTicks !== undefined && version < 2) version = 2;
    }
    for (const clip of lane.clips) {
      if (clip.transposePlacements?.some(p => p.loopPlan)) version = 6;
      else if ((clip.windowGroupId || clip.continuityId) && version < 5) version = 5;
      else if ((clip.transposePlacements || clip.repeatIndexBase !== undefined) && version < 3) version = 3;
      content(clip.children);
    }
  }
  return version;
}

export function clipMemberships(groups: ClipGroup[] = []) {
  const memberships = new Map<string, string[]>();
  for (const group of groups) for (const id of group.memberIds) {
    const previous = memberships.get(id);
    if (previous) previous.push(group.id);
    else memberships.set(id, [group.id]);
  }
  return memberships;
}

// Membership lists follow group order within the same arrangement.
export function sameMembership(a: readonly string[] = [], b: readonly string[] = []) {
  return a.length === b.length && a.every((group, index) => group === b[index]);
}

export function updateClipGroupVersion(model: ClipArrangement, timings: LaneTiming) {
  if (model.version >= 11) {
    if (!model.clipGroups?.length) delete model.clipGroups;
    return;
  }
  if (model.clipGroups?.length) {
    const memberships = clipMemberships(model.clipGroups);
    model.version = model.lanes.some(l => l.clips.some(c => c.placementCount !== undefined)) ? 10 : Array.from(memberships.values()).some(groups => groups.length > 1) ? 9 : 8;
  } else if (model.clipGroups) {
    delete model.clipGroups;
    model.version = versionWithoutClipGroups(model, timings);
  }
}

export function createClipGroup(model: ClipArrangement, ids: ReadonlySet<string>, timings: LaneTiming = {}) {
  const group: ClipGroup = { id: newClipId(), label: "Clip Group", memberIds: [...ids] };
  const next: ClipArrangement = { ...model, revision: model.revision + 1, clipGroups: [...(model.clipGroups ?? []), group] };
  updateClipGroupVersion(next, timings);
  validateArrangement(next, timings);
  return next;
}

export function editClipGroup(model: ClipArrangement, id: string, label: string | null, timings: LaneTiming = {}) {
  if (!model.clipGroups?.some(g => g.id === id)) throw new ClipError("missing", "The clip group no longer exists.");
  const next: ClipArrangement = { ...model, revision: model.revision + 1, clipGroups: model.clipGroups.flatMap(g =>
    g.id !== id ? [g] : label === null ? [] : [{ ...g, label: label.trim() }]) };
  updateClipGroupVersion(next, timings);
  validateArrangement(next, timings);
  return next;
}

/** Carry membership through an edit using part identities. A split supplies the source
 * of each new part. A joined window is always referenced by its first part. */
export function reconcileClipGroups(before: ClipArrangement, after: ClipArrangement, origins?: ReadonlyMap<string, string>, timings: LaneTiming = {}) {
  if (!before.clipGroups?.length) return;
  const owners = clipMemberships(before.clipGroups);
  for (const lane of before.lanes) for (const window of clipWindows(lane)) {
    const owner = owners.get(window.clip.id);
    for (const part of window.parts) owners.set(part.id, owner ?? []);
  }
  const members = new Map<string, string[]>();
  for (const lane of after.lanes) for (const window of clipWindows(lane)) {
    let membership: string[] | undefined;
    for (const part of window.parts) {
      const previous = owners.get(origins?.get(part.id) ?? part.id);
      if (!previous) continue;
      if (membership && !sameMembership(membership, previous)) {
        throw new ClipError("conflict", "Ungroup the clips before merging across a clip group boundary.");
      }
      membership = previous;
    }
    for (const group of membership ?? []) {
      const ids = members.get(group) ?? [];
      ids.push(window.clip.id);
      members.set(group, ids);
    }
  }
  after.clipGroups = before.clipGroups.flatMap(group => {
    const memberIds = members.get(group.id);
    if (!memberIds || memberIds.length < 2) return [];
    const ids = new Set(memberIds);
    return [ids.size === group.memberIds.length && group.memberIds.every(id => ids.has(id)) ? group : { ...group, memberIds }];
  });
  updateClipGroupVersion(after, timings);
}

/** Identify affected windows for the change inspector and pending lane edits. */
export function changedGroupMembers(before: ClipArrangement, after: ClipArrangement) {
  const changed = new Set<string>();
  const previous = new Map(before.clipGroups?.map(g => [g.id, g]));
  for (const group of after.clipGroups ?? []) {
    const old = previous.get(group.id);
    previous.delete(group.id);
    if (equalContent(old, group)) continue;
    old?.memberIds.forEach(id => changed.add(id));
    group.memberIds.forEach(id => changed.add(id));
  }
  for (const group of previous.values()) group.memberIds.forEach(id => changed.add(id));
  return changed;
}
