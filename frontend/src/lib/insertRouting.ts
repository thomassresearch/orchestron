import { MASTER, masterEndpoint, mainPorts, newRoute } from "./audioRouting";
import type { AudioGraph, AudioRoute, MixerState, PatchListItem, SequencerInstrumentBinding } from "../types";

export function canBypassInsert(graph: AudioGraph, id: string, patch?: PatchListItem): boolean {
  return !!graph.insertOwners[id] && !!patch?.always_on && mainPorts(patch, "input").length > 0 &&
    mainPorts(patch, "input").length === mainPorts(patch, "output").length;
}

export function insertChain(graph: AudioGraph, owner: string): string[] | null {
  const owned = Object.keys(graph.insertOwners).filter((id) => graph.insertOwners[id] === owner);
  if (!owned.length) return [];
  const chain: string[] = [];
  let source = owner;
  while (chain.length < owned.length) {
    const next = [...new Set(graph.routes.filter((r) => r.kind === "insert" && r.sourceId === source && owned.includes(r.targetId) && !chain.includes(r.targetId)).map((r) => r.targetId))];
    if (next.length !== 1) return null;
    chain.push(next[0]); source = next[0];
  }
  if (graph.routes.some((r) => (owned.includes(r.sourceId) || owned.includes(r.targetId)) && r.kind !== "insert")) return null;
  if (!graph.routes.some((r) => r.sourceId === source && r.targetId === owner && r.targetStage === "strip")) return null;
  return chain;
}
/** Include nested and custom-wired inserts once, in signal order where the chain is linear. */
export function instrumentsWithInserts(graph: AudioGraph, selected: string[]): string[] {
  const result = new Set<string>();
  function visit(id: string) {
    if (result.has(id)) return;
    result.add(id);
    const children = insertChain(graph, id) ?? Object.keys(graph.insertOwners).filter(child => graph.insertOwners[child] === id);
    children.forEach(visit);
  }
  // An insert can be selected in the compact rack before its owning instrument.
  const selectedIds = new Set(selected);
  for (const id of selected) {
    let root = id;
    const ancestors = new Set([id]);
    for (let owner = graph.insertOwners[id]; owner && !ancestors.has(owner); owner = graph.insertOwners[owner]) {
      ancestors.add(owner);
      if (selectedIds.has(owner)) root = owner;
    }
    visit(root);
  }
  return [...result];
}

type Connection = Omit<AudioRoute, "id">;

function chainConnections(bindings: SequencerInstrumentBinding[], patches: PatchListItem[], owner: string, chain: string[]) {
  const connections: Connection[] = [];
  const patch = (id: string) => id === MASTER ? masterEndpoint : patches.find(p => p.id === bindings.find(b => b.id === id)?.patchId);
  for (let i = 0; chain.length && i <= chain.length; i++) {
    const sourceId = i === 0 ? owner : chain[i - 1];
    const targetId = i === chain.length ? owner : chain[i];
    const outputs = mainPorts(patch(sourceId), "output");
    const inputs = mainPorts(patch(targetId), i === chain.length ? "output" : "input");
    if (!outputs.length || inputs.length !== outputs.length) return null;
    outputs.forEach((sourcePort, index) => connections.push({ sourceId, sourcePort, targetId, targetPort: inputs[index],
      kind: "insert", sourceStage: i === 0 ? "raw" : "strip", targetStage: i === chain.length ? "strip" : "input" }));
  }
  return connections;
}

