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
  findPatchByName,
  findPerformanceByName,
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
}

export interface PerformanceCsdExportRequestPayload {
  performanceExport: PerformanceExportPayload;
  sequencerConfig: SessionSequencerConfigRequest;
  eventSource?: "midiFile" | "score";
  approximateControllerCurves?: boolean;
  useOriginalControllerCurves?: boolean;
  controllerCurveTolerance?: number;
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const instrumentUdoNodes = new Set(["waveguide_string", "stereo_capture", "granular_clouds", "swept_gate", "fm6_voice", "fm_dx7", "midi_legato"]);

export function performanceHasCsdCompanionFiles(payload: PerformanceExportPayload): boolean {
  if (payload.performance.config.instruments.some(instrument =>
    Object.keys(instrument.dx7Banks ?? {}).length > 0 || instrument.sampleMap?.entries.length)) return true;
  return payload.patch_definitions.some(({ graph }) =>
    graph.nodes.some(node => instrumentUdoNodes.has(node.opcode)) ||
    ["gen_nodes", "sfload_nodes", "adsyn_nodes"].some(key => {
      const configs = graph.ui_layout[key];
      return isRecord(configs) && Object.values(configs).some(config =>
        isRecord(config) && isRecord(config.sampleAsset) && typeof config.sampleAsset.stored_name === "string"
        && config.sampleAsset.stored_name.trim().length > 0
      );
    })
  );
}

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
    const existing = findPatchByName(patches, incomingName);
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
        targetName: suggestUniqueCopyName(incomingName, (candidate) => findPatchByName(patches, candidate) !== null),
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
  const existingPerformance = findPerformanceByName(performances, incomingName);
  if (!existingPerformance) {
    return [];
  }

  return [
    {
      id: "performance",
      kind: "performance",
      originalName: incomingName,
      overwrite: true,
      targetName: suggestUniqueCopyName(
        incomingName,
        (candidate) => findPerformanceByName(performances, candidate) !== null
      ),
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
  const existingPatch = findPatchByName(patches, incomingName);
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
  includeDefinitions = true
): { plan: BundleImportPlan; catalog: PatchListItem[]; patchIdMap: Map<string, string> } {
  const plan: BundleImportPlan = { patches: [] };
  let catalog = [...patches];
  const patchIdMap = new Map<string, string>();
  for (const definition of definitions) {
    const operation = resolvePatchImportOperation(definition, catalog, conflicts);
    if (!includeDefinitions || operation.type === "skip") {
      const existing = (!includeDefinitions && patches.find(p => p.id === definition.sourcePatchId))
        || findPatchByName(patches, exportedPatchDefinitionName(definition));
      if (existing && !existing.is_template) {
        patchIdMap.set(definition.sourcePatchId, existing.id);
        (plan.reusedPatches ??= []).push({ sourcePatchId: definition.sourcePatchId, id: existing.id,
          expected_updated_at: existing.updated_at });
      }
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
  const existingPerformance = findPerformanceByName(performances, incomingName);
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
