import { editableInsertChain } from "./insertRouting";
import { MASTER, masterEndpoint, outputPorts, suggestedInterface } from "./audioRouting";
import type { AudioGraph, AudioRoute, MixerState, PatchListItem, SequencerInstrumentBinding } from "../types";

export const OUTPUT = "$output";
export const cardWidth = 204;
export const rowHeight = 28;
export const firstSocketY = 83;
export const railHeight = 28;
export type SocketEdge = "left" | "right" | "top" | "bottom";
export const oppositeEdge: Record<SocketEdge, SocketEdge> = {left: "right", right: "left", top: "bottom", bottom: "top"};
export type Point = { x: number; y: number };
export type Socket = {
  node: string; edge: SocketEdge; side: "in" | "out"; stage: "input" | "strip" | "raw"; ports: string[]; label: string; missing: boolean; serialInsert?: boolean;
};
export type RoutingNode = Point & {
  id: string; patch?: PatchListItem; binding?: SequencerInstrumentBinding; number: number;
  inputs: Socket[]; outputs: Socket[]; height: number; width: number; edges: Record<SocketEdge, Socket[]>; inserts: string[]; serial: boolean;
};
export type Cable = { key: string; source: Socket; target: Socket; routes: AudioRoute[]; implicit: boolean; lane: number };

