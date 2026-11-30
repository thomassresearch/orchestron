import type { SequencerState } from "../../types";
import { equalContent } from "./comparison";
import { arrangementTimings, sourceKeys } from "./migration";
import { clipWindows, definitionMap, localBeatTicks, newClipId, type Clip, type ClipArrangement, type ClipLane, type ContentItem } from "./model";
import { laneFor, pasteClipRange, type ClipSection } from "./operations";

function trackContext(state: SequencerState, lane: ClipLane) {
  const track = state[sourceKeys[lane.source]].find(t => t.id === lane.id);
  if (!track) throw Error(lane.id);
  return {
    name: track.name,
    beatTicks: localBeatTicks("timing" in track ? track.timing : undefined),
    stepsPerBeat: "timing" in track ? track.timing.stepsPerBeat : undefined,
    drumRows: "rows" in track ? track.rows : [],
    controllerMode: "controllerMode" in track ? track.controllerMode : undefined,
    controllerNumber: "controllerNumber" in track && !track.automationTarget ? track.controllerNumber : undefined,
    automation: "automationTarget" in track && track.automationTarget
      ? [track.automationTarget.instrumentId, ...[...track.automationTarget.controllerNodeIds].sort()] : [],
  };
}

export function selectedClipSection(model: ClipArrangement, ids: ReadonlySet<string>): ClipSection {
  let start = Infinity, end = 0, found = 0;
  const lanes = model.lanes.flatMap(lane => {
    const clips: Clip[] = [];
    for (const window of clipWindows(lane)) {
      if (!ids.has(window.clip.id)) continue;
      found++;
      start = Math.min(start, window.clip.start);
      end = Math.max(end, window.end);
      clips.push(...window.parts);
    }
    return clips.length ? [{ id: lane.id, clips }] : [];
  });
  if (!found || found !== ids.size) throw Error("The clip selection has changed.");
  return { length: end - start, lanes: lanes.map(l => ({ ...l, clips: l.clips.map(c => ({ ...c, start: c.start - start })) })) };
}

export function captureClips(model: ClipArrangement, state: SequencerState, section: ClipSection) {
  const lanes = section.lanes.map(({ id, clips }) => {
    const lane = laneFor(model, id), definitions = definitionMap(lane);
    const used = new Set<string>(), profiles = new Set<string>();
    function visit(items: ContentItem[]) {
      for (const item of items) {
        if (!("definitionId" in item) || used.has(item.definitionId)) continue;
        const definition = definitions.get(item.definitionId);
        if (!definition) throw Error("Missing clip definition.");
        used.add(definition.id);
        if (definition.transposeProfileId) profiles.add(definition.transposeProfileId);
        if (definition.kind !== "pattern") visit(definition.children);
      }
    }
    clips.forEach(c => visit(c.children));
    const capturedDefinitions = lane.definitions.filter(d => used.has(d.id));
    const presetIds = new Set(capturedDefinitions.flatMap(d => d.kind === "pattern" && d.source === "arpeggiator" && d.presetId ? [d.presetId] : []));
    return { id, clips, source: lane.source, context: trackContext(state, lane),
      definitions: capturedDefinitions, presets: state.arpeggiatorPresets.filter(p => presetIds.has(p.id)),
      profiles: lane.transposeProfiles?.filter(p => profiles.has(p.id)) ?? [] };
  });
  return structuredClone({ version: model.version, length: section.length, lanes });
}

type Captured = ReturnType<typeof captureClips>;
type ClipboardLane = Captured["lanes"][number];
export type TransferIssue = "track" | "timing" | "controller" | "drums";
export class TransferError extends Error {
  constructor(public issue: TransferIssue, public track: string) { super(track); }
}