/** Rewiring a serial chain must preserve custom channel mappings, including edits to an insert cable. */
export function editableInsertChain(graph: AudioGraph, bindings: SequencerInstrumentBinding[], patches: PatchListItem[], owner: string) {
  const chain = insertChain(graph, owner);
  if (!chain?.length) return chain;
  const expected = chainConnections(bindings, patches, owner, chain);
  if (!expected) return null;
  const children = new Set(chain);
  const routes = graph.routes.filter(r => {
    if (!children.has(r.sourceId) && !children.has(r.targetId)) return false;
    // Nested inserts keep their own feed and return when a parent moves.
    if (children.has(r.sourceId) && r.sourceStage === "raw" && graph.insertOwners[r.targetId] === r.sourceId) return false;
    if (children.has(r.targetId) && r.targetStage === "strip" && graph.insertOwners[r.sourceId] === r.targetId) return false;
    return true;
  });
  const key = (r: Connection) => JSON.stringify([r.sourceId, r.sourceStage, r.sourcePort, r.targetId, r.targetStage, r.targetPort, r.kind]);
  const remaining = new Set(expected.map(key));
  return routes.length === expected.length && routes.every(r => remaining.delete(key(r))) ? chain : null;
}

export function wireInsertChain(graph: AudioGraph, bindings: SequencerInstrumentBinding[], patches: PatchListItem[], owner: string, chain: string[]): AudioGraph {
  const owned = Object.keys(graph.insertOwners).filter((id) => graph.insertOwners[id] === owner);
  const involved = new Set([...owned, ...chain]);
  // Only replace this owner's chain. A processor can have its own nested inserts.
  const routes = graph.routes.filter((r) => !(r.kind === "insert" && (
    (r.sourceId === owner && r.sourceStage === "raw" && involved.has(r.targetId) && r.targetStage === "input") ||
    (involved.has(r.sourceId) && r.sourceStage === "strip" && (
      (involved.has(r.targetId) && r.targetStage === "input") || (r.targetId === owner && r.targetStage === "strip")
    ))
  )));
  const connections = chainConnections(bindings, patches, owner, chain);
  if (!connections) throw new Error("Insert requires explicit, matching main input and output groups.");
  routes.push(...connections.map(newRoute));
  const insertOwners = { ...graph.insertOwners };
  for (const id of owned) delete insertOwners[id];
  for (const id of chain) insertOwners[id] = owner;
  return { ...graph, routes, insertOwners };
}

export function rackRemovalIds(insertOwners: AudioGraph["insertOwners"], id: string): Set<string> {
  const removed = new Set([id]);
  for (const owner of removed) {
    for (const [processor, parent] of Object.entries(insertOwners)) {
      if (parent === owner && processor !== MASTER) removed.add(processor);
    }
  }
  return removed;
}

/** Explicit rack deletion removes dedicated inserts too, without rewriting custom paths. */
export function removeRackInstrument(
  graph: AudioGraph, mixer: MixerState, bindings: SequencerInstrumentBinding[], patches: PatchListItem[], id: string
) {
  const removed = rackRemovalIds(graph.insertOwners, id);
  let audioGraph = graph;
  const owner = graph.insertOwners[id];
  if (owner && !removed.has(owner)) {
    const chain = editableInsertChain(graph, bindings, patches, owner);
    if (chain) {
      try {
        audioGraph = wireInsertChain(graph, bindings, patches, owner, chain.filter(processor => !removed.has(processor)));
      } catch {
        // Changed/missing patch ports cannot be rewired safely. Keep surviving routes for repair.
      }
    }
  }
  const routes = audioGraph.routes.filter(route => !removed.has(route.sourceId) && !removed.has(route.targetId));
  const routeIds = new Set(routes.map(route => route.id));
  return {
    bindings: bindings.filter(binding => !removed.has(binding.id)),
    audioGraph: {
      ...audioGraph,
      masterId: audioGraph.masterId && removed.has(audioGraph.masterId) ? MASTER : audioGraph.masterId,
      routes,
      insertOwners: Object.fromEntries(Object.entries(audioGraph.insertOwners).filter(([processor, parent]) =>
        !removed.has(processor) && !removed.has(parent)))
    },
    mixer: {
      ...mixer,
      strips: Object.fromEntries(Object.entries(mixer.strips).filter(([strip]) => !removed.has(strip))),
      sends: Object.fromEntries(Object.entries(mixer.sends).filter(([route]) => routeIds.has(route)))
    }
  };
}
