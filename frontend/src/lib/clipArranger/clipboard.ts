import { versionWithoutClipGroups } from "./clipGroups";
import { freezeCopiedPlacements } from "./finitePlacements";
import type { ScorePadState, SequencerState, SequencerTimingConfig } from "../../types";
import { SCORE_MAX_BEATS, SCORE_TICKS_PER_QUARTER } from "../scoreSequencer";
import { equalContent } from "./comparison";
import { arrangementTimings, sourceKeys } from "./migration";
import { clipWindows, definitionMap, localBeatTicks, newClipId, validateArrangement, type Clip, type ClipArrangement, type ClipLane, type ContentItem } from "./model";
import { clipDisplayName, copyClipWindows, clipFor, laneFor, pasteClipRange, type ClipSection } from "./operations";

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
  const clipGroups = model.clipGroups?.filter(g => g.memberIds.every(id => ids.has(id)));
  return { ...(clipGroups?.length && { clipGroups }), length: end - start, lanes: lanes.map(l => ({ ...l, clips: l.clips.map(c => ({ ...c, start: c.start - start })) })) };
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
  const version = section.clipGroups?.length ? model.version : versionWithoutClipGroups(model, arrangementTimings(state));
  return structuredClone({ version, length: section.length, lanes, clipGroups: section.clipGroups });
}

type Captured = ReturnType<typeof captureClips>;
type ClipboardLane = Captured["lanes"][number];
export type TransferIssue = "track" | "timing" | "controller" | "drums" | "typeMismatch" | "scoreTiming" | "occupied" | "cycle" | "groupLane";
type ClipOverlap = { laneId: string; clipName: string; start: number; end: number };
export class TransferError extends Error {
  constructor(public issue: TransferIssue, public track: string, public overlap?: ClipOverlap) { super(track); }
}

type ScoreMoveTiming = { from: SequencerTimingConfig; to: SequencerTimingConfig };

function retimeScore(pad: ScorePadState, { from, to }: ScoreMoveTiming, track: string) {
  const beats = pad.lengthBeats * localBeatTicks(from) / localBeatTicks(to);
  if (!Number.isInteger(beats) || beats < 1 || beats > SCORE_MAX_BEATS) throw new TransferError("scoreTiming", track);
  pad.lengthBeats = beats;
  pad.stepCount = beats * to.stepsPerBeat;
  // Score notes use local quarter-note ticks. Preserve time on the master clock, including hidden notes.
  const numerator = from.beatRateDenominator * to.beatRateNumerator;
  const denominator = from.beatRateNumerator * to.beatRateDenominator;
  if (numerator === denominator) return;
  const limit = SCORE_MAX_BEATS * SCORE_TICKS_PER_QUARTER;
  for (const note of pad.notes) {
    note.startTicks = note.startTicks * numerator / denominator;
    note.durationTicks = note.durationTicks * numerator / denominator;
    if (!Number.isInteger(note.startTicks) || !Number.isInteger(note.durationTicks) ||
      note.startTicks >= limit || note.durationTicks > limit) throw new TransferError("scoreTiming", track);
  }
}

