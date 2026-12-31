import { readSinger } from "./singer";
import { channelFields } from "./effectMidi";
import { audioFeedbackDiagnostics } from "./audioFeedback";
import type { AudioGraph, AudioInterface, AudioRoute, MixerState, MixerStrip, PatchListItem, SequencerInstrumentBinding } from "../types";

export const MASTER = "$master";
/** Display/port metadata only: never added to the patch library or rack. */
export const masterEndpoint: PatchListItem = {
  id: MASTER, name: "Master", description: "", is_template: false, always_on: true,
  instrument_type: "continuous", schema_version: 1, updated_at: "",
  audio_inlet_names: ["left", "right"], audio_outlet_names: [], has_direct_output: true,
  audio_interface: { role: "output", mainInput: "input", mainOutput: "output", groups: [
    { id: "input", name: "Stereo Input", direction: "input", layout: "stereo", ports: ["left", "right"], purpose: "main" },
    { id: "output", name: "Audio Output", direction: "output", layout: "stereo", ports: ["$direct.left", "$direct.right"], purpose: "main" }
  ] }
};
export const emptyAudioGraph = (): AudioGraph => ({ routes: [], masterId: MASTER, insertOwners: {} });
export const emptyMixer = (): MixerState => ({ strips: {}, sends: {} });
export const mixerMidiChannel = (mixer: MixerState, instrumentChannel?: number) =>
  instrumentChannel || (mixer.midiChannel ?? 16);
