import { normalizeNameKey } from "./patchCatalog";

export interface ImportSelectionDialogState {
  patchDefinitionsAvailable: boolean;
  importPerformance: boolean;
  importPatchDefinitions: boolean;
}

export interface ImportSelectionDialogResult {
  confirmed: boolean;
  importPerformance: boolean;
  importPatchDefinitions: boolean;
}

export interface ImportConflictDialogItem {
  id: string;
  kind: "patch" | "performance";
  sourcePatchId?: string;
  originalName: string;
  overwrite: boolean;
  targetName: string;
  skip: boolean;
}

export interface ImportConflictDialogState {
  items: ImportConflictDialogItem[];
}

export interface ImportConflictDialogResult {
  confirmed: boolean;
  items: ImportConflictDialogItem[];
}

export interface ImportDialogCopy {
  optionsTitle: string;
  optionsDescription: string;
  performanceLabel: string;
  patchDefinitionsLabel: string;
  conflictsTitle: string;
  conflictsDescription: string;
  overwriteLabel: string;
  skipLabel: string;
  newNameLabel: string;
  cancel: string;
  import: string;
  conflictPatchLabel: (name: string) => string;
  conflictPerformanceLabel: (name: string) => string;
  validation: {
    ambiguousName: (name: string) => string;
    nameRequired: (kindLabel: string, originalName: string) => string;
    patchNameExists: (name: string) => string;
    patchNameDuplicate: (name: string) => string;
    performanceNameExists: (name: string) => string;
    performanceNameDuplicate: (name: string) => string;
  };
}

export function validateImportConflictItems(
  items: ImportConflictDialogItem[],
  patches: readonly { name: string }[],
  performances: readonly { name: string }[],
  copy: ImportDialogCopy
): string | null {
  function nameCounts(items: readonly { name: string }[]) {
    const counts = new Map<string, number>();
    for (const item of items) {
      const key = normalizeNameKey(item.name);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }
  const existingPatchNames = nameCounts(patches);
  const existingPerformanceNames = nameCounts(performances);
  const plannedPatchNames = new Set<string>();
  const plannedPerformanceNames = new Set<string>();

  for (const item of items) {
    if (item.kind === "patch" && item.skip) {
      continue;
    }
    if (item.overwrite) {
      const names = item.kind === "patch" ? existingPatchNames : existingPerformanceNames;
      if ((names.get(normalizeNameKey(item.originalName)) ?? 0) > 1) {
        return copy.validation.ambiguousName(item.originalName);
      }
      continue;
    }

    const nextName = item.targetName.trim();
    if (nextName.length === 0) {
      return copy.validation.nameRequired(
        item.kind === "patch" ? copy.patchDefinitionsLabel : copy.performanceLabel,
        item.originalName
      );
    }

    const key = normalizeNameKey(nextName);
    if (item.kind === "patch") {
      if (existingPatchNames.has(key)) {
        return copy.validation.patchNameExists(nextName);
      }
      if (plannedPatchNames.has(key)) {
        return copy.validation.patchNameDuplicate(nextName);
      }
      plannedPatchNames.add(key);
      continue;
    }

    if (existingPerformanceNames.has(key)) {
      return copy.validation.performanceNameExists(nextName);
    }
    if (plannedPerformanceNames.has(key)) {
      return copy.validation.performanceNameDuplicate(nextName);
    }
    plannedPerformanceNames.add(key);
  }

  return null;
}
