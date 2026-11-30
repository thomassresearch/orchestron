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
