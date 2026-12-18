import { expect, it } from "vitest";
import { audioTemplate } from "./audioTemplates";
import { toPatchListItem } from "./patchCatalog";
import { useAppStore } from "../store/useAppStore";
import { buildPerformanceExportPayload, parsePerformanceExportPayload, planPatchImports, resolveImportedPerformanceConfig } from "./bundleImportExport";
import { buildSequencerConfigSnapshot, defaultSequencerState } from "../store/appStoreModel";
import { migrateClipArrangement } from "./clipArranger/migration";
import { emptyClipHistory, recordClipEdit } from "./clipArranger/history";
import { emptyArrangerHistory } from "../store/arrangerHistory";

function bundle() {
  return buildPerformanceExportPayload({ snapshot: useAppStore.getState().buildSequencerConfigSnapshot(),
    selectedPatches: [audioTemplate("empty")], performanceName: "Song", performanceDescription: "" }).payload;
}

it("passes sample maps, cartridges and managed patch references into the CSD request", () => {
  const snapshot = useAppStore.getState().buildSequencerConfigSnapshot();
  const patch = audioTemplate("empty");
  const item = { id: "rack", patchId: patch.id, midiChannel: 1 };
  snapshot.instruments = [
    { ...item, sampleMap: { version: 1, entries: [{ note: 60, assetId: "kick" }] } },
    { ...item, id: "synth", dx7Banks: { "1": { name: "voices.syx", data: "AQ==" } } }
  ];
  patch.graph.ui_layout = Object.fromEntries(["gen_nodes", "sfload_nodes", "adsyn_nodes"].map(key =>
    [key, { node: { sampleAsset: { stored_name: key } } }]));
  const { payload } = buildPerformanceExportPayload({ snapshot, selectedPatches: [patch],
    performanceName: "Song", performanceDescription: "", purpose: "csd" });
  expect(payload.performance.config.instruments).toMatchObject(snapshot.instruments);
  expect(payload.patch_definitions[0].graph.ui_layout).toEqual(patch.graph.ui_layout);
});

it.each(["waveguide_string", "stereo_capture", "granular_clouds", "swept_gate", "fm6_voice", "fm_dx7", "midi_legato"])(
  "submits the %s opcode for backend companion selection", opcode => {
    const patch = audioTemplate("empty");
    patch.graph.nodes = [{ id: "voice", opcode, params: {}, position: { x: 0, y: 0 } }];
    const { payload } = buildPerformanceExportPayload({ snapshot: useAppStore.getState().buildSequencerConfigSnapshot(),
      selectedPatches: [patch], performanceName: "Song", performanceDescription: "", purpose: "csd" });
    expect(payload.patch_definitions[0].graph.nodes).toEqual(patch.graph.nodes);
  }
);

it("rejects ambiguous and malformed definitions instead of silently dropping them", () => {
  const exported = bundle();
  expect(() => parsePerformanceExportPayload({ ...exported, patch_definitions: [{ name: "Broken" }] })).toThrow(/invalid/);
  expect(() => parsePerformanceExportPayload({ ...exported, patch_definitions: [...exported.patch_definitions, ...exported.patch_definitions] })).toThrow(/duplicate/);
});

it("resolves the rack from a staged performance preview without sequencer data", () => {
  const preview = parsePerformanceExportPayload({
    format: "orchestron.performance",
    version: 1,
    performance: {
      name: "Song", description: "",
      config: { version: 37, instruments: [{ patchId: "source", patchName: "Bass" }] }
    },
    patch_definitions: [{
      sourcePatchId: "source", name: "Bass", schema_version: 1,
      graph: { nodes: [], connections: [], ui_layout: {} }
    }]
  })!;
  const { plan, catalog, patchIdMap } = planPatchImports(preview.patch_definitions, [], new Map());
  for (const mapping of [patchIdMap, new Map<string, string>()]) {
    const resolved = resolveImportedPerformanceConfig(preview, mapping, catalog);
    expect(resolved.instruments[0].patchId).toBe(plan.patches[0].id);
  }
  expect(preview.performance.config.instruments[0].patchId).toBe("source");
});

