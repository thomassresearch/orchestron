import { isRecord } from "./isRecord";
import { withoutPatchEngine } from "./defaultPatch";
import { instrumentMetadata } from "./instrumentTypes";
import { patchSchemaVersion, controlFlowIssues } from "./controlFlow";
import type {
  InstrumentType,
  Patch,
  PatchGraph,
  PatchListItem,
  PerformanceListItem,
  SequencerConfigSnapshot,
  SessionSequencerConfigRequest
} from "../types";

import type { ImportConflictDialogItem } from "./importDialogs";
import {
  toPatchListItem,
  findCatalogItem,
  patchReferenceLookup,
  remapSnapshotPatchIds,
  suggestUniqueCopyName
} from "./patchCatalog";

const DEFAULT_IMPORTED_PATCH_NAME = "Imported Patch";
const DEFAULT_IMPORTED_PERFORMANCE_NAME = "Imported Performance";
const DEFAULT_EXPORTED_PERFORMANCE_NAME = "Untitled Performance";

export interface ExportedPatchDefinition {
  sourcePatchId: string;
  name: string;
  description: string;
  isTemplate?: boolean;
  is_template?: boolean;
  alwaysOn?: boolean;
  always_on?: boolean;
  instrumentType?: InstrumentType;
  instrument_type?: InstrumentType;
  schema_version: number;
  graph: PatchGraph;
}

export interface ExportedPerformanceDocument {
  name: string;
  description: string;
  config: SequencerConfigSnapshot;
}

export interface PerformanceExportPayload {
  format: "orchestron.performance";
  version: 1;
  exported_at: string;
  performance: ExportedPerformanceDocument;
  patch_definitions: ExportedPatchDefinition[];
  /** Compact references supplied only by staged import previews. */
  historyBindings?: Array<{ patchId: string; patchName?: string }>;
}

export interface PerformanceCsdExportRequestPayload {
  performanceExport: PerformanceExportPayload;
  sequencerConfig: SessionSequencerConfigRequest;
  eventSource?: "midiFile" | "score";
  approximateControllerCurves?: boolean;
  useOriginalControllerCurves?: boolean;
  controllerCurveTolerance?: number;
  removeUnusedBranches?: boolean;
  singerAudioFormat?: "wav" | "flac" | "opus" | "mp3";
  samplesInSubfolder?: boolean;
  midiControllers?: Array<{
    controllerNumber: number;
    targetChannels?: number[];
    value: number;
    enabled: boolean;
  }>;
}

type PatchWritePayload = {
  name: string;
  description: string;
  is_template: boolean;
  always_on: boolean;
  instrument_type: InstrumentType;
  schema_version: number;
  graph: PatchGraph;
};

type PerformanceWritePayload = {
  folder?: string;
  name: string;
  description: string;
  config: SequencerConfigSnapshot;
};

export type PatchImportOperation =
  | {
      type: "skip";
    }
  | {
      type: "create";
      payload: PatchWritePayload;
    }
  | {
      type: "update";
      patchId: string;
      payload: PatchWritePayload;
    };

export type PerformanceImportOperation =
  | {
      type: "create";
      payload: PerformanceWritePayload;
    }
  | {
      type: "update";
      performanceId: string;
      expected_updated_at: string;
      payload: PerformanceWritePayload;
    };

export type CsdExportOptions = Pick<
  PerformanceCsdExportRequestPayload, "controllerCurveTolerance" | "singerAudioFormat" | "samplesInSubfolder" | "removeUnusedBranches"
>;

export function exportedPatchDefinitionName(definition: ExportedPatchDefinition): string {
  return definition.name.trim().length > 0 ? definition.name.trim() : DEFAULT_IMPORTED_PATCH_NAME;
}

export function exportedPerformanceName(exported: PerformanceExportPayload): string {
  return exported.performance.name.trim().length > 0
    ? exported.performance.name.trim()
    : DEFAULT_IMPORTED_PERFORMANCE_NAME;
}