function importDefinitions(source: ClipboardLane, lane: ClipLane, state: SequencerState): Clip[] {
  const from = source.context, to = trackContext(state, lane);
  if (from.beatTicks !== to.beatTicks || from.stepsPerBeat !== to.stepsPerBeat) throw new TransferError("timing", from.name);
  if (from.controllerMode !== to.controllerMode || from.controllerNumber !== to.controllerNumber ||
    !equalContent(from.automation, to.automation)) throw new TransferError("controller", from.name);

  // Use the same map for the entire track so shared definitions and nested placement paths survive.
  const ids = new Map<string, string>();
  function fresh(key: string): string {
    let id = ids.get(key);
    if (!id) { id = newClipId(); ids.set(key, id); }
    return id;
  }
  const children = (items: ContentItem[]) => items.map(item => ({
    ...item, id: fresh(item.id), ...("definitionId" in item && { definitionId: fresh(item.definitionId) }),
  }));
  for (const profile of source.profiles) (lane.transposeProfiles ??= []).push({ ...profile, id: fresh(profile.id), revision: 0 });
  for (const original of source.definitions) {
    const definition = structuredClone(original);
    definition.id = fresh(original.id);
    definition.revision = 0;
    if (definition.transposeProfileId) definition.transposeProfileId = fresh(definition.transposeProfileId);
    if (definition.kind !== "pattern") definition.children = children(definition.children);
    else if (definition.source === "arpeggiator" && definition.presetId) {
      const originalPreset = source.presets.find(p => p.id === definition.presetId);
      const targetPreset = state.arpeggiatorPresets.find(p => p.id === definition.presetId);
      // Settings travel inside the pattern. Only retain the preset label if it still describes that preset.
      if (!originalPreset || !targetPreset || !equalContent(originalPreset.settings, targetPreset.settings)) definition.presetId = null;
    } else if (definition.source === "drummer") {
      definition.payload.rows = definition.payload.rows.flatMap(row => {
        const key = from.drumRows.find(r => r.id === row.rowId)?.key;
        const exact = to.drumRows.find(r => r.id === row.rowId && r.key === key);
        const matches = exact ? [exact] : to.drumRows.filter(r => r.key === key);
        if (matches.length === 1) return [{ ...row, rowId: matches[0].id }];
        if (row.steps.some(step => step.active)) throw new TransferError("drums", from.name);
        return [];
      });
      const mappedRows = definition.payload.rows.map(row => row.rowId);
      if (new Set(mappedRows).size !== mappedRows.length) throw new TransferError("drums", from.name);
    }
    lane.definitions.push(definition);
  }
  return source.clips.map(clip => ({ ...clip, children: children(clip.children),
    ...(clip.transposePlacements && { transposePlacements: clip.transposePlacements.map(p => ({ ...p, path: p.path.map(fresh) })) }) }));
}

export function pasteCapturedClips(model: ClipArrangement, state: SequencerState, captured: Captured, at: number,
  mode: "place" | "insert" | "overwrite", linked: boolean, destinations: ReadonlyMap<string, string> = new Map()) {
  // pasteClipRange owns the editable timeline copy. Only the imported definition lists need staging here.
  const next = { ...model, lanes: [...model.lanes] };
  if (captured.version > next.version) next.version = captured.version;
  const mapped = new Set<string>();
  const lanes = captured.lanes.map(source => {
    const id = destinations.get(source.id) ?? source.id;
    const index = next.lanes.findIndex(l => l.id === id && l.source === source.source);
    const lane = next.lanes[index];
    if (!lane || mapped.has(id)) throw new TransferError("track", source.context.name);
    mapped.add(id);
    if (linked && id === source.id) return { id, clips: source.clips };
    const destination = { ...lane, definitions: [...lane.definitions],
      ...(lane.transposeProfiles && { transposeProfiles: [...lane.transposeProfiles] }) };
    next.lanes[index] = destination;
    return { id, clips: importDefinitions(source, destination, state) };
  });
  return pasteClipRange(next, { lanes, length: captured.length }, at, mode, arrangementTimings(state));
}
