import type { ClipArrangement, ClipLane, DefinitionDraft, PatternTiming } from "./model";
import { definitionRelationships } from "./relationships";
import { structureDependencies, type StructureDraft } from "./structure";

type Dependencies = { ids: Set<string>; profiles: Set<string> };

export function pendingPatternDependencies(laneId: string, structure: StructureDraft | null,
  drafts: Record<string, DefinitionDraft>, audition: DefinitionDraft | null): Dependencies {
  const result = structure?.laneId === laneId ? structureDependencies(structure)
    : { ids: new Set<string>(), profiles: new Set<string>() };
  for (const draft of [...Object.values(drafts), audition]) {
    if (draft?.target.laneId !== laneId) continue;
    for (const d of [draft.definition, ...(draft.additions ?? [])]) {
      result.ids.add(d.id);
      if (d.transposeProfileId) result.profiles.add(d.transposeProfileId);
      if (d.kind !== "pattern") {
        for (const child of d.children) if ("definitionId" in child) result.ids.add(child.definitionId);
      }
    }
    for (const id of Object.keys(draft.auditionContext?.patterns ?? {})) result.ids.add(id);
  }
  return result;
}

export type PatternStatus = "arranged" | "hidden" | "grouped" | "pending" | "unused";

export function patternUsage(lane: ClipLane, timing: PatternTiming | undefined, pending: Dependencies) {
  const relationships = definitionRelationships(lane, timing);
  return lane.definitions.filter(d => d.kind === "pattern").map(pattern => {
    const { occurrences, references, retained } = relationships.get(pattern.id)!;
    // A window can hide every placement. A saved group can have no windows at all.
    const status: PatternStatus = occurrences ? "arranged" : retained ? "grouped" : references ? "hidden"
      : pending.ids.has(pattern.id) ? "pending" : "unused";
    return { pattern, occurrences, status };
  });
}

/** Check the complete requested set again at confirmation. Never partially delete a batch. */
export function removeUnusedPatterns(model: ClipArrangement, laneId: string, selected: ReadonlySet<string>,
  timing: PatternTiming | undefined, pending: Dependencies): ClipArrangement | null {
  const lane = model.lanes.find(l => l.id === laneId);
  if (!lane || !selected.size) return null;
  const unused = patternUsage(lane, timing, pending).filter(row => row.status === "unused" && selected.has(row.pattern.id));
  if (unused.length !== selected.size) return null;
  const definitions = lane.definitions.filter(d => !selected.has(d.id));
  const next = { ...lane, definitions };
  if (lane.transposeProfiles) {
    const removed = new Set(unused.map(row => row.pattern.transposeProfileId));
    for (const d of definitions) removed.delete(d.transposeProfileId);
    next.transposeProfiles = lane.transposeProfiles.filter(p => !removed.has(p.id) || pending.profiles.has(p.id));
  }
  return { ...model, revision: model.revision + 1, lanes: model.lanes.map(l => l === lane ? next : l) };
}
