import { readVocals } from "../singer";
import type { EditIntent } from "./relationships";
import { validateTranspositions } from "./transposeModel";
import type { OffsetPlan, TransposeProfile } from "./transposition";
import type { ArpeggiatorPadState, ControllerSequencerMode, ControllerSequencerPadState, DrummerSequencerPadState, ScorePadState, SequencerPadState, SequencerTimingConfig } from "../../types";

/** Authored time uses the existing transport/score timebase, never animation frames. */
export const QUARTER_TICKS = 20160;
export const CLIP_LIMITS = { lanes: 72, definitions: 512, children: 256, clips: 2048, leaves: 65536, ticks: QUARTER_TICKS * 1000000 } as const;
export type SourceKind = "sequencer" | "score" | "drummer" | "controller" | "arpeggiator";
export type PatternPayload = {
  sequencer: SequencerPadState;
  score: ScorePadState;
  drummer: DrummerSequencerPadState;
  controller: ControllerSequencerPadState;
  arpeggiator: ArpeggiatorPadState;
};
export type PatternDefinition = { [K in SourceKind]: DefinitionIdentity & { kind: "pattern"; source: K; payload: PatternPayload[K]; presetId?: string | null } }[SourceKind];
export type DefinitionIdentity = { id: string; name: string; revision: number; color?: string; transposeProfileId?: string };
export type ContentItem = { id: string; definitionId: string; muted?: true; mode?: Clip["mode"]; repeatIndex?: number; transpose?: OffsetPlan } | { id: string; restTicks: number };
export type ContainerDefinition = DefinitionIdentity & { kind: "group" | "supergroup"; children: ContentItem[] };
export type Definition = PatternDefinition | ContainerDefinition;
export type Clip = { id: string; name: string; nameIsExplicit?: true; outlineColor?: string; placementCount?: number; windowGroupId?: string; continuityId?: string; start: number; length: number; offset: number; mode: "once" | "loop"; children: ContentItem[]; repeatIndexBase?: number; transposePlacements?: { path: string[]; plan: OffsetPlan; loopPlan?: OffsetPlan }[] };
export type ClipLane = {
  instrumentId?: string;
  arpeggiatorId?: string;
  targetInstrumentId?: string | null;
  id: string; source: SourceKind; transposeProfiles?: TransposeProfile[]; definitions: Definition[]; clips: Clip[];
  /** Legacy repeating lanes repeat their authored cycle, independently of song looping. */
  cycleTicks: number | null;
};
export type ClipGroup = { id: string; label: string; memberIds: string[] };
export type ClipArrangement = { hiddenInstrumentIds?: string[]; clipGroups?: ClipGroup[]; version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16; revision: number; end: number; lanes: ClipLane[] };
export type OccurrenceTarget = { laneId: string; clipId: string; path: string[]; pass: number; loopIteration?: number };
export type DefinitionDraft = { provisionalDuplicate?: boolean; editIntent?: EditIntent; target: OccurrenceTarget; baseRevision: number; baseFingerprint?: string; definition: Definition; additions?: Definition[]; transposeEdits?: import("./transposeEdits").TransposeEdit[]; auditionContext?: { lane: ClipLane; patterns: Record<string, PatternDefinition> } };
export type ClipHistoryChange =
  | { kind: "replace"; path: (string | number)[]; before?: unknown; after?: unknown }
  | { kind: "splice"; path: (string | number)[]; index: number; before: unknown[]; after: unknown[] };