function importDefinitions(source: ClipboardLane, lane: ClipLane, state: SequencerState, scoreTiming?: ScoreMoveTiming): Clip[] {
  const from = source.context, to = trackContext(state, lane);
  if (!scoreTiming && (from.beatTicks !== to.beatTicks || from.stepsPerBeat !== to.stepsPerBeat)) throw new TransferError("timing", from.name);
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
    else if (definition.source === "score" && scoreTiming) retimeScore(definition.payload, scoreTiming, to.name);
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

/** Detach a selection in place, using one definition map per lane even across clip groups. */
export function independentClips(model: ClipArrangement, state: SequencerState, ids: ReadonlySet<string>) {
  const captured = captureClips(model, state, selectedClipSection(model, ids));
  const next = structuredClone(model);
  for (const source of captured.lanes) {
    const lane = laneFor(next, source.id);
    const detached = new Map(importDefinitions(source, lane, state).map(clip => [clip.id, clip]));
    lane.clips = lane.clips.map(clip => {
      const replacement = detached.get(clip.id);
      return replacement ? { ...clip, children: replacement.children, transposePlacements: replacement.transposePlacements } : clip;
    });
  }
  next.revision++;
  validateArrangement(next, arrangementTimings(state));
  return next;
}

/** Build the lane intervals once. Each pointer sample tests the proposed horizontal offset. */
export function selectionDropCheck(model: ClipArrangement, state: SequencerState, ids: ReadonlySet<string>, copy: boolean) {
  const lanes = model.lanes.flatMap(lane => {
    const windows = clipWindows(lane);
    const selected = windows.filter(w => ids.has(w.clip.id));
    if (!selected.length) return [];
    const track = state[sourceKeys[lane.source]].find(t => t.id === lane.id)?.name ?? lane.id;
    return [{ lane, track, selected, occupied: copy ? windows : windows.filter(w => !ids.has(w.clip.id)) }];
  });
  return (delta: number) => {
    for (const { lane, track, selected, occupied } of lanes) {
      let index = 0;
      for (const { clip, end } of selected) {
        const left = clip.start + delta, right = end + delta;
        if (lane.cycleTicks !== null && right > lane.cycleTicks) return { issue: "cycle" as const, track };
        while (index < occupied.length && occupied[index].end <= left) index++;
        const blocker = occupied[index];
        if (blocker && blocker.clip.start < right) {
          const overlap = { laneId: lane.id, clipName: clipDisplayName(lane, blocker.clip),
            start: Math.max(left, blocker.clip.start), end: Math.min(right, blocker.end) };
          return { issue: "occupied" as const, track, overlap };
        }
      }
    }
  };
}

/** Copy selected windows on their own lanes. Empty space between windows stays available. */
export function prepareSelectionCopy(model: ClipArrangement, state: SequencerState, ids: ReadonlySet<string>) {
  const section = selectedClipSection(model, ids);
  const lanes = section.lanes.map(entry => ({ lane: laneFor(model, entry.id), clips: entry.clips }));
  const first = lanes[0];
  const start = clipFor(first.lane, first.clips[0].id).start - first.clips[0].start;
  const conflictAt = selectionDropCheck(model, state, ids, true);
  function place(delta: number) {
    const conflict = conflictAt(delta);
    if (conflict) throw new TransferError(conflict.issue, conflict.track, conflict.overlap);
    const next = pasteClipRange(model, section, start + delta, "place", arrangementTimings(state));
    const selection = lanes.flatMap(({ lane }) => {
      const existing = new Set(lane.clips.map(c => c.id));
      return clipWindows(laneFor(next, lane.id)).filter(w => !existing.has(w.clip.id)).map(w => ({ laneId: lane.id, clipId: w.clip.id }));
    });
    return { model: next, selection };
  }
  return { conflictAt, issueAt: (delta: number) => conflictAt(delta)?.issue, place };
}

/** Import the window's content once per destination. Pointer movement only checks its new interval. */
export function prepareClipTransfer(model: ClipArrangement, state: SequencerState, ids: ReadonlySet<string>, destinationId: string, copy = false) {
  const section = selectedClipSection(model, ids);
  const source = laneFor(model, section.lanes[0].id), target = laneFor(model, destinationId);
  const name = trackContext(state, target).name;
  if (source !== target && model.clipGroups?.some(g => g.memberIds.some(id => ids.has(id)))) {
    throw new TransferError("groupLane", name);
  }
  if (section.lanes.length !== 1 || (source === target && !copy) || source.source !== target.source) throw new TransferError("typeMismatch", name);
  const destination = { ...target, definitions: [...target.definitions],
    ...(target.transposeProfiles && { transposeProfiles: [...target.transposeProfiles] }) };
  const timings = arrangementTimings(state);
  const scoreTiming = source.source === "score" ? { from: timings[source.id]!, to: timings[target.id]! } : undefined;
  const originals = source === target ? section.lanes[0].clips : importDefinitions(captureClips(model, state, section).lanes[0], destination, state, scoreTiming);
  const parts = copy ? copyClipWindows(originals, newClipId) : originals;
  if (copy) freezeCopiedPlacements(destination,parts,timings[target.id]);
  const partIds = new Set(parts.map(part => part.id));
  const selected = parts[0].id;
  const start = clipFor(source, originals[0].id).start;
  function issueAt(delta: number) {
    const left = start + delta, end = left + section.length;
    if (target.cycleTicks !== null && end > target.cycleTicks) return "cycle";
    if (target.clips.some(clip => clip.start < end && left < clip.start + clip.length)) return "occupied";
  }
  function place(delta: number) {
    const issue = issueAt(delta);
    if (issue) throw new TransferError(issue, name);
    const moved = parts.map(part => ({ ...part, start: start + delta + part.start }));
    const lanes = model.lanes.map(lane => {
      if (!copy && lane === source) return { ...lane, clips: lane.clips.filter(part => !partIds.has(part.id)) };
      if (lane === target) return { ...destination, clips: [...target.clips, ...moved].sort((a, b) => a.start - b.start) };
      return lane;
    });
    const next = { ...model, revision: model.revision + 1, end: Math.max(model.end, start + delta + section.length), lanes };
    if (next.version < 10 && parts.some(part => part.placementCount !== undefined)) next.version = 10;
    validateArrangement(next, timings);
    return { model: next, selected };
  }
  return { issueAt, place };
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
  return pasteClipRange(next, { lanes, length: captured.length, clipGroups: captured.clipGroups }, at, mode, arrangementTimings(state));
}
