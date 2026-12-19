import { shallow } from "zustand/shallow";
import { equalContent } from "../lib/clipArranger/comparison";
import { defaultStrip, snapshotMixer } from "../lib/audioRouting";
import { performanceSaveFolder } from "../lib/patchCatalog";
import { sampleManifest } from "../lib/samplePlayer";
import type { Performance } from "../types";
import { buildSequencerConfigSnapshot, parseSequencerConfigSnapshot, performanceInstruments, performablePatches } from "./appStoreModel";
import type { AppStore } from "./appStoreTypes";

type Content = Pick<AppStore, "sequencer" | "sequencerInstruments" | "markovPresets" | "engineConfig" | "audioGraph" | "mixer" | "routingLayout">;
export type PerformanceBaseline = Content & { name: string; description: string; folder: string };

// Store slices are immutable. Keep the exact submitted references, even when
// the user continues editing while the library request is in flight.
export function performanceBaseline(state: AppStore): PerformanceBaseline {
  const { sequencer, sequencerInstruments, markovPresets, engineConfig, audioGraph, mixer, routingLayout } = state;
  return { sequencer, sequencerInstruments, markovPresets, engineConfig, audioGraph, mixer, routingLayout,
    name: state.performanceName.trim(), description: state.performanceDescription, folder: performanceSaveFolder(state) };
}

export function loadedBaseline(item: Pick<PerformanceBaseline, "name" | "description"> & { folder?: string },
  parsed: ReturnType<typeof parseSequencerConfigSnapshot>): PerformanceBaseline {
  const { sequencer, instruments, markovPresets, engineConfig, audioGraph, mixer, routingLayout } = parsed;
  return { name: item.name.trim(), description: item.description, folder: item.folder ?? "",
    sequencer, sequencerInstruments: instruments, markovPresets, engineConfig, audioGraph, mixer, routingLayout };
}

// Compare without importing embedded patches or replacing the current workspace.
export function libraryBaseline(saved: Performance, patches: AppStore["patches"]) {
  try {
    const available = performablePatches(patches);
    return loadedBaseline(saved, parseSequencerConfigSnapshot(saved.config, available, available[0]?.id ?? null));
  } catch {
    // A damaged working copy must not prevent recovery of a valid checkpoint.
    return null;
  }
}

function musicalContent(value: Content) {
  // Omit history and live launch queues while retaining authored device settings.
  const { sequencer } = buildSequencerConfigSnapshot(
    { ...value.sequencer, clipHistory: undefined }, value.sequencerInstruments
  );
  for (const track of [...sequencer.tracks, ...sequencer.drummerTracks, ...sequencer.controllerSequencers]) {
    track.queuedPad = null;
    if ("queuedEnabled" in track) track.queuedEnabled = null;
  }
  return sequencer;
}

function sameMixer(current: Content, saved: Content) {
  if (current.mixer === saved.mixer) return true;
  // The live transport needs explicit clears. Compare saved values, including
  // default strips and sends that may have been implicit before the first edit.
  const a = snapshotMixer(current.mixer), b = snapshotMixer(saved.mixer);
  if (a.midiChannel !== b.midiChannel) return false;
  const implicit = defaultStrip();
  for (const id of new Set([...Object.keys(a.strips), ...Object.keys(b.strips)])) {
    if (!equalContent(a.strips[id] ?? implicit, b.strips[id] ?? implicit)) return false;
  }
  if (current.mixer.sends === saved.mixer.sends) return true;
  for (const route of current.audioGraph.routes) {
    if (route.kind !== "send") continue;
    a.sends[route.id] ??= { gainDb: null, tap: "post" };
    b.sends[route.id] ??= { gainDb: null, tap: "post" };
  }
  return equalContent(a.sends, b.sends);
}

function differs(current: PerformanceBaseline, saved: PerformanceBaseline) {
  if (current.name !== saved.name || current.description !== saved.description || current.folder !== saved.folder ||
      !equalContent(current.markovPresets, saved.markovPresets) || !equalContent(current.engineConfig, saved.engineConfig) ||
      !equalContent(current.audioGraph, saved.audioGraph) || !sameMixer(current, saved) || !equalContent(current.routingLayout, saved.routingLayout)) return true;
  // Moving a rack knob must not rebuild every pad in the song.
  const rack = current.sequencerInstruments, originalRack = saved.sequencerInstruments;
  if (rack !== originalRack && (!equalContent(performanceInstruments(rack), performanceInstruments(originalRack)) ||
      !equalContent(sampleManifest(rack), sampleManifest(originalRack)))) return true;
  if (current.sequencer === saved.sequencer) return false;
  // Selected recordings serialize beside the sequencer. Preparing an unchanged
  // Score still creates a saveable asset, without changing its playback revision.
  if (!equalContent(current.sequencer.singerTakes, saved.sequencer.singerTakes)) return true;
  if (!equalContent(current.sequencer.timing, saved.sequencer.timing) ||
      !equalContent(current.sequencer.clipArrangement, saved.sequencer.clipArrangement, true)) return true;
  return !equalContent(musicalContent(current), musicalContent(saved), true);
}

// Cache per working copy so switching projects releases the previous song.
// Transport ticks, draft gestures and UI updates keep all authored references.
const comparisons = new WeakMap<PerformanceBaseline, { current: PerformanceBaseline; changed: boolean }>();
export function hasPerformanceChanges(state: AppStore): boolean {
  const saved = state.savedPerformanceBaseline;
  if (!state.currentPerformanceId || !saved) return true;
  const current = performanceBaseline(state);
  const previous = comparisons.get(saved);
  if (previous && shallow(previous.current, current)) return previous.changed;
  const changed = differs(current, saved);
  comparisons.set(saved, { current, changed });
  return changed;
}