export type ClipHistoryEntry = {
  material?: {
    racks: (import("./instrumentDeletion").DeletedRack & { ownerId: string })[];
    devices: import("./instrumentLanes").LaneDeviceChange[];
    presets: import("../../types").SequencerState["arpeggiatorPresets"];
  };
  instrumentDeletion?: import("./instrumentDeletion").InstrumentDeletion;
  deviceChange?: import("./instrumentLanes").LaneDeviceChange;
  nextChannel?: { laneId: string; channel: number };
  previousChannel?: { laneId: string; channel: number };
  label: string;
  changes: ClipHistoryChange[];
};
/** One current-state basis detects external edits; entries contain only reversible changes. */
export type ClipHistory = { version: 2; cursor: number; basis: ClipArrangement | null; entries: ClipHistoryEntry[] };
export type PatternTiming = SequencerTimingConfig & { controllerMode?: ControllerSequencerMode; automation?: boolean };
export type LaneTiming = Readonly<Record<string, PatternTiming | undefined>>;
export function patternDuration(definition: PatternDefinition, timing?: PatternTiming): number {
  return exactTick(definition.source === "controller" && (timing?.controllerMode ?? "curve") === "curve" && definition.payload.curveDurationTicks !== undefined
    ? definition.payload.curveDurationTicks : definition.payload.lengthBeats * localBeatTicks(timing), true);
}
export type ResolvedLeaf = { muted?: true; definition: PatternDefinition | null; path: string[]; start: number; length: number };
export type ClipSegment = ResolvedLeaf & { clipId: string; pass: number; loopIteration?: number; sourceOffset: number; sourceStart: number };
export class ClipError extends Error {
  constructor(public code: "invalid" | "collision" | "limit" | "missing" | "conflict" | "offset", message: string) { super(message); }
}
export const newClipId = () => crypto.randomUUID();
export function exactTick(value: number, positive = false): number {
  if (!Number.isSafeInteger(value) || value < (positive ? 1 : 0) || value > CLIP_LIMITS.ticks) throw new ClipError("invalid", "Time must be an exact, bounded transport tick.");
  return value;
}
export function localBeatTicks(timing?: PatternTiming): number {
  return timing ? exactTick(QUARTER_TICKS * 4 * timing.beatRateDenominator / (timing.meterDenominator * timing.beatRateNumerator), true) : QUARTER_TICKS;
}
export function definitionMap(lane: ClipLane): Map<string, Definition> { return new Map(lane.definitions.map(d => [d.id, d])); }

/** A bounded DAG: groups contain patterns; supergroups contain groups/patterns. */
export function resolveContent(lane: ClipLane, children: ContentItem[], timing?: PatternTiming): ResolvedLeaf[] {
  const defs = definitionMap(lane), result: ResolvedLeaf[] = [];
  let cursor = 0;
  const visit = (items: ContentItem[], level: number, path: string[], inheritedMute = false) => {
    for (const item of items) {
      if (result.length >= CLIP_LIMITS.leaves) throw new ClipError("limit", "Content expansion limit exceeded.");
      const nextPath = [...path, item.id];
      if ("restTicks" in item) { result.push({ definition: null, path: nextPath, start: cursor, length: item.restTicks }); cursor += item.restTicks; }
      else {
        const muted = inheritedMute || item.muted;
        const def = defs.get(item.definitionId);
        if (!def) throw new ClipError("missing", "Missing content definition.");
        const rank = def.kind === "pattern" ? 0 : def.kind === "group" ? 1 : 2;
        if (rank >= level) throw new ClipError("invalid", "Invalid nesting or cyclic content.");
        if (def.kind === "pattern") {
          const length = patternDuration(def, timing);
          result.push({ ...(muted && { muted }), definition: def, path: nextPath, start: cursor, length }); cursor += length;
        } else visit(def.children, rank, nextPath, muted);
      }
      exactTick(cursor);
    }
  };
  visit(children, 3, []);
  return result;
}
export function contentLength(lane: ClipLane, children: ContentItem[], timing?: PatternTiming): number {
  return resolveContent(lane, children, timing).reduce((sum, item) => sum + item.length, 0);
}

/** Only the last child has unoccupied time. A looping container repeats its whole subtree. */
export function occurrenceLoopOwner(lane: ClipLane, clip: Clip) {
  if (clip.mode === "loop") return;
  let items = clip.children;
  const path: string[] = [];
  while (items.length && path.length < 3) {
    const item = items[items.length - 1];
    if ("restTicks" in item) break;
    path.push(item.id);
    if (item.mode === "loop") {
      return { path, item, siblings: items };
    }
    const definition = lane.definitions.find(d => d.id === item.definitionId);
    if (!definition || definition.kind === "pattern") break;
    items = definition.children;
  }
}

