import { compileSequencerConfig } from "../../sequencerConfig";
import {
  defaultSequencerState,
  normalizeEngineConfig,
  normalizeSequencerTiming,
  normalizeSessionInstrumentAssignments,
  parseEmbeddedPerformancePatchDefinition,
} from "../../store/appStoreModel";
import { useAppStore } from "../../store/useAppStore";
import { emptyAudioGraph, emptyMixer } from "../audioRouting";
import { toPatchListItem } from "../patchCatalog";
import { sampleManifest } from "../samplePlayer";
import { plan, type Material } from "./material";
import type { Patch } from "../../types";

// Build against a blank rack. Never resolve or register a library definition during audition.
export function auditionSetup(item: Material, bpm: number, loop: boolean) {
  const patches: Patch[] = item.patchDefinitions.map((raw) => {
    const def = parseEmbeddedPerformancePatchDefinition(raw);
    if (!def) throw Error("Invalid material patch");
    const { sourcePatchId, ...patch } = def;
    const timestamp = new Date(0).toISOString();
    return { ...patch, id: sourcePatchId, created_at: timestamp, updated_at: timestamp };
  });
  const matches = Object.fromEntries(patches.map((p) => [p.id, [p.id]]));
  const sequencer = defaultSequencerState();
  sequencer.tracks = [];
  sequencer.pianoRolls = [];
  sequencer.midiControllers = [];
  sequencer.arpeggiatorPresets = [];
  sequencer.timing = normalizeSequencerTiming({
    ...sequencer.timing,
    tempoBPM: bpm,
    meterNumerator: item.meter?.[0],
    meterDenominator: item.meter?.[1],
  });

  sequencer.clipArrangement = { version: item.content.version, revision: 0, end: item.length, lanes: [] };
  const empty = {
    ...useAppStore.getInitialState(),
    sequencer,
    sequencerInstruments: [],
    audioGraph: emptyAudioGraph(),
    mixer: emptyMixer(),
    patches: patches.map(toPatchListItem),
  };
  const { update, required } = plan(empty, item, matches, 0, {
    sound: "original",
    mode: "place",
    owners: {},
    tracks: {},
  });
  if (required.length || !update.sequencerInstruments.length) throw Error("Missing material sound");
  const bindings = update.sequencerInstruments;
  const config = compileSequencerConfig(update.sequencer, bindings, "export", true, () => "Too many tracks");
  config.playback_loop = loop;
  if (loop && item.length % 2520) config.playback_loop_subunits = [0, item.length];
  return {
    config,
    payload: {
      isolated: true,
      patches,
      session: {
        instruments: normalizeSessionInstrumentAssignments(bindings),
        audio_graph: update.audioGraph,
        mixer: update.mixer,
        sample_assets: sampleManifest(bindings),
        engine_config: normalizeEngineConfig(undefined),
      },
    },
  };
}
