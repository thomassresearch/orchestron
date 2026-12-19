import { performanceControllersForGraph } from "./performanceControllers";
import type { Patch, PatchListItem, PerformanceListItem, SequencerConfigSnapshot } from "../types";

export function normalizeNameKey(value: string): string {
  return value.trim().toLocaleLowerCase();
}

export function findCatalogItem<T extends {name: string}>(items: readonly T[], name: string): T | null {
  const target = normalizeNameKey(name);
  return target ? items.find(item => normalizeNameKey(item.name) === target) ?? null : null;
}

export function performanceSaveFolder(state: {
  pendingPerformanceFolder: string | null;
  currentPerformanceId: string | null;
  performances: PerformanceListItem[];
}): string {
  return state.pendingPerformanceFolder ?? state.performances.find(p => p.id === state.currentPerformanceId)?.folder ?? "";
}

export function suggestUniqueCopyName(baseName: string, items: readonly {name: string}[], action: "import" | "clone" = "import"): string {
  const taken = new Set(items.map(item => normalizeNameKey(item.name)));
  const seed = Array.from(baseName.trim() || "Imported");
  for (let index = 1; ; index++) {
    const number = index === 1 ? "" : " " + index;
    const suffix = action === "clone" ? " (copy" + number + ")" : " Copy" + number;
    const candidate = seed.slice(0, 128 - suffix.length).join("").trimEnd() + suffix;
    if (!taken.has(normalizeNameKey(candidate))) return candidate;
  }
}

export function toPatchListItem(patch: Patch): PatchListItem {
  return {
    id: patch.id,
    name: patch.name,
    description: patch.description,
    is_template: patch.is_template,
    always_on: patch.always_on,
    instrument_type: patch.instrument_type,
    audio_interface: patch.graph.audio_interface,
    midi_inputs: patch.midi_inputs,
    performance_controllers: patch.performance_controllers ?? performanceControllersForGraph(patch.graph, true),
    has_singer: patch.graph.nodes.some(n => n.opcode === "singer"),
    has_sample_player: patch.graph.nodes.some(n => n.opcode === "sample_player"),
    has_direct_output: patch.graph.nodes.some((n) => n.opcode === "outs"),
    audio_inlet_names: literalAudioPortNames(patch, "inleta"),
    audio_outlet_names: literalAudioPortNames(patch, "outleta"),
    schema_version: patch.schema_version,
    updated_at: patch.updated_at
  };
}

function literalAudioPortNames(patch: Patch, opcode: "inleta" | "outleta"): string[] {
  const names = new Set<string>();
  const nodesById = new Map(patch.graph.nodes.map((node) => [node.id, node]));
  const connectionsByTarget = new Map<string, Array<{ sourceNodeId: string; sourcePortId: string }>>();
  for (const connection of patch.graph.connections) {
    if (connection.to_port_id !== "sname") {
      continue;
    }
    const entries = connectionsByTarget.get(connection.to_node_id) ?? [];
    entries.push({ sourceNodeId: connection.from_node_id, sourcePortId: connection.from_port_id });
    connectionsByTarget.set(connection.to_node_id, entries);
  }

  for (const node of patch.graph.nodes) {
    if (node.opcode !== opcode) {
      continue;
    }
    const connectedNames = new Set<string>();
    for (const connection of connectionsByTarget.get(node.id) ?? []) {
      const sourceNode = nodesById.get(connection.sourceNodeId);
      if (connection.sourcePortId === "sout" && sourceNode?.opcode === "const_s") {
        const rawValue = sourceNode.params.value;
        if (typeof rawValue === "string" && rawValue.trim().length > 0) {
          connectedNames.add(rawValue.trim());
        }
      }
    }
    if (connectedNames.size > 0) {
      for (const name of connectedNames) {
        names.add(name);
      }
      continue;
    }
    if (connectionsByTarget.has(node.id)) {
      continue;
    }
    const rawName = node.params.sname;
    if (typeof rawName === "string" && rawName.trim().length > 0) {
      names.add(rawName.trim());
    }
  }
  return [...names].sort();
}

// Prefer a stable library ID. A name is only a safe fallback if it identifies one playable patch.
export function patchReferenceLookup(patches: PatchListItem[]) {
  const byId = new Map<string, PatchListItem>();
  const byName = new Map<string, PatchListItem | null>();
  for (const patch of patches) {
    if (patch.is_template) continue;
    byId.set(patch.id, patch);
    const name = normalizeNameKey(patch.name);
    byName.set(name, byName.has(name) ? null : patch);
  }
  return (id: string, name?: string) =>
    byId.get(id) ?? (typeof name === "string" && name.trim() ? byName.get(normalizeNameKey(name)) : null);
}

// Staged previews send historical IDs separately. The server applies their choices at commit.
export function historyRackBindings(snapshot: Partial<Pick<SequencerConfigSnapshot, "sequencer">>) {
  return snapshot.sequencer?.clipHistory?.entries.flatMap(entry => {
    const racks = entry.material?.racks ?? [];
    const deleted = entry.instrumentDeletion?.rack;
    return (deleted ? [...racks, deleted] : racks).flatMap(rack => rack.bindings.map(row => row.binding));
  }) ?? [];
}

export function remapSnapshotPatchIds(
  snapshot: SequencerConfigSnapshot,
  patchIdMap: Map<string, string>,
  patches: PatchListItem[]
): SequencerConfigSnapshot {
  if (historyRackBindings(snapshot).length) {
    snapshot = structuredClone(snapshot);
    for (const binding of historyRackBindings(snapshot)) binding.patchId = patchIdMap.get(binding.patchId) ?? binding.patchId;
  }
  const lookup = patchReferenceLookup(patches);
  return {
    ...snapshot,
    instruments: snapshot.instruments.map((instrument) => {
      const patchId = patchIdMap.get(instrument.patchId) ?? lookup(instrument.patchId, instrument.patchName)?.id;
      return patchId && patchId !== instrument.patchId ? { ...instrument, patchId } : instrument;
    })
  };
}