export function occurrenceLoop(lane: ClipLane, clip: Clip, timing?: PatternTiming) {
  const owner = occurrenceLoopOwner(lane, clip);
  if (owner) return { ...owner, start: contentLength(lane, clip.children, timing) - contentLength(lane, [owner.item], timing) };
}

export function sourcePassAt(position: number, duration: number, loopStart: number) {
  return position < duration ? 0 : 1 + Math.floor((position - duration) / (duration - loopStart));
}

/** Resolve only the requested viewport/render interval. Long loops never allocate all passes. */
export function resolveClip(lane: ClipLane, clip: Clip, from: number, to: number, timing?: PatternTiming): ClipSegment[] {
  const start = Math.max(clip.start, from), end = Math.min(clip.start + clip.length, to);
  if (end <= start) return [];
  const leaves = resolveContent(lane, clip.children, timing), duration = leaves.reduce((sum, leaf) => sum + leaf.length, 0);
  if (!duration) return [];
  const scoped = occurrenceLoop(lane, clip, timing);
  const loopStart = scoped?.start ?? 0;
  const repeat = scoped || clip.mode === "loop";
  const first = repeat ? sourcePassAt(clip.offset + start - clip.start, duration, loopStart) : 0;
  const last = repeat ? Math.min((clip.placementCount ?? Infinity) - 1,
    sourcePassAt(clip.offset + end - clip.start - 1, duration, loopStart)) : 0;
  if (first > last) return [];
  const repeated = scoped ? leaves.filter(leaf => leaf.start >= loopStart) : leaves;
  if ((first === 0 ? leaves.length : repeated.length) + (last - first) * repeated.length > CLIP_LIMITS.leaves) throw new ClipError("limit", "Resolve a smaller time interval.");
  const result: ClipSegment[] = [];
  for (let pass = first; pass <= last; pass++) for (const leaf of pass ? repeated : leaves) {
    const sourceStart = clip.start - clip.offset + pass * (duration - loopStart) + leaf.start;
    const left = Math.max(start, sourceStart), right = Math.min(end, sourceStart + leaf.length);
    if (right > left) result.push({ ...leaf, start: left, length: right - left, sourceOffset: left - sourceStart, sourceStart, clipId: clip.id, pass: scoped ? 0 : pass,
      ...(scoped && leaf.start >= loopStart && {loopIteration:pass}) });
  }
  return result;
}