export function routingCanvas(bindings: SequencerInstrumentBinding[], patches: PatchListItem[], graph: AudioGraph, sends: MixerState["sends"], exact: boolean, customStages: boolean, layout: Record<string, Point> = {}) {
  const library = new Map(patches.map(p => [p.id, p]));
  const nodes = new Map<string, RoutingNode>();
  function addNode(id: string, patch?: PatchListItem, binding?: SequencerInstrumentBinding, number = 0) {
    if (!nodes.has(id)) nodes.set(id, { id, patch, binding, number, inputs: [], outputs: [], inserts: [], serial: true, width: cardWidth, edges: {left: [], right: [], top: [], bottom: []}, x: 0, y: 0, height: 0 });
  }
  bindings.forEach((b, i) => addNode(b.id, library.get(b.patchId), b, i + 1));
  addNode(MASTER, masterEndpoint);
  addNode(OUTPUT);
  if (graph.masterId) addNode(graph.masterId);
  for (const [child, owner] of Object.entries(graph.insertOwners)) { addNode(child); addNode(owner); }
  const insertOwners = new Set(Object.values(graph.insertOwners));
  const stages = new Set<string>();
  const portKey = (id: string, side: string, stage: string, port = "") => JSON.stringify([id, side, stage, port]);
  const redirects = new Set<string>();
  for (const r of graph.routes) {
    addNode(r.sourceId); addNode(r.targetId);
    stages.add(portKey(r.sourceId, "out", r.sourceStage));
    stages.add(portKey(r.targetId, "in", r.targetStage));
    if (r.kind === "main") redirects.add(portKey(r.sourceId, "out", "strip", r.sourcePort));
  }

  const sockets = new Map<string, Socket>();
  function socket(node: RoutingNode, side: Socket["side"], stage: Socket["stage"], ports: string[], label: string, missing = false) {
    const s: Socket = { edge: side === "out" ? "right" : "left", node: node.id, side, stage, ports, label, missing };
    (side === "in" ? node.inputs : node.outputs).push(s);
    for (const port of ports) sockets.set(portKey(node.id, side, stage, port), s);
    return s;
  }
  for (const node of nodes.values()) {
    const info = node.patch?.audio_interface ?? (node.patch && suggestedInterface(node.patch));
    function addStage(side: Socket["side"], stage: Socket["stage"]) {
      const input = stage === "input";
      const ports = node.id === OUTPUT ? ["left", "right"] : input ? node.patch?.audio_inlet_names ?? [] : outputPorts(node.patch);
      const groups = node.id === OUTPUT ? [{ direction: "input", ports, name: "Stereo" }] : info?.groups ?? [];
      if (!exact) for (const group of groups) {
        if (group.direction !== (input ? "input" : "output") || group.ports.length < 2) continue;
        if (group.ports.every(p => ports.includes(p) && !sockets.has(portKey(node.id, side, stage, p)))) {
          socket(node, side, stage, group.ports, group.name);
        }
      }
      for (const p of ports) if (!sockets.has(portKey(node.id, side, stage, p))) socket(node, side, stage, [p], p);
    }
    addStage("in", "input");
    if (node.id !== OUTPUT) addStage("out", "strip");
    if (node.id !== OUTPUT) {
      const showInserts = customStages || insertOwners.has(node.id);
      if (showInserts || stages.has(portKey(node.id, "out", "raw"))) addStage("out", "raw");
      if (showInserts || stages.has(portKey(node.id, "in", "strip"))) addStage("in", "strip");
    }
  }
  const cables = new Map<string, Cable>();
  const occurrences = new Map<string, number>();
  const lanes = new Map<string, number>();
  function addCable(route: AudioRoute, implicit: boolean) {
    const resolve = (id: string, side: Socket["side"], stage: Socket["stage"], port: string) =>
      sockets.get(portKey(id, side, stage, port)) ?? socket(nodes.get(id)!, side, stage, [port], port, true);
    const source = resolve(route.sourceId, "out", route.sourceStage, route.sourcePort);
    const target = resolve(route.targetId, "in", route.targetStage, route.targetPort);
    const send = sends[route.id];
    const endpoints = [source.node, source.stage, source.ports, target.node, target.stage, target.ports];
    // Pair ordered channels once. Duplicate parallel sends and crossed or partial mappings remain inspectable.
    const offset = source.ports.length === target.ports.length ?
      (target.ports.indexOf(route.targetPort) - source.ports.indexOf(route.sourcePort) + source.ports.length) % source.ports.length :
      [route.sourcePort, route.targetPort];
    const group = [...endpoints, route.kind, implicit, send?.gainDb, send?.tap ?? "post", offset];
    const channel = JSON.stringify([...group, route.sourcePort, route.targetPort]);
    const occurrence = occurrences.get(channel) ?? 0;
    occurrences.set(channel, occurrence + 1);
    const key = JSON.stringify([...group, occurrence]);
    let cable = cables.get(key);
    if (!cable) {
      const path = JSON.stringify(endpoints);
      const index = lanes.get(path) ?? 0;
      lanes.set(path, index + 1);
      const lane = Math.ceil(index / 2) * (index % 2 ? 1 : -1);
      cable = { key, source, target, routes: [], implicit, lane };
      cables.set(key, cable);
    }
    cable.routes.push(route);
  }
  for (const route of graph.routes) addCable(route, false);
  for (const node of nodes.values()) {
    if (!node.patch?.has_direct_output || (node.id === MASTER && graph.masterId !== MASTER)) continue;
    for (const side of ["left", "right"]) {
      const port = "$direct." + side;
      if (!redirects.has(portKey(node.id, "out", "strip", port))) {
        addCable({ id: "", sourceId: node.id, sourcePort: port, sourceStage: "strip", targetId: OUTPUT, targetPort: side, targetStage: "input", kind: "main" }, true);
      }
    }
  }
  for (const node of nodes.values()) {
    if (node.binding || node.id === MASTER) {
      const chain = editableInsertChain(graph, bindings, patches, node.id);
      node.serial = chain !== null;
      node.inserts = chain ?? Object.keys(graph.insertOwners).filter(id => graph.insertOwners[id] === node.id);
    }
  }

  const connections = [...cables.values()];
  const serialCables = connections.filter(cable => {
    const route = cable.routes[0];
    if (route.kind !== "insert") return false;
    const owner = route.sourceStage === "raw" ? route.sourceId : graph.insertOwners[route.sourceId];
    const strip = nodes.get(owner);
    if (!strip?.serial || !strip.inserts.length) return false;
    if (route.sourceStage === "raw") return route.targetStage === "input" && strip.inserts[0] === route.targetId;
    const index = strip.inserts.indexOf(route.sourceId);
    if (index < 0) return false;
    return route.targetStage === "strip"
      ? route.targetId === owner && index + 1 === strip.inserts.length
      : strip.inserts[index + 1] === route.targetId;
  });
  for (const {source, target} of serialCables) {
    source.serialInsert = true;
    target.serialInsert = true;
    if (source.stage === "raw") {
      source.edge = "bottom";
      target.edge = "top";
    } else if (target.stage === "strip") {
      source.edge = "top";
      target.edge = "bottom";
    }
  }
  for (const node of nodes.values()) measureCard(node);
  placeCards(nodes, layout, connections);

  // Use the same reference rectangles for a drag preview and its saved position.
  // Changing socket sides can resize a card, especially in individual-port view.
  function withPositions(positions: Record<string, Point>) {
    const movedSockets = new Map<Socket, Socket>();
    const resized = new Set<string>();
    function face(socket: Socket, edge: SocketEdge) {
      if (edge === socket.edge) return;
      movedSockets.set(socket, {...socket, edge});
      resized.add(socket.node);
    }
    for (const {source, target} of serialCables) {
      if (!positions[source.node] && !positions[target.node]) continue;
      const from = nodes.get(source.node)!, to = nodes.get(target.node)!;
      const edge = facingEdge(from, positions[from.id] ?? from, to, positions[to.id] ?? to, source.edge);
      face(source, edge);
      face(target, oppositeEdge[edge]);
    }
    const updated = new Map(nodes);
    const socket = (s: Socket) => movedSockets.get(s) ?? s;
    for (const node of nodes.values()) {
      const point = positions[node.id] ?? node;
      if (resized.has(node.id)) {
        const copy = {...node, x: point.x, y: point.y, inputs: node.inputs.map(socket), outputs: node.outputs.map(socket)};
        measureCard(copy);
        updated.set(node.id, copy);
      } else if (point.x !== node.x || point.y !== node.y) {
        updated.set(node.id, {...node, ...point});
      }
    }
    const cables = resized.size ? connections.map(c => ({...c, source: socket(c.source), target: socket(c.target)})) : connections;
    return {nodes: updated, cables};
  }
  return {...withPositions(layout), withPositions};
}