export function hasMixerMidi(mixer?: MixerState) {
  return !!mixer && ((mixer.midiChannel ?? 16) !== 16 ||
    Object.values(mixer.strips ?? {}).some(s => s.gainCC != null || s.balanceCC != null) ||
    Object.values(mixer.sends ?? {}).some(s => s.gainCC != null));
}
/** Drop disabled MIDI fields so legacy-format snapshots stay readable by older mixers. */
export function snapshotMixer(mixer: MixerState): MixerState {
  const snapshot = structuredClone(mixer);
  if (snapshot.midiChannel === 16) delete snapshot.midiChannel;
  for (const strip of Object.values(snapshot.strips)) {
    if (strip.gainCC == null) delete strip.gainCC;
    if (strip.balanceCC == null) delete strip.balanceCC;
  }
  for (const send of Object.values(snapshot.sends)) if (send.gainCC == null) delete send.gainCC;
  return snapshot;
}
export const defaultStrip = (): MixerStrip => ({ gainDb: 0, balance: 0, mute: false, solo: false });
export const legacyGainDb = (level?: number): number => 20 * Math.log10(Math.max(1, Math.min(10, level ?? 10)) / 10);
export const newRoute = (route: Omit<AudioRoute, "id">): AudioRoute => ({ ...route, id: crypto.randomUUID() });
export function outputPorts(patch?: PatchListItem): string[] {
  return [...(patch?.audio_outlet_names ?? []), ...(patch?.has_direct_output ? ["$direct.left", "$direct.right"] : [])];
}
/** The engine redirects each direct channel separately, including the internal Master's outputs. */
export function stripDestinations(id: string, patch: PatchListItem | undefined, graph: AudioGraph) {
  const routes = graph.routes.filter(route => route.sourceId === id && route.kind !== "insert");
  const destinations = new Set(routes.map(route => route.targetId));
  const hasImplicitOutput = (id === MASTER || patch?.has_direct_output) && ["$direct.left", "$direct.right"].some(port =>
    !routes.some(route => route.sourcePort === port && route.kind === "main"));
  if (hasImplicitOutput) destinations.add("$output");
  return [...destinations];
}
export function mainPorts(patch: PatchListItem | undefined, direction: "input" | "output"): string[] {
  const info = patch?.audio_interface;
  const group = info?.groups.find((g) => g.id === (direction === "input" ? info.mainInput : info.mainOutput));
  return group?.ports ?? (direction === "input" ? patch?.audio_inlet_names ?? [] : outputPorts(patch));
}
export function stereoSide(name: string, names: string[]): "left" | "right" | null {
  const n = name.toLowerCase();
  if (n === "l" || n.endsWith("left") || (n.endsWith("l") && names.some((s) => s.toLowerCase() === n.slice(0, -1) + "r"))) return "left";
  if (n === "r" || n.endsWith("right") || (n.endsWith("r") && names.some((s) => s.toLowerCase() === n.slice(0, -1) + "l"))) return "right";
  return null;
}
/** This compatibility resolver is used only when upgrading an old document. */
export function legacyInlet(source: string, outlets: string[], inlets: string[]): string {
  if (inlets.includes(source)) return source;
  const side = stereoSide(source, outlets);
  const matching = side && (inlets.find((p) => p.toLowerCase() === side) ?? inlets.find((p) => p.toLowerCase() === side[0]));
  return matching || (outlets.length === inlets.length ? inlets[outlets.indexOf(source)] : undefined) || inlets[0] || "$missing";
}
/** Validate shape and scalars on import; keep unresolved references for repair. */
export function validateAudioState(graph: AudioGraph, mixer: MixerState): void {
  const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  if (!object(graph) || !Array.isArray(graph.routes) || graph.routes.length > 1024 || !object(graph.insertOwners) || (graph.masterId != null && typeof graph.masterId !== "string")) throw new Error("Invalid audio graph");
  const ids = new Set<string>();
  for (const route of graph.routes) {
    if (!object(route) || [route.id, route.sourceId, route.sourcePort, route.targetId, route.targetPort].some((v) => typeof v !== "string" || !v || v.length > 128) || ids.has(route.id) || !["main", "send", "insert", "custom"].includes(route.kind) || !["raw", "strip"].includes(route.sourceStage) || !["input", "strip"].includes(route.targetStage)) throw new Error("Invalid or duplicate audio route");
    ids.add(route.id);
  }
  if (!object(mixer) || !object(mixer.strips) || !object(mixer.sends) || Object.keys(mixer.strips).filter(id => id !== MASTER).length > 64 || Object.keys(mixer.sends).length > 1024) throw new Error("Invalid mixer state");
  const cc = (value?: number | null) => value == null || (Number.isInteger(value) && value >= 0 && value <= 119);
  if (mixer.midiChannel !== undefined && (!Number.isInteger(mixer.midiChannel) || mixer.midiChannel < 1 || mixer.midiChannel > 16)) throw new Error("Invalid mixer MIDI channel");
  const gain = (value: unknown, max: number) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= -60 && value <= max);
  for (const strip of Object.values(mixer.strips)) if (!object(strip) || !cc(strip.gainCC) || !cc(strip.balanceCC) || !gain(strip.gainDb, 12) || !Number.isFinite(strip.balance) || Math.abs(strip.balance) > 1 || typeof strip.mute !== "boolean" || typeof strip.solo !== "boolean" || (strip.bypass !== undefined && typeof strip.bypass !== "boolean")) throw new Error("Invalid mixer strip");
  for (const send of Object.values(mixer.sends)) if (!object(send) || !cc(send.gainCC) || !gain(send.gainDb, 6) || !["pre", "post"].includes(send.tap)) throw new Error("Invalid mixer send");
}
export function migrateAudio(bindings: SequencerInstrumentBinding[], patches: PatchListItem[], graph?: AudioGraph, mixer?: MixerState) {
  if (graph) validateAudioState(graph, mixer ?? emptyMixer());
  if (graph) return { audioGraph: { ...structuredClone(graph), masterId: graph.masterId ?? MASTER }, mixer: structuredClone(mixer ?? emptyMixer()), migrationNotice: false };
  const audioGraph = emptyAudioGraph();
  const result = emptyMixer();
  const byId = new Map(bindings.map((b) => [b.id, patches.find((p) => p.id === b.patchId)]));
  for (const binding of bindings) {
    result.strips[binding.id] = { ...defaultStrip(), gainDb: legacyGainDb(binding.level) };
    const routes = [...binding.effectRoutes];
    for (const sourceId of binding.effectSourceIds) {
      if (!routes.some((r) => r.sourceId === sourceId)) {
        for (const channel of byId.get(sourceId)?.audio_outlet_names ?? ["$missing"]) routes.push({ sourceId, channel });
      }
    }
    for (const route of routes) {
      const r = newRoute({ sourceId: route.sourceId, sourcePort: route.channel, targetId: binding.id,
        targetPort: legacyInlet(route.channel, byId.get(route.sourceId)?.audio_outlet_names ?? [], byId.get(binding.id)?.audio_inlet_names ?? []),
        kind: "custom", sourceStage: "strip", targetStage: "input" });
      audioGraph.routes.push(r);
      result.sends[r.id] = { gainDb: 0, tap: "post" };
    }
  }
  return { audioGraph, mixer: result, migrationNotice: bindings.length > 0 };
}
export function cleanBindings(bindings: SequencerInstrumentBinding[]) {
  return bindings.map((b) => ({ id: b.id, patchId: b.patchId, ...readSinger(b.singer), ...(b.dx7Banks ? { dx7Banks: structuredClone(b.dx7Banks) } : {}), ...(b.sampleMap ? { sampleMap: structuredClone(b.sampleMap) } : {}), midiChannel: b.midiChannel, ...channelFields(b.controllerMidiChannel, b.midiChannel), performanceControllerValues: { ...b.performanceControllerValues }, ...(b.performanceControllerMidiCCs ? { performanceControllerMidiCCs: { ...b.performanceControllerMidiCCs } } : {}) }));
}
export function suggestedInterface(patch: PatchListItem): AudioInterface {
  const groups = (["input", "output"] as const).flatMap((direction) => {
    const ports = direction === "input" ? patch.audio_inlet_names : outputPorts(patch);
    const left = ports.find((p) => stereoSide(p, ports) === "left");
    const right = ports.find((p) => stereoSide(p, ports) === "right");
    return left && right ? [{ id: `${direction}-stereo`, name: `Stereo ${direction}`, direction, layout: "stereo" as const, ports: [left, right], purpose: "main" as const }] : [];
  });
  return { role: "custom", groups, mainInput: groups.find((g) => g.direction === "input")?.id, mainOutput: groups.find((g) => g.direction === "output")?.id };
}