export function parseExportedPatchDefinition(raw: unknown): ExportedPatchDefinition | null {
  if (!isRecord(raw) || !isRecord(raw.graph)) {
    return null;
  }

  const sourcePatchId = typeof raw.sourcePatchId === "string" ? raw.sourcePatchId.trim() : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const description = typeof raw.description === "string" ? raw.description : "";
  const isTemplate = raw.isTemplate === true || raw.is_template === true;
  const metadata = instrumentMetadata(raw);
  const schemaVersion =
    typeof raw.schema_version === "number" && Number.isFinite(raw.schema_version)
      ? raw.schema_version
      : 1;

  patchSchemaVersion(schemaVersion, raw.graph as unknown as PatchGraph);
  const issues = controlFlowIssues(raw.graph as unknown as PatchGraph, false);
  if (issues.length) throw new Error(issues.join("\n"));

  if (sourcePatchId.length === 0 || name.length === 0) {
    return null;
  }

  return {
    sourcePatchId,
    name,
    description,
    isTemplate,
    alwaysOn: metadata.always_on,
    instrumentType: metadata.instrument_type,
    schema_version: patchSchemaVersion(schemaVersion, raw.graph as unknown as PatchGraph),
    graph: withoutPatchEngine(raw.graph as unknown as PatchGraph)
  };
}

export function parsePerformanceExportPayload(raw: unknown): PerformanceExportPayload | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (raw.format !== "orchestron.performance") {
    return null;
  }
  const version = typeof raw.version === "number" ? Math.round(raw.version) : NaN;
  if (version !== 1) {
    return null;
  }
  if (!isRecord(raw.performance)) {
    return null;
  }

  const rawPatchDefinitions = Array.isArray(raw.patch_definitions) ? raw.patch_definitions : [];
  const parsedPatchDefinitions = rawPatchDefinitions.map((entry) => {
    const definition = parseExportedPatchDefinition(entry);
    if (!definition) throw new Error("Import contains an invalid instrument definition.");
    return definition;
  });
  if (new Set(parsedPatchDefinitions.map(patch => patch.sourcePatchId)).size !== parsedPatchDefinitions.length) {
    throw new Error("Import contains duplicate sourcePatchId values.");
  }

  const performanceName =
    typeof raw.performance.name === "string" && raw.performance.name.trim().length > 0
      ? raw.performance.name.trim()
      : DEFAULT_IMPORTED_PERFORMANCE_NAME;
  const performanceDescription = typeof raw.performance.description === "string" ? raw.performance.description : "";

  return {
    format: "orchestron.performance",
    version: 1,
    exported_at: typeof raw.exported_at === "string" ? raw.exported_at : new Date().toISOString(),
    performance: {
      name: performanceName,
      description: performanceDescription,
      config: raw.performance.config as SequencerConfigSnapshot
    },
    ...(Array.isArray(raw.historyBindings) ? {
      historyBindings: raw.historyBindings.flatMap(item =>
        isRecord(item) && typeof item.patchId === "string"
          ? [{ patchId: item.patchId, patchName: typeof item.patchName === "string" ? item.patchName : undefined }]
          : [])
    } : {}),
    patch_definitions: parsedPatchDefinitions
  };
}

export function extractImportPatchDefinitions(raw: unknown): ExportedPatchDefinition[] {
  const standalonePatchDefinition = parseExportedPatchDefinition(raw);
  if (standalonePatchDefinition) {
    return [standalonePatchDefinition];
  }

  return parsePerformanceExportPayload(raw)?.patch_definitions ?? [];
}

export function buildPerformanceExportPayload(params: {
  snapshot: SequencerConfigSnapshot;
  selectedPatches: Patch[];
  performanceName: string;
  performanceDescription: string;
  purpose?: "native" | "csd";
}): { exportedPerformanceName: string; payload: PerformanceExportPayload } {
  const patchDefinitions: ExportedPatchDefinition[] = params.selectedPatches.map((patch) => ({
    sourcePatchId: patch.id,
    name: patch.name,
    description: patch.description,
    isTemplate: patch.is_template,
    alwaysOn: patch.always_on,
    instrumentType: patch.instrument_type,
    schema_version: patch.schema_version,
    graph: withoutPatchEngine(patch.graph)
  }));

  const patchNameById = new Map(patchDefinitions.map((patch) => [patch.sourcePatchId, patch.name]));
  const sequencer = { ...params.snapshot.sequencer };
  const exportConfig: SequencerConfigSnapshot = {
    ...params.snapshot,
    sequencer,
    instruments: params.snapshot.instruments.map((instrument) => ({
      ...instrument,
      patchName: patchNameById.get(instrument.patchId) ?? instrument.patchName
    }))
  };
  if (params.purpose === "csd") {
    // Undo snapshots are editing metadata, and can exceed the CSD request limit
    // when combined with the runtime score. Preserve them in native bundles.
    delete sequencer.clipHistory;
    delete exportConfig.markovPresets;
    delete exportConfig.arrangerHistory;
  }

  const exportedPerformanceName =
    params.performanceName.trim().length > 0 ? params.performanceName.trim() : DEFAULT_EXPORTED_PERFORMANCE_NAME;

  return {
    exportedPerformanceName,
    payload: {
      format: "orchestron.performance",
      version: 1,
      exported_at: new Date().toISOString(),
      performance: {
        name: exportedPerformanceName,
        description: params.performanceDescription,
        config: exportConfig
      },
      patch_definitions: patchDefinitions
    }
  };
}