it("plans destination IDs before remapping performance references", () => {
  const exported = bundle();
  const source = exported.patch_definitions[0].sourcePatchId;
  exported.performance.config.instruments = [{ id: "rack", patchId: source, midiChannel: 1 }];
  const { plan, catalog, patchIdMap } = planPatchImports(exported.patch_definitions, [], new Map());
  const resolved = resolveImportedPerformanceConfig(exported, patchIdMap, catalog);
  expect(plan.patches[0].sourcePatchId).toBe(source);
  expect(resolved.instruments[0].patchId).toBe(plan.patches[0].id);
  expect(catalog[0].id).toBe(plan.patches[0].id);
});

it("omits undo history only from CSD requests while preserving music, native exports and the source snapshot", () => {
  const state = defaultSequencerState();
  state.tracks[0].padLoopEnabled = true;
  state.tracks[0].padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  const before = migrateClipArrangement(state).model!;
  const after = structuredClone(before);
  after.revision++;
  after.lanes[0].clips[0].name = "Renamed phrase";
  state.clipArrangement = after;
  state.clipHistory = recordClipEdit(emptyClipHistory(), before, after, "Rename");
  const snapshot = buildSequencerConfigSnapshot(state, []);
  snapshot.arrangerHistory = emptyArrangerHistory();
  const original = structuredClone(snapshot);
  const params = { snapshot, selectedPatches: [], performanceName: "With history", performanceDescription: "" };

  const native = buildPerformanceExportPayload(params).payload;
  const csd = buildPerformanceExportPayload({ ...params, purpose: "csd" }).payload;
  const expected = structuredClone(original);
  delete expected.sequencer.clipHistory;
  delete expected.arrangerHistory;

  expect(csd.performance.config.sequencer).not.toHaveProperty("clipHistory");
  expect(csd.performance.config).not.toHaveProperty("arrangerHistory");
  expect(csd.performance.config).toEqual(expected);
  expect(native.performance.config).toEqual(original);
  expect(snapshot).toEqual(original);
  expect(native.performance.config.sequencer.clipHistory?.entries).toHaveLength(1);
  expect(buildPerformanceExportPayload({ ...params, purpose: "native" }).payload.performance.config).toEqual(original);
});


it("binds both reuse and overwrite choices to the catalog revision shown in the dialog", () => {
  const incoming = bundle().patch_definitions[0];
  const destination = toPatchListItem({ ...audioTemplate("empty"), id: "existing", name: incoming.name, updated_at: "revision" });
  const replace = planPatchImports([incoming], [destination], new Map());
  expect(replace.plan.patches[0]).toMatchObject({ id: destination.id, type: "update", expected_updated_at: "revision" });
  const reuse = planPatchImports([incoming], [destination], new Map(), false);
  expect(reuse.plan.patches).toEqual([]);
  expect(reuse.plan.reusedPatches).toEqual([{ id: destination.id, sourcePatchId: incoming.sourcePatchId,
    expected_updated_at: "revision" }]);
  expect(reuse.patchIdMap.get(incoming.sourcePatchId)).toBe("existing");
});

it("pins revisions of matched active and Undo-only assignments even without definitions", () => {
  const preview = parsePerformanceExportPayload({
    format: "orchestron.performance", version: 1,
    performance: { name: "Song", config: { version: 37, instruments: [
      { patchId: "local", patchName: "Keys" }, { patchId: "local", patchName: "Keys" }
    ] } },
    historyBindings: [{ patchId: "foreign", patchName: "Kit" }, { patchId: "missing", patchName: "Keys" }]
  })!;
  const item = (id: string, name: string) => toPatchListItem({
    ...audioTemplate("empty"), id, name, is_template: false, updated_at: id + "-version"
  });
  const library = [item("other", "Keys"), item("local", "Keys"), item("drums", "Kit")];
  const { plan, patchIdMap } = planPatchImports([], library, new Map(), false, preview);
  expect(plan.reusedPatches).toEqual([
    { sourcePatchId: "local", id: "local", expected_updated_at: "local-version" },
    { sourcePatchId: "foreign", id: "drums", expected_updated_at: "drums-version" }
  ]);
  expect(patchIdMap.get("foreign")).toBe("drums");
  expect(resolveImportedPerformanceConfig(preview, patchIdMap, library).instruments.map(x => x.patchId))
    .toEqual(["local", "local"]);
});
