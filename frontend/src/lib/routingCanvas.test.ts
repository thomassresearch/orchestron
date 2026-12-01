import { expect, it } from "vitest";
import { audioTemplate } from "./audioTemplates";
import { emptyAudioGraph, MASTER } from "./audioRouting";
import { wireInsertChain } from "./insertRouting";
import { toPatchListItem } from "./patchCatalog";
import { routingCanvas, socketPoint } from "./routingCanvas";
import { routingCablePaths } from "./routingCablePaths";
import type { AudioRoute } from "../types";

const source = toPatchListItem(audioTemplate("instrument"));
const effect = toPatchListItem(audioTemplate("effect"));
const patches = [source, effect];
const bindings = ["keys", "bass", "delay", "filter", "nested"].map((id, i) => ({
  id, patchId: i < 2 ? source.id : effect.id, midiChannel: i + 1, level: 10, effectSourceIds: [], effectRoutes: []
}));

it.each([false, true])("lays out nested serial inserts and their facing sockets in signal order (individual ports %s)", exact => {
  let graph = wireInsertChain(emptyAudioGraph(), bindings, patches, "keys", ["delay", "filter"]);
  graph = wireInsertChain(graph, bindings, patches, "delay", ["nested"]);
  const {nodes, cables} = routingCanvas(bindings, patches, graph, {}, exact, false);
  const owner = nodes.get("keys")!, first = nodes.get("delay")!, last = nodes.get("filter")!, child = nodes.get("nested")!;
  expect(first.y).toBeGreaterThan(owner.y + owner.height);
  expect(last.y).toEqual(first.y);
  expect(last.x).toBeGreaterThan(first.x + first.width);
  expect(child.y).toBeGreaterThan(first.y + first.height);
  for (const c of cables.filter(c => c.routes[0].kind === "insert")) {
    const a = socketPoint(nodes.get(c.source.node)!, c.source);
    const b = socketPoint(nodes.get(c.target.node)!, c.target);
    if (c.source.stage === "raw") {
      expect([c.source.edge, c.target.edge]).toEqual(["bottom", "top"]);
      expect(a.y).toBeLessThan(b.y);
    } else if (c.target.stage === "strip") {
      expect([c.source.edge, c.target.edge]).toEqual(["top", "bottom"]);
      expect(a.y).toBeGreaterThan(b.y);
    } else {
      expect([c.source.edge, c.target.edge]).toEqual(["right", "left"]);
      expect(a.x).toBeLessThan(b.x);
    }
  }
});

it("gives overlapping Main and Send detours distinct, selectable runs, including across different sockets", () => {
  const routes: AudioRoute[] = [];
  for (const [sourceId, kind] of [["keys", "main"], ["keys", "send"], ["bass", "main"]] as const) {
    for (const port of ["left", "right"]) routes.push({
      id: sourceId + kind + port, sourceId, sourcePort: port, sourceStage: "strip",
      targetId: MASTER, targetPort: port, targetStage: "input", kind
    });
  }
  const layout = { keys: {x: 0, y: 180}, bass: {x: 30, y: 390}, delay: {x: 350, y: 120}, [MASTER]: {x: 690, y: 70} };
  const model = routingCanvas(bindings.slice(0, 3), patches, {...emptyAudioGraph(), routes}, {}, false, false, layout);
  const paths = routingCablePaths(model.cables, model.nodes, {});
  const runs = model.cables.filter(c => !c.implicit).map(c => {
    const segment = / L [-\d.]+ ([-\d.]+)/.exec(paths.get(c.key)!);
    expect(segment).toBeTruthy();
    return Number(segment![1]);
  }).sort((a, b) => a - b);
  expect(runs).toHaveLength(3);
  expect(runs[1] - runs[0]).toBeGreaterThanOrEqual(16);
  expect(runs[2] - runs[1]).toBeGreaterThanOrEqual(16);
  expect(model.nodes.get("keys")).toMatchObject(layout.keys);
});

it.each([false, true])("keeps preview, saved positions and signal order in sync as a chain turns corners (individual ports %s)", exact => {
  const graph = wireInsertChain(emptyAudioGraph(), bindings, patches, "keys", ["delay", "filter", "nested"]);
  const layout = {
    keys: {x: 480, y: 60}, delay: {x: 20, y: 60},
    filter: {x: 20, y: 390}, nested: {x: 480, y: 390}
  };
  const automatic = routingCanvas(bindings, patches, graph, {}, exact, false);
  const preview = automatic.withPositions(layout);
  const saved = routingCanvas(bindings, patches, graph, {}, exact, false, layout);
  const expected = {
    keys: ["left", "right"], delay: ["bottom", "top"],
    filter: ["right", "left"], nested: ["top", "bottom"]
  };
  for (const model of [preview, saved]) {
    const insert = model.cables.filter(c => c.routes[0].kind === "insert");
    expect(insert.flatMap(c => c.routes)).toEqual(graph.routes);
    const paths = routingCablePaths(model.cables, model.nodes, {});
    for (const c of insert) {
      expect([c.source.edge, c.target.edge]).toEqual(expected[c.source.node as keyof typeof expected]);
      const node = model.nodes.get(c.source.node)!;
      expect(node).toMatchObject(layout[c.source.node as keyof typeof layout]);
      const socket = socketPoint(node, c.source);
      expect(paths.get(c.key)).toMatch(new RegExp('^M ' + socket.x + ' ' + socket.y + ' '));
    }
  }
  expect(automatic.cables.find(c => c.source.stage === "raw")!.source.edge).toBe("bottom");
});

it.each([["left", -350], ["right", 350]] as const)("keeps a side-by-side feed and return in matching order on the %s", (edge, x) => {
  const graph = wireInsertChain(emptyAudioGraph(), bindings, patches, "keys", ["delay"]);
  const model = routingCanvas(bindings, patches, graph, {}, true, false, {keys: {x: 0, y: 0}, delay: {x, y: 0}});
  const source = model.nodes.get("keys")!, effect = model.nodes.get("delay")!;
  const levels = model.cables.filter(c => c.routes[0].kind === "insert").map(c => {
    const feed = c.source.node === source.id;
    const ownerJack = feed ? c.source : c.target, effectJack = feed ? c.target : c.source;
    expect(ownerJack.edge).toBe(edge);
    expect(effectJack.edge).toBe(edge === "left" ? "right" : "left");
    return [socketPoint(source, ownerJack).y, socketPoint(effect, effectJack).y];
  });
  expect(levels).toHaveLength(4);
  for (let i = 1; i < levels.length; i++) {
    expect(levels[i][0]).toBeGreaterThan(levels[i - 1][0]);
    expect(levels[i][1]).toBeGreaterThan(levels[i - 1][1]);
  }
});