export function collectPatchImportConflictItems(
  patchDefinitions: ExportedPatchDefinition[],
  patches: PatchListItem[]
): ImportConflictDialogItem[] {
  return patchDefinitions.flatMap((definition) => {
    const incomingName = exportedPatchDefinitionName(definition);
    const existing = findCatalogItem(patches, incomingName);
    if (!existing) {
      return [];
    }

    return [
      {
        id: `patch:${definition.sourcePatchId}`,
        kind: "patch",
        sourcePatchId: definition.sourcePatchId,
        originalName: incomingName,
        overwrite: true,
        targetName: suggestUniqueCopyName(incomingName, patches),
        skip: false
      }
    ];
  });
}

export function collectPerformanceImportConflictItems(
  exported: PerformanceExportPayload,
  performances: PerformanceListItem[]
): ImportConflictDialogItem[] {
  const incomingName = exportedPerformanceName(exported);
  const existingPerformance = findCatalogItem(performances, incomingName);
  if (!existingPerformance) {
    return [];
  }

  return [
    {
      id: "performance",
      kind: "performance",
      originalName: incomingName,
      overwrite: true,
      targetName: suggestUniqueCopyName(incomingName, performances),
      skip: false
    }
  ];
}

export function partitionImportConflictItems(items: ImportConflictDialogItem[]): {
  patchConflictsBySourceId: Map<string, ImportConflictDialogItem>;
  performanceConflict: ImportConflictDialogItem | null;
} {
  const patchConflictsBySourceId = new Map<string, ImportConflictDialogItem>();
  let performanceConflict: ImportConflictDialogItem | null = null;

  for (const item of items) {
    if (item.kind === "patch" && item.sourcePatchId) {
      patchConflictsBySourceId.set(item.sourcePatchId, item);
      continue;
    }
    if (item.kind === "performance") {
      performanceConflict = item;
    }
  }

  return {
    patchConflictsBySourceId,
    performanceConflict
  };
}

export function resolvePatchImportOperation(
  definition: ExportedPatchDefinition,
  patches: PatchListItem[],
  patchConflictsBySourceId: Map<string, ImportConflictDialogItem>
): PatchImportOperation {
  const conflictItem = patchConflictsBySourceId.get(definition.sourcePatchId);
  if (conflictItem?.skip) {
    return { type: "skip" };
  }

  const incomingName = exportedPatchDefinitionName(definition);
  const existingPatch = findCatalogItem(patches, incomingName);
  const payload: PatchWritePayload = {
    name: incomingName,
    description: definition.description,
    is_template: definition.isTemplate === true || definition.is_template === true,
    ...instrumentMetadata(definition),
    schema_version: definition.schema_version,
    graph: definition.graph
  };

  if (existingPatch && (!conflictItem || conflictItem.overwrite)) {
    return {
      type: "update",
      patchId: existingPatch.id,
      payload
    };
  }

  if (existingPatch && conflictItem) {
    return {
      type: "create",
      payload: {
        ...payload,
        name: conflictItem.targetName.trim()
      }
    };
  }

  return {
    type: "create",
    payload
  };
}

export interface BundleImportPlan {
  patches: Array<{ id: string; sourcePatchId: string; name: string; type: "create" | "update"; expected_updated_at?: string }>;
  reusedPatches?: Array<{ id: string; sourcePatchId: string; expected_updated_at: string }>;
  performance?: PerformanceImportOperation;
}