/** Structural preview; backend resolution remains authoritative for playback/export. */
export function audioGraphDiagnostics(bindings: SequencerInstrumentBinding[], patches: PatchListItem[], graph: AudioGraph): import("../types").AudioDiagnostic[] {
  const byId = new Map(bindings.map((b) => [b.id, patches.find((p) => p.id === b.patchId)]));
  byId.set(MASTER, masterEndpoint);
  const result: import("../types").AudioDiagnostic[] = [];
  for (const [processor, owner] of Object.entries(graph.insertOwners)) {
    const exists = (id: string) => id === MASTER ? graph.masterId === MASTER : !!byId.get(id);
    if (!exists(processor) || !exists(owner) || processor === owner) {
      result.push({
        code: "invalid_insert_owner", severity: "error",
        instanceId: processor, instanceIds: [processor, owner],
        message: `${byId.get(processor)?.name ?? processor} → ${byId.get(owner)?.name ?? owner}`
      });
    }
  }
  if (graph.masterId && graph.masterId !== MASTER && !byId.get(graph.masterId)) result.push({code:"missing_master",severity:"error",instanceId:graph.masterId,message:graph.masterId});
  for (const binding of bindings) {
    const patch = byId.get(binding.id);
    if (!patch) result.push({code:"missing_patch",severity:"error",instanceId:binding.id,message:binding.patchId});
  }
  for (const route of graph.routes) {
    const source = byId.get(route.sourceId), target = byId.get(route.targetId);
    if (!source || !outputPorts(source).includes(route.sourcePort) || (route.targetId === "$output" ? !["left","right"].includes(route.targetPort) : !target || !(route.targetStage === "strip" ? outputPorts(target) : target.audio_inlet_names).includes(route.targetPort))) {
      result.push({code:"broken_route",severity:"error",instanceId:route.sourceId,instanceIds:[route.sourceId,route.targetId],routeId:route.id,message:`${route.sourcePort} → ${route.targetPort}`});
    }
  }
  result.push(...previewAudioFeedback(bindings, patches, graph));
  return result;
}

/** Visible mixer feedback stays current even while the general diagnostics panel is closed. */
export function previewAudioFeedback(bindings: SequencerInstrumentBinding[], patches: PatchListItem[], graph: AudioGraph) {
  const edges: [string, string][] = [];
  const byId = new Map(bindings.map(b => [b.id, patches.find(p => p.id === b.patchId)]));
  byId.set(MASTER, masterEndpoint);
  for (const [id, patch] of byId) {
    if (outputPorts(patch).some(port => !graph.routes.some(r => r.targetId === id && r.targetStage === "strip" && r.targetPort === port))) {
      edges.push([`raw:${id}`, `strip:${id}`]);
    }
  }
  for (const route of graph.routes) {
    edges.push([`${route.sourceStage}:${route.sourceId}`, `${route.targetStage === "input" ? "raw" : "strip"}:${route.targetId}`]);
  }
  return audioFeedbackDiagnostics(bindings, patches, graph, edges);
}