/** No JSON normalization here: malformed authored content must not be silently discarded. */
export function validateArrangement(arrangement: ClipArrangement, timings: LaneTiming = {}, auditionLaneId?: string): void {
  if (![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(arrangement.version) || !Number.isSafeInteger(arrangement.revision) || arrangement.revision < 0) throw new ClipError("invalid", "Unsupported clip arrangement version or revision.");
  const hidden = arrangement.hiddenInstrumentIds;
  if (hidden !== undefined && (!Array.isArray(hidden) || hidden.length > 64 ||
      hidden.some(id => typeof id !== "string" || !id.length || id.length > 128) || new Set(hidden).size !== hidden.length))
    throw new ClipError("invalid", "Invalid hidden instrument rows.");
  exactTick(arrangement.end, true);
  if (arrangement.lanes.length > CLIP_LIMITS.lanes) throw new ClipError("limit", "Too many lanes.");
  const identities = new Set<string>();
  const identity = (id: string) => {
    if (typeof id !== "string" || !id.length || id.length > 128 || identities.has(id)) throw new ClipError("invalid", "Identities must be unique nonempty strings.");
    identities.add(id);
  };
  if (arrangement.clipGroups !== undefined) {
    if (arrangement.version < 8 || !Array.isArray(arrangement.clipGroups)) throw new ClipError("invalid", "Invalid clip groups.");
    const available = new Set(arrangement.lanes.flatMap(l => clipWindows(l).map(w => w.clip.id)));
    for (const group of arrangement.clipGroups) {
      identity(group.id);
      if (typeof group.label !== "string" || !group.label.trim() || group.label.length > 128 ||
        !Array.isArray(group.memberIds) || group.memberIds.length < 2 || new Set(group.memberIds).size !== group.memberIds.length ||
        !group.memberIds.every(id => arrangement.version >= 9 ? available.has(id) : available.delete(id))) {
        throw new ClipError("invalid", "A clip group needs a label and at least two distinct window placements valid for this format.");
      }
    }
  }
  validateTranspositions(arrangement, identity);
  for (const lane of arrangement.lanes) {
    identity(lane.id);
    if (lane.arpeggiatorId !== undefined && (arrangement.version < 11 || lane.instrumentId !== undefined ||
      !["sequencer", "score"].includes(lane.source) || typeof lane.arpeggiatorId !== "string" || !lane.arpeggiatorId.length ||
      lane.arpeggiatorId.length > 128 || !arrangement.lanes.some(a => a.source === "arpeggiator" && a.id === lane.arpeggiatorId)))
      throw new ClipError("invalid", "Invalid chord lane binding.");
    if (lane.targetInstrumentId !== undefined && (arrangement.version < 11 || lane.source !== "arpeggiator" ||
      lane.targetInstrumentId !== null && (typeof lane.targetInstrumentId !== "string" || !lane.targetInstrumentId.length || lane.targetInstrumentId.length > 128)))
      throw new ClipError("invalid", "Invalid arpeggiator destination.");
    if (lane.instrumentId !== undefined && (arrangement.version < 7 || lane.source === "arpeggiator" || timings[lane.id]?.automation ||
      typeof lane.instrumentId !== "string" || !lane.instrumentId.length || lane.instrumentId.length > 128)) throw new ClipError("invalid", "Invalid instrument lane binding.");
    if (!["sequencer", "score", "drummer", "controller", "arpeggiator"].includes(lane.source)) throw new ClipError("invalid", "Unknown source type.");
    if (lane.definitions.length > CLIP_LIMITS.definitions * (lane.id === auditionLaneId ? 2 : 1) || lane.clips.length > CLIP_LIMITS.clips) throw new ClipError("limit", "Lane resource limit exceeded.");
    if (lane.cycleTicks !== null) exactTick(lane.cycleTicks, true);
    const defs = definitionMap(lane);
    const children = (items: ContentItem[], level: number) => {
      if (!items.length || items.length > CLIP_LIMITS.children) throw new ClipError("limit", "Content must contain 1–256 items.");
      for (const item of items) {
        identity(item.id);
        if ("muted" in item && (arrangement.version < 12 || "restTicks" in item || item.muted !== true)) {
          throw new ClipError("invalid", "Invalid occurrence mute.");
        }
        if ("mode" in item && (arrangement.version < 6 || "restTicks" in item || !["once", "loop"].includes(item.mode!))) {
          throw new ClipError("invalid", "Invalid occurrence playback mode.");
        }
        if ("restTicks" in item) { exactTick(item.restTicks, true); continue; }
        const def = defs.get(item.definitionId);
        if (!def) throw new ClipError("missing", "Missing definition.");
        const rank = def.kind === "pattern" ? 0 : def.kind === "group" ? 1 : 2;
        if (rank >= level) throw new ClipError("invalid", "Invalid content nesting.");
      }
      // Includes unused definitions; resource checks cannot be bypassed by leaving one unplaced.
      contentLength(lane, items, timings[lane.id]);
    };
    for (const def of lane.definitions) {
      identity(def.id);
      if (typeof def.name !== "string" || !def.name.trim() || def.name.length > 128 || !Number.isSafeInteger(def.revision) || def.revision < 0) throw new ClipError("invalid", "Invalid definition name or revision.");
      if (def.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(def.color)) throw new ClipError("invalid", "Invalid definition color.");
      if (def.kind === "pattern") {
        if (def.source !== lane.source) throw new ClipError("invalid", "Patterns must match their lane type.");
        if ("vocals" in def.payload) {
          if (def.source !== "score" || arrangement.version < (def.payload.vocals?.expressionOverrides ? 16 : def.payload.vocals?.harmonyEdits?.version === 2 ? 15 : def.payload.vocals?.harmonyEdits ? 14 : 13)) throw new ClipError("invalid", "singer_clip_version");
          readVocals(def.payload.vocals,def.payload.notes);
        }
        patternDuration(def, timings[lane.id]);
        if (def.source === "controller" && (timings[lane.id]?.automation || def.payload.curveDurationTicks !== undefined)) {
          if (!timings[lane.id]?.automation) throw new ClipError("invalid", "Extended curves require an automation target.");
          if (arrangement.version < 2 || def.payload.keypoints.length < 2 || def.payload.keypoints.length > 10) throw new ClipError("limit", "Automation curves require 2–10 points, including endpoints.");
          const positions = def.payload.keypoints.map(p => p.position).sort((a, b) => a - b);
          if (positions[0] !== 0 || positions[positions.length - 1] !== 1 || new Set(positions).size !== positions.length) throw new ClipError("invalid", "Automation curves require distinct points and both endpoints.");
          if (def.payload.curveDurationTicks !== undefined) exactTick(def.payload.curveDurationTicks, true);
        }
      } else if (def.kind === "group" || def.kind === "supergroup") children(def.children, def.kind === "group" ? 1 : 2);
      else throw new ClipError("invalid", "Unknown definition type.");
    }
    let previousEnd = 0;
    for (const clip of [...lane.clips].sort((a, b) => a.start - b.start)) {
      identity(clip.id);
      for (const link of [clip.windowGroupId, clip.continuityId]) {
        if (link !== undefined && (arrangement.version < 5 || typeof link !== "string" || !link.length || link.length > 128)) throw new ClipError("invalid", "Invalid clip window link.");
      }
      exactTick(clip.start); exactTick(clip.length, true); exactTick(clip.offset);
      if (typeof clip.name !== "string" || !clip.name.trim() || clip.name.length > 128 || !["once", "loop"].includes(clip.mode)) throw new ClipError("invalid", "Invalid clip name or mode.");
      if (clip.start < previousEnd) throw new ClipError("collision", "Clips on the same lane cannot overlap.");
      previousEnd = exactTick(clip.start + clip.length);
      if (previousEnd > arrangement.end || lane.cycleTicks !== null && previousEnd > lane.cycleTicks) throw new ClipError("invalid", "Clip extends beyond its song/cycle boundary.");
      children(clip.children, 3);
      const duration = contentLength(lane, clip.children, timings[lane.id]);
      if (clip.placementCount !== undefined) {
        if (arrangement.version < 10) throw new ClipError("invalid", "Finite placements require clip format 10.");
        if (!Number.isSafeInteger(clip.placementCount) || clip.placementCount < 1 || clip.placementCount > 2 * CLIP_LIMITS.ticks) throw new ClipError("limit", "Invalid finite placement count.");
        if (clip.mode !== "loop" && !occurrenceLoopOwner(lane, clip)) throw new ClipError("invalid", "A counted sequence needs a repeat source.");
      }
      const last = (clip.repeatIndexBase ?? 0) + (clip.mode === "loop" ? Math.floor((clip.offset + clip.length - 1) / duration) : 0);
      if (last > 40320000000) throw new ClipError("limit", "Logical repetition extent exceeded.");
    }
  }
}

export type ClipWindow = { clip: Clip; parts: Clip[]; end: number };

/** Adjacent source windows keep their own crops, loop phase and placement paths. */
export function clipWindows(lane: ClipLane): ClipWindow[] {
  const windows: ClipWindow[] = [];
  for (const part of [...lane.clips].sort((a, b) => a.start - b.start)) {
    const previous = windows[windows.length - 1];
    if (previous && previous.end === part.start && part.windowGroupId && part.windowGroupId === previous.clip.windowGroupId) {
      previous.parts.push(part);
      previous.end += part.length;
    } else {
      windows.push({ clip: part, parts: [part], end: part.start + part.length });
    }
  }
  return windows;
}

export function windowRange(windows: ClipWindow[], first: string, last: string): ClipWindow[] {
  const a = windows.findIndex(w => w.clip.id === first), b = windows.findIndex(w => w.clip.id === last);
  return a < 0 || b < 0 ? [] : windows.slice(Math.min(a, b), Math.max(a, b) + 1);
}