export function planPatchImports(
  definitions: ExportedPatchDefinition[], patches: PatchListItem[], conflicts: Map<string, ImportConflictDialogItem>,
  includeDefinitions = true,
  preview?: PerformanceExportPayload
): { plan: BundleImportPlan; catalog: PatchListItem[]; patchIdMap: Map<string, string> } {
  const plan: BundleImportPlan = { patches: [] };
  let catalog = [...patches];
  const patchIdMap = new Map<string, string>();
  const lookup = patchReferenceLookup(patches);
  function reuse(source: string, name?: string) {
    if (!source || patchIdMap.has(source)) return;
    const existing = lookup(source, name);
    if (!existing) return;
    patchIdMap.set(source, existing.id);
    (plan.reusedPatches ??= []).push({ sourcePatchId: source, id: existing.id,
      expected_updated_at: existing.updated_at });
  }
  for (const definition of definitions) {
    const operation = resolvePatchImportOperation(definition, catalog, conflicts);
    if (!includeDefinitions || operation.type === "skip") {
      reuse(definition.sourcePatchId, exportedPatchDefinitionName(definition));
      continue;
    }
    const id = operation.type === "update" ? operation.patchId : crypto.randomUUID();
    if (plan.patches.some(patch => patch.id === id)) {
      throw new Error("Two imported instruments target the same library entry. Choose distinct names.");
    }
    const revision = operation.type === "update" ? patches.find(p => p.id === id)?.updated_at : undefined;
    plan.patches.push({ id, sourcePatchId: definition.sourcePatchId, name: operation.payload.name,
      type: operation.type, expected_updated_at: revision });
    patchIdMap.set(definition.sourcePatchId, id);
    const timestamp = new Date().toISOString();
    const item = toPatchListItem({ ...operation.payload, id, created_at: timestamp, updated_at: timestamp });
    catalog = [item, ...catalog.filter(patch => patch.id !== id)];
  }
  if (preview) {
    for (const binding of [...preview.performance.config.instruments, ...(preview.historyBindings ?? [])]) {
      reuse(binding.patchId, binding.patchName);
    }
  }
  return { plan, catalog, patchIdMap };
}

export function resolveImportedPerformanceConfig(
  exported: PerformanceExportPayload,
  patchIdMap: Map<string, string>,
  patches: PatchListItem[]
): SequencerConfigSnapshot {
  return remapSnapshotPatchIds(exported.performance.config, patchIdMap, patches);
}

export function hasResolvableImportedPerformance(
  config: SequencerConfigSnapshot,
  patches: PatchListItem[]
): boolean {
  if (Number(config.version) >= 11) return true; // Preserve unresolved references for repair.
  const knownPatchIds = new Set(patches.filter((patch) => patch.is_template !== true).map((patch) => patch.id));
  return config.instruments.some((instrument) => knownPatchIds.has(instrument.patchId));
}

export function resolvePerformanceImportOperation(
  exported: PerformanceExportPayload,
  performances: PerformanceListItem[],
  performanceConflict: ImportConflictDialogItem | null,
  config: SequencerConfigSnapshot
): PerformanceImportOperation {
  const incomingName = exportedPerformanceName(exported);
  const existingPerformance = findCatalogItem(performances, incomingName);
  const payload: PerformanceWritePayload = {
    name: incomingName,
    description: exported.performance.description,
    config
  };

  if (existingPerformance && (!performanceConflict || performanceConflict.overwrite)) {
    return {
      type: "update",
      performanceId: existingPerformance.id,
      expected_updated_at: existingPerformance.updated_at,
      payload
    };
  }

  if (existingPerformance && performanceConflict) {
    return {
      type: "create",
      payload: {
        ...payload,
        name: performanceConflict.targetName.trim()
      }
    };
  }

  return {
    type: "create",
    payload
  };
}

export function vocalTransfer(snapshot: unknown) {
  const sizes = new Map<string, number>();
  const voices = new Set<string>();
  function collect(value: unknown) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach(collect);
    const node = value as Record<string, unknown>;
    const takes = node.singerTakes as { selections?: { digest: string; size: number }[] } | undefined;
    if (Array.isArray(takes?.selections)) for (const take of takes.selections) sizes.set(take.digest, take.size + 44);
    const singer = node.singer as { voices?: { bankId: string; version: string }[] } | undefined;
    if (Array.isArray(singer?.voices)) for (const pin of singer.voices) voices.add(pin.bankId + " " + pin.version);
    for (const [key, child] of Object.entries(node)) {
      if (!["notes", "steps", "keypoints", "graph"].includes(key)) collect(child);
    }
  }
  collect(snapshot);
  return { bytes: [...sizes.values()].reduce((sum, size) => sum + size, 0), voices: [...voices] };
}