// When both directions are clear, retain the chain's natural feed/return or
// inter-processor axis. Near a corner, compare distances in card-sized units.
function facingEdge(from: RoutingNode, a: Point, to: RoutingNode, b: Point, preferred: SocketEdge): SocketEdge {
  const dx = b.x + to.width / 2 - a.x - from.width / 2;
  const dy = b.y + to.height / 2 - a.y - from.height / 2;
  const x = Math.abs(dx) / ((from.width + to.width) / 2);
  const y = Math.abs(dy) / ((from.height + to.height) / 2);
  const vertical = (x >= 1 && y >= 1) || x === y
    ? preferred === "top" || preferred === "bottom" : y > x;
  if (dx === 0 && dy === 0) return preferred;
  return vertical ? (dy > 0 ? "bottom" : "top") : (dx > 0 ? "right" : "left");
}

function measureCard(node: RoutingNode) {
  node.edges = {left: [], right: [], top: [], bottom: []};
  // Keep each owner's feed before its return on any shared edge, matching the
  // processor's input/output order even when the chain runs right to left.
  const sockets = [...node.inputs.filter(s => s.stage !== "strip"), ...node.outputs, ...node.inputs.filter(s => s.stage === "strip")];
  for (const socket of sockets) node.edges[socket.edge].push(socket);
  const {top, bottom, left, right} = node.edges;
  node.width = Math.max(cardWidth, 94 * Math.max(top.length, bottom.length));
  const rows = Math.max(left.length, right.length);
  node.height = rows ? firstSocketY + 20 + (rows - 1) * rowHeight : 65;
  if (top.length) node.height += railHeight;
  if (bottom.length) node.height += railHeight;
  if (node.binding || node.id === MASTER) node.height += 28 + node.inserts.length * 26;
}

type CardGroup = { node: RoutingNode; width: number; height: number; children: CardGroup[] };

function placeCards(nodes: Map<string, RoutingNode>, layout: Record<string, Point>, cables: Cable[]) {
  const gap = 64;
  const grouped = new Set<string>();
  const owned = new Set([...nodes.values()].filter(n => n.serial).flatMap(n => n.inserts));
  function group(node: RoutingNode): CardGroup {
    grouped.add(node.id);
    const children: CardGroup[] = [];
    for (const id of node.serial ? node.inserts : []) {
      if (!grouped.has(id)) children.push(group(nodes.get(id)!));
    }
    const rowWidth = children.reduce((sum, child) => sum + child.width + gap, -gap);
    return { node, children, width: Math.max(node.width, rowWidth),
      height: node.height + (children.length ? gap + Math.max(...children.map(child => child.height)) : 0) };
  }
  const columns: CardGroup[][] = [[], [], [], []];
  function addRoot(node: RoutingNode) {
    const column = node.id === OUTPUT ? 3 : node.id === MASTER ? 2 : node.inputs.some(s => s.stage === "input") ? 1 : 0;
    columns[column].push(group(node));
  }
  for (const n of nodes.values()) if (!owned.has(n.id)) addRoot(n);
  for (const n of nodes.values()) if (!grouped.has(n.id)) addRoot(n);

  const incoming = new Map<string, Set<string>>();
  for (const {source, target, routes} of cables) {
    if (routes[0].kind === "insert") continue;
    if (!incoming.has(target.node)) incoming.set(target.node, new Set());
    incoming.get(target.node)!.add(source.node);
  }
  const positioned = new Set<string>();
  const pinned = [...nodes.values()].filter(n => Object.prototype.hasOwnProperty.call(layout, n.id));
  for (const n of pinned) Object.assign(n, layout[n.id]);
  const placed = [...pinned].sort((a, b) => a.y - b.y);
  function place(g: CardGroup, left: number, top: number) {
    const n = g.node;
    if (!Object.prototype.hasOwnProperty.call(layout, n.id)) {
      n.x = left + (g.width - n.width) / 2;
      n.y = top;
      for (const other of placed) {
        if (n.x < other.x + other.width + 12 && n.x + n.width + 12 > other.x &&
            n.y < other.y + other.height + 12 && n.y + n.height + 12 > other.y) n.y = other.y + other.height + gap;
      }
      if (pinned.length) {
        placed.push(n);
        placed.sort((a, b) => a.y - b.y);
      }
    }
    positioned.add(n.id);
    const rowWidth = g.children.reduce((sum, child) => sum + child.width + gap, -gap);
    let x = n.x + (n.width - rowWidth) / 2;
    for (const child of g.children) {
      place(child, x, n.y + n.height + gap);
      x += child.width + gap;
    }
  }
  let x = 24;
  for (const column of columns.filter(c => c.length)) {
    const width = Math.max(...column.map(g => g.width));
    let y = 24;
    const aligned = column.map(g => {
      const sources = [...incoming.get(g.node.id) ?? []].filter(id => positioned.has(id));
      const targetY = sources.length ? sources.reduce((total, id) => total + nodes.get(id)!.y, 0) / sources.length : 24;
      return {g, targetY};
    }).sort((a, b) => a.targetY - b.targetY);
    for (const {g, targetY} of aligned) {
      y = Math.max(y, targetY);
      place(g, x + (width - g.width) / 2, y);
      y += g.height + gap;
    }
    x += width + 100;
  }
}

export function socketPoint(node: RoutingNode, socket: Socket, position: Point = node): Point {
  const edge = node.edges[socket.edge];
  const index = edge.indexOf(socket);
  if (socket.edge === "top" || socket.edge === "bottom") {
    return { x: position.x + node.width * (index + 0.5) / edge.length,
      y: position.y + (socket.edge === "bottom" ? node.height : 0) };
  }
  return { x: position.x + (socket.edge === "right" ? node.width : 0),
    y: position.y + (node.edges.top.length ? railHeight : 0) + firstSocketY + index * rowHeight };
}

export type CableGesture =
  | { mode: "add"; socket: Socket; kind: Exclude<AudioRoute["kind"], "insert"> }
  | { mode: "source" | "target"; socket: Socket; routes: AudioRoute[] };

export function acceptsSocket(gesture: CableGesture, socket: Socket) {
  if (socket.missing || socket.side === gesture.socket.side) return false;
  if (gesture.mode === "add") {
    return gesture.socket.ports.length === socket.ports.length && (gesture.kind === "custom" || socket.stage === "input");
  }
  return gesture.routes.length === socket.ports.length;
}

/** Reconnecting edits only the chosen endpoint. The other mapping and all per-route controls survive. */
export function connectSockets(gesture: CableGesture, socket: Socket): AudioRoute[] {
  if (!acceptsSocket(gesture, socket)) return [];
  if (gesture.mode === "add") {
    const source = gesture.socket;
    return source.ports.map((port, i) => ({
      id: crypto.randomUUID(), sourceId: source.node, sourcePort: port, sourceStage: source.stage as AudioRoute["sourceStage"],
      targetId: socket.node, targetPort: socket.ports[i], targetStage: socket.stage as AudioRoute["targetStage"], kind: gesture.kind
    }));
  }
  return gesture.routes.map((r, i) => gesture.mode === "source" ? {
    ...r, sourceId: socket.node, sourcePort: socket.ports[i], sourceStage: socket.stage as AudioRoute["sourceStage"]
  } : { ...r, targetId: socket.node, targetPort: socket.ports[i], targetStage: socket.stage as AudioRoute["targetStage"] });
}

export function withRoutingEdit(graph: AudioGraph, routes: AudioRoute[], replace: boolean): AudioGraph {
  if (!replace) return { ...graph, routes: [...graph.routes, ...routes] };
  const changes = new Map(routes.map(r => [r.id, r]));
  return { ...graph, routes: graph.routes.map(r => changes.get(r.id) ?? r) };
}
