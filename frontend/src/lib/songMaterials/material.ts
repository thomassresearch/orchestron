import { readTakes } from "../singer";
import { controllerChannel } from "../effectMidi";
import {
  defaultSequencerTrack,
  defaultControllerSequencer,
  defaultDrummerSequencerPads,
  defaultArpeggiator,
} from "../../store/appStoreModel";
import { defaultScoreTrack } from "../scoreSequencer";
import type { AppStore } from "../../store/appStoreTypes";
import { captureRack, restoreRack } from "../../store/instrumentDeletionHistory";
import { captureClips, pasteCapturedClips } from "../clipArranger/clipboard";
import { equalContent } from "../clipArranger/comparison";
import { emptyClipHistory, recordClipEdit } from "../clipArranger/history";
import {
  applyLaneDevice,
  arpTarget,
  chordOwner,
  laneInstrument,
  type LaneDeviceChange,
} from "../clipArranger/instrumentLanes";
import { arrangementTimings, sourceKeys } from "../clipArranger/migration";
import {
  localBeatTicks,
  newClipId,
  type ClipArrangement,
  type ClipHistoryEntry,
  type ClipLane,
} from "../clipArranger/model";
import { sampleManifest } from "../samplePlayer";
import { automationRouting, mappedControls } from "../clipArranger/automation";
import { mainPorts, mixerMidiChannel, newRoute } from "../audioRouting";
import { insertChain } from "../insertRouting";
import type { PatchListItem, SequencerInstrumentBinding as Binding } from "../../types";

type Edit = NonNullable<ClipHistoryEntry["material"]>;
type Rack = Edit["racks"][number];
export type Content = ReturnType<typeof captureClips>;
export type Summary = {
  playable?: boolean;
  preview?: number[][][];
  meter?: number[];
  id: string;
  revision: number;
  name: string;
  source: string;
  tags: string[];
  notes: string;
  bpm: number;
  length: number;
  tracks: number;
  sounds: string[];
};
export type Material = Summary &
  ReturnType<typeof collect> & { patchDefinitions: { sourcePatchId: string; name: string }[] };
export type Matches = Record<string, string[]>;
export type Choices = {
  resetMix?: boolean;
  sound: "original" | "adapt" | "patterns";
  mode: "place" | "insert" | "overwrite";
  tracks: Record<string, string>;
  owners: Record<string, string>;
};

export function gateInputs(b: Binding, patch?: PatchListItem) {
  const defaults = new Map(patch?.performance_controllers?.map((c) => [c.node_id, c.default]));
  return ["tg_gate", "tg_lfo"].flatMap((prefix) => {
    const keys = ["enabled", "channel", "controller"].map((k) => prefix + "_" + k);
    if (!keys.every((k) => defaults.has(k))) return [];
    const [enabled, channel, cc] = keys.map((k) => b.performanceControllerValues?.[k] ?? defaults.get(k)!);
    return enabled >= 0.5 ? [channel + "/" + cc] : [];
  });
}

export function receiverInputs(binding: Binding, patch: PatchListItem | undefined, state: Pick<AppStore, "sequencerInstruments" | "mixer" | "audioGraph">) {
  if (!patch) return [];
  const inputs = new Set(gateInputs(binding, patch));
  const channel = controllerChannel(binding, state.sequencerInstruments, state);
  if (channel) for (const { cc } of mappedControls(binding, [patch])) inputs.add(channel + "/" + cc);
  return [...inputs];
}

type MixerInput = { owner: string; parameter: "gain" | "balance" | "send"; pair: string };

export function mixerInputs({ mixer, audioGraph, sequencerInstruments }: Pick<AppStore, "mixer" | "audioGraph" | "sequencerInstruments">) {
  const channels = new Map(sequencerInstruments.map(b => [b.id, b.midiChannel]));
  const inputs: MixerInput[] = [];
  const add = (owner: string, parameter: MixerInput["parameter"], cc?: number | null) => {
    if (cc == null) return;
    const channel = mixerMidiChannel(mixer, channels.get(owner));
    inputs.push({ owner, parameter, pair: channel + "/" + cc });
  };
  for (const [id, strip] of Object.entries(mixer.strips)) {
    add(id, "gain", strip.gainCC);
    add(id, "balance", strip.balanceCC);
  }
  for (const route of audioGraph.routes) {
    if (route.kind === "send") add(route.sourceId, "send", mixer.sends[route.id]?.gainCC);
  }
  return inputs;
}

// Only the reachable clip definitions carry music. Do not smuggle other pads or live launcher state into the library.
function deviceShell(device: LaneDeviceChange["device"], lane: ClipLane) {
  const shell = structuredClone(device);
  shell.activePad = 0;
  shell.padLoopPattern = { rootSequence: [], groups: [], superGroups: [] };
  shell.padLoopRepeat = false;
  if ("inputChannel" in shell) {
    const blank = defaultArpeggiator();
    shell.heldNotes = [];
    shell.lastVelocity = null;
    shell.activeNote = null;
    shell.stepIndex = 0;
    delete shell.runtimeStatus;
    shell.pads = blank.pads;
    shell.padPresetIds = blank.padPresetIds;
    shell.presetId = null;
    shell.playbackMode = "arranger";
  } else {
    shell.queuedPad = null;
    shell.padLoopPosition = null;
    shell.runtimePadStartSubunit = null;
    shell.padLoopSequence = [];
    if ("runtimeLocalStep" in shell) {
      shell.runtimeLocalStep = null;
      shell.queuedEnabled = null;
    }
    if ("rows" in shell) shell.pads = defaultDrummerSequencerPads(shell.rows, shell.lengthBeats, shell.timing);
    else if ("controllerMode" in shell) {
      const blank = defaultControllerSequencer(1, shell.timing);
      shell.pads = blank.pads;
      shell.keypoints = blank.keypoints;
      shell.lengthBeats = blank.lengthBeats;
      shell.stepCount = blank.stepCount;
    } else {
      const blank =
        lane.source === "score"
          ? defaultScoreTrack(1, shell.timing)
          : defaultSequencerTrack(1, shell.midiChannel, shell.timing);
      Object.assign(shell, {
        pads: blank.pads,
        steps: blank.steps,
        lengthBeats: blank.lengthBeats,
        stepCount: blank.stepCount,
      });
    }
  }
  return shell;
}

export function collect(state: AppStore, model: ClipArrangement, content: Content, patterns = false, dry = false) {
  const seq = state.sequencer,
    owners = new Set<string>(),
    warnings: string[] = [];
  const devices = content.lanes.map((item) => {
    const src = model.lanes.find((l) => l.id === item.id)!;
    const lane: ClipLane = { ...src, clips: [], definitions: [], transposeProfiles: undefined, cycleTicks: null };
    const device = seq[sourceKeys[lane.source]].find((t) => t.id === lane.id)!;
    const arp = seq.arpeggiators.find((t) => t.id === lane.id);
    const target = "automationTarget" in device ? device.automationTarget?.instrumentId : undefined;
    if (arp) lane.targetInstrumentId = arpTarget(lane, arp, state.sequencerInstruments)?.id ?? null;
    else if (lane.source !== "controller") {
      lane.arpeggiatorId = chordOwner(lane, seq);
      lane.instrumentId = laneInstrument(lane, seq, state.sequencerInstruments)?.id;
    }
    const owner = target ?? lane.instrumentId ?? lane.targetInstrumentId;
    if (owner && !patterns) owners.add(state.audioGraph.insertOwners[owner] ?? owner);
    return { lane, device: deviceShell(device, lane) };
  });
  const racks = [...owners].map((ownerId) => {
    const rack = { ...captureRack(state, ownerId), ownerId };
    // The binding owns the current cartridge. The source editor’s rollback copy stays local.
    rack.banks = {};
    rack.layout = {};
    if (dry) {
      rack.bindings = rack.bindings.filter((b) => b.binding.id === ownerId);
      rack.insertOwners = {};
      rack.routes = rack.routes.filter((r) => r.route.kind !== "insert");
      rack.mixer.strips = Object.fromEntries(Object.entries(rack.mixer.strips).filter(([k]) => k === ownerId));
    }
    const ids = new Set(rack.bindings.map((b) => b.binding.id));
    if (!ids.has(ownerId)) throw Error("Missing instrument");
    if (
      rack.bindings.some(({ binding }) => state.patches.find((p) => p.id === binding.patchId)?.has_direct_output) &&
      !rack.routes.some(({ route }) => route.targetId === "$master")
    )
      warnings.push("Direct → Output");
    rack.routes = rack.routes.filter(({ route: r }) => {
      if (ids.has(r.sourceId) && (ids.has(r.targetId) || r.targetId === "$master" || r.targetId === "$output"))
        return true;
      warnings.push(r.kind + " · " + r.sourcePort + " → " + r.targetPort);
      return false;
    });
    rack.mixer.sends = Object.fromEntries(
      Object.entries(rack.mixer.sends).filter(([id]) => rack.routes.some((r) => r.route.id === id)),
    );
    return rack;
  });
  if (Object.values(state.audioGraph.insertOwners).includes("$master")) warnings.push("Master FX");
  const patchRevisions = Object.fromEntries(
    racks.flatMap((r) =>
      r.bindings.flatMap(({ binding }) => {
        const patch = state.patches.find((p) => p.id === binding.patchId);
        return patch?.updated_at ? [[binding.patchId, patch.updated_at]] : [];
      }),
    ),
  );
  const sampleAssets = sampleManifest(racks.flatMap((r) => r.bindings.map((b) => b.binding)));
  return structuredClone({
    version: 1,
    patchRevisions,
    meter: [seq.timing.meterNumerator, seq.timing.meterDenominator],
    source: state.performanceName,
    bpm: seq.timing.tempoBPM,
    devices,
    racks,
    content,
    sampleAssets,
    ...(!patterns && content.lanes.some(l => l.source === "score") ? readTakes(seq.singerTakes) : {}),
    warnings,
    patterns,
  });
}

function ordered(rack: Rack) {
  const chain = insertChain(
    { masterId: "$master", routes: rack.routes.map((r) => r.route), insertOwners: rack.insertOwners },
    rack.ownerId,
  );
  if (!chain || chain.length + 1 !== rack.bindings.length) throw Error("Unsupported insert routing");
  return [rack.ownerId, ...chain].map((id) => rack.bindings.find((b) => b.binding.id === id)!.binding);
}
function sameSound(a: Binding, b: Binding, patch?: PatchListItem) {
  const defaults = Object.fromEntries((patch?.performance_controllers ?? []).map((d) => [d.node_id, d.default]));
  return equalContent(
    [
      { ...defaults, ...a.performanceControllerValues },
      a.performanceControllerMidiCCs ?? {},
      a.controllerMidiChannel ?? "auto",
      a.singer,
      a.sampleMap,
      a.sampleAssets,
      a.dx7Banks,
    ],
    [
      { ...defaults, ...b.performanceControllerValues },
      b.performanceControllerMidiCCs ?? {},
      b.controllerMidiChannel ?? "auto",
      b.singer,
      b.sampleMap,
      b.sampleAssets,
      b.dx7Banks,
    ],
  );
}
export function candidates(state: AppStore, rack: Rack, matches: Matches, adapt: boolean) {
  const src = ordered(rack);
  return state.sequencerInstruments.filter((b) => {
    if (state.audioGraph.insertOwners[b.id] || !matches[src[0].patchId]?.includes(b.patchId)) return false;
    const target = { ...captureRack(state, b.id), ownerId: b.id };
    if (!insertChain(state.audioGraph, b.id)) return false;
    const dst = ordered(target);
    const routes = (r: Rack, chain: Binding[]) => {
      const key = (id: string) =>
        chain.findIndex((b) => b.id === id) === -1 ? id : chain.findIndex((b) => b.id === id);
      return r.routes
        .filter(({ route }) => route.kind !== "send")
        .map(({ route: v }) =>
          JSON.stringify([
            key(v.sourceId),
            v.sourcePort,
            v.sourceStage,
            key(v.targetId),
            v.targetPort,
            v.targetStage,
            v.kind,
          ]),
        )
        .sort();
    };
    return (
      adapt ||
      (equalContent(routes(rack, src), routes(target, dst)) &&
        src.length === dst.length &&
        src.every(
          (s, i) =>
            matches[s.patchId]?.includes(dst[i].patchId) &&
            sameSound(
              s,
              dst[i],
              state.patches.find((p) => p.id === dst[i].patchId),
            ) &&
            !!rack.mixer.strips[s.id]?.bypass === !!target.mixer.strips[dst[i].id]?.bypass,
        ))
    );
  });
}

export function plan(state: AppStore, m: Material, matches: Matches, at: number, choices: Choices) {
  if (state.activeSessionState === "running") throw Error("Stop the engine first");
  const before = state.sequencer.clipArrangement!;
  if (m.patterns && choices.sound !== "patterns") throw Error("Patterns only");
  const model = structuredClone(before),
    content = structuredClone(m.content);
  const edit: Edit = { racks: [], devices: [], presets: [] };
  const ids = new Map<string, string>(),
    routeIds = new Map<string, string>(),
    tracks = new Map<string, string>(),
    required = new Set<string>();
  let working = state,
    seq = state.sequencer;
  const channels = new Set([
    ...state.sequencerInstruments.map((b) => b.midiChannel),
    ...seq.arpeggiators.map((a) => a.inputChannel),
  ]);
  function allocate(preferred: number) {
    if (!preferred) return 0;
    const channel = [preferred, ...Array.from({ length: 16 }, (_, i) => i + 1)].find((n) => !channels.has(n));
    if (!channel) throw Error("No free MIDI channel");
    channels.add(channel);
    return channel;
  }
  const map = (id: string) => {
    const next = ids.get(id);
    if (!next) throw Error("Missing dependency · " + id);
    return next;
  };
  if (choices.sound !== "patterns")
    for (const source of m.racks) {
      const options = candidates(state, source, matches, choices.sound === "adapt").filter(
        (b) => ![...ids.values()].includes(b.id),
      );
      const choice = choices.owners[source.ownerId];
      if (!choice && options.length > 1) throw Error("Choose an instrument");
      const target =
        choice && choice !== "+"
          ? state.sequencerInstruments.find((b) => b.id === choice)
          : choice === "+"
            ? undefined
            : options[0];
      if (choice && choice !== "+" && !target) throw Error("Missing instrument");
      if (target) {
        if (choices.sound === "original" && !options.includes(target)) throw Error("Choose a matching instrument");
        if (!target.midiChannel || [...ids.values()].includes(target.id) || state.audioGraph.insertOwners[target.id])
          throw Error("Choose separate instruments");
        const chain = ordered({ ...captureRack(state, target.id), ownerId: target.id });
        ordered(source).forEach((b, i) => {
          if (chain[i] && (!i || matches[b.patchId]?.includes(chain[i].patchId))) ids.set(b.id, chain[i].id);
        });
        continue;
      }
      const rack = structuredClone(source);
      for (const { binding: b } of rack.bindings) ids.set(b.id, newClipId());
      rack.ownerId = map(source.ownerId);
      rack.bindings.forEach((item, i) => {
        const b = item.binding;
        item.index = working.sequencerInstruments.length + i;
        b.id = map(b.id);
        if (!matches[b.patchId]?.length) required.add(b.patchId);
        b.patchId = matches[b.patchId]?.[0] ?? b.patchId;
        b.midiChannel = allocate(b.midiChannel);
        b.effectSourceIds = b.effectSourceIds.filter((k) => ids.has(k)).map(map);
        b.effectRoutes = b.effectRoutes
          .filter((r) => ids.has(r.sourceId))
          .map((r) => ({ ...r, sourceId: map(r.sourceId) }));
      });
      const remap = <T>(record: Record<string, T>) =>
        Object.fromEntries(Object.entries(record).map(([k, v]) => [map(k), v]));
      rack.insertOwners = Object.fromEntries(Object.entries(source.insertOwners).map(([k, v]) => [map(k), map(v)]));
      rack.layout = {};
      rack.banks = remap(rack.banks);
      rack.mixer.strips = remap(rack.mixer.strips);
      if (choices.resetMix)
        for (const strip of Object.values(rack.mixer.strips)) {
          strip.gainDb = 0;
          strip.balance = 0;
        }
      rack.routes.forEach((item, i) => {
        item.index = working.audioGraph.routes.length + i;
        const r = item.route;
        const fresh = newClipId();
        routeIds.set(r.id, fresh);
        r.id = fresh;
        r.sourceId = map(r.sourceId);
        if (!["$master", "$output"].includes(r.targetId)) r.targetId = map(r.targetId);
      });
      rack.mixer.sends = Object.fromEntries(
        Object.entries(rack.mixer.sends).map(([key, value]) => [routeIds.get(key)!, value]),
      );
      if (!rack.routes.some((r) => r.route.targetId === "$master" || r.route.targetId === "$output")) {
        const owner = rack.bindings.find((b) => b.binding.id === rack.ownerId)!.binding;
        const patch = state.patches.find((p) => p.id === owner.patchId);
        const ports = mainPorts(patch, "output");
        if (ports.length === 2 && !patch?.has_direct_output)
          ports.forEach((sourcePort, i) =>
            rack.routes.push({
              index: working.audioGraph.routes.length + rack.routes.length,
              route: newRoute({
                sourceId: rack.ownerId,
                sourcePort,
                targetId: "$master",
                targetPort: i ? "right" : "left",
                kind: "main",
                sourceStage: "strip",
                targetStage: "input",
              }),
            }),
          );
        else if (patch && !patch.has_direct_output && ports.length !== 0) throw Error("Check output routing");
      }
      working = { ...working, ...restoreRack(working, rack.ownerId, rack) };
      edit.racks.push(rack);
    }
  const channel = (id: string) => working.sequencerInstruments.find((b) => b.id === id)!.midiChannel;
  const patterns = choices.sound === "patterns";
  if (!patterns && m.singerTakes) {
    const byKey = new Map(m.singerTakes.selections.map(t => [t.inputKey,t]));
    for (const t of seq.singerTakes?.selections ?? []) byKey.set(t.inputKey,t);
    seq = { ...seq, ...readTakes({ version:1, selections:[...byKey.values()] }) };
  }
  for (const { lane, device } of m.devices) {
    const requested = choices.tracks[lane.id];
    const owner = lane.instrumentId && ids.get(lane.instrumentId);
    const existing = model.lanes.filter((l) => {
      if (l.source !== lane.source || Array.from(tracks.values()).includes(l.id)) return false;
      if (patterns) return true;
      if ("controllerMode" in device) {
        const dest = seq.controllerSequencers.find((d) => d.id === l.id);
        if (!dest || dest.controllerMode !== device.controllerMode) return false;
        if (device.automationTarget)
          return (
            dest.automationTarget?.instrumentId === map(device.automationTarget.instrumentId) &&
            equalContent(
              [...dest.automationTarget.controllerNodeIds].sort(),
              [...device.automationTarget.controllerNodeIds].sort(),
            )
          );
        return (
          !dest.automationTarget &&
          l.instrumentId === owner &&
          dest.controllerNumber === device.controllerNumber &&
          dest.resetValue === device.resetValue && !!dest.noStartupReset === !!device.noStartupReset &&
          (!!owner || equalContent([...dest.targetChannels].sort(), [...device.targetChannels].sort()))
        );
      }
      return !!owner && laneInstrument(l, seq, working.sequencerInstruments)?.id === owner;
    });
    const compatible = existing.filter((l) => {
      const source = m.content.lanes.find((c) => c.id === lane.id)!;
      const device = seq[sourceKeys[l.source]].find((t) => t.id === l.id)!;
      return (
        (!("timing" in device) ||
          (device.timing.stepsPerBeat === source.context.stepsPerBeat &&
            localBeatTicks(device.timing) === source.context.beatTicks)) &&
        (choices.mode !== "place" ||
          source.clips.every((w) =>
            l.clips.every((c) => w.start + at >= c.start + c.length || w.start + at + w.length <= c.start),
          ))
      );
    });
    const target = requested
      ? existing.find((l) => l.id === requested)
      : compatible.length === 1
        ? compatible[0]
        : existing.length === 1
          ? existing[0]
          : undefined;
    if (target && patterns && lane.source === "controller") {
      const src = m.devices.find((d) => d.lane.id === lane.id)!.device;
      const dst = seq.controllerSequencers.find((t) => t.id === target.id)!;
      if (dst.automationTarget && automationRouting(dst, state.sequencerInstruments, state.patches, state).automationSuspended)
        throw Error("Missing controller");
      if (
        "targetChannels" in src &&
        !src.automationTarget &&
        !equalContent([...src.targetChannels].sort(), [...dst.targetChannels].sort())
      )
        throw Error("MIDI channels differ");
    }
    if (!target && (patterns || (requested && requested !== "+"))) throw Error("Choose a compatible track");
    tracks.set(lane.id, target?.id ?? newClipId());
  }
  const arpInputs = new Map<string, number>();
  for (const { lane, device } of m.devices)
    if ("inputChannel" in device && !patterns) arpInputs.set(lane.id, allocate(device.inputChannel));
  for (const { lane, device } of structuredClone(m.devices)) {
    const old = lane.id,
      id = tracks.get(old)!;
    const copied = content.lanes.find((l) => l.id === old)!;
    const existing = model.lanes.find((l) => l.id === id);
    if (existing) {
      if (!patterns && "syncToTrackId" in device) {
        const target = seq.tracks.find((t) => t.id === id) ?? seq.scoreTracks.find((t) => t.id === id);
        if (device.syncToTrackId && !tracks.has(device.syncToTrackId)) throw Error("Include the sync track");
        if ((target?.syncToTrackId ?? null) !== (device.syncToTrackId ? tracks.get(device.syncToTrackId) : null))
          throw Error("Choose a new track for sync");
      }
      if (copied.context.automation.length) {
        const dest = seq.controllerSequencers.find((c) => c.id === id)?.automationTarget;
        if (dest) copied.context.automation[0] = dest.instrumentId;
      }
      continue;
    }
    lane.id = device.id = id;
    if ("timing" in device) device.timing.tempoBPM = seq.timing.tempoBPM;
    if (lane.instrumentId) {
      lane.instrumentId = map(lane.instrumentId);
      if ("midiChannel" in device) device.midiChannel = channel(lane.instrumentId);
      if ("targetChannels" in device) device.targetChannels = [channel(lane.instrumentId)];
    } else if (lane.arpeggiatorId) {
      const input = arpInputs.get(lane.arpeggiatorId);
      if (!input) throw Error("Include the arpeggiator");
      lane.arpeggiatorId = tracks.get(lane.arpeggiatorId);
      if ("midiChannel" in device) device.midiChannel = input;
    } else if ("midiChannel" in device && lane.source !== "controller") throw Error("Unassigned instrument");
    if ("inputChannel" in device) {
      device.inputChannel = arpInputs.get(old)!;
      if (lane.targetInstrumentId) {
        lane.targetInstrumentId = map(lane.targetInstrumentId);
        device.targetChannel = channel(lane.targetInstrumentId);
      }
    }
    if ("syncToTrackId" in device && device.syncToTrackId) {
      const sync = tracks.get(device.syncToTrackId);
      if (!sync) throw Error("Include the sync track");
      device.syncToTrackId = sync;
    }
    if ("automationTarget" in device && device.automationTarget) {
      const t = device.automationTarget;
      t.instrumentId = map(t.instrumentId);
      copied.context.automation[0] = t.instrumentId;
      const binding = working.sequencerInstruments.find((b) => b.id === t.instrumentId)!;
      if (!required.has(binding.patchId)) {
        const routed = automationRouting(device, working.sequencerInstruments, state.patches, working);
        if (routed.automationSuspended) throw Error("Missing controller");
        Object.assign(device, routed);
      }
    }
    const change = {
      action: "add",
      source: lane.source,
      index: seq[sourceKeys[lane.source]].length,
      device,
      syncIds: [],
    } as LaneDeviceChange;
    seq = applyLaneDevice(seq, change, true);
    edit.devices.push(change);
    model.lanes.push(lane);
    model.version = Math.max(
      model.version,
      lane.source === "arpeggiator" || lane.arpeggiatorId ? 11 : 7,
    ) as ClipArrangement["version"];
  }
  for (const lane of content.lanes)
    for (const p of lane.presets) {
      if (seq.arpeggiatorPresets.some((q) => q.id === p.id && equalContent(q.settings, p.settings))) continue;
      const old = p.id;
      p.id = newClipId();
      for (const d of lane.definitions)
        if (d.kind === "pattern" && d.source === "arpeggiator" && d.presetId === old) d.presetId = p.id;
      edit.presets.push(p);
      seq = { ...seq, arpeggiatorPresets: [...seq.arpeggiatorPresets, p] };
    }
  if (model.hiddenInstrumentIds)
    model.hiddenInstrumentIds = model.hiddenInstrumentIds.filter((k) => ![...ids.values()].includes(k));
  const timings = arrangementTimings(seq);
  const after = pasteCapturedClips(model, seq, content, at, choices.mode, false, tracks);
  const history = recordClipEdit(seq.clipHistory ?? emptyClipHistory(), before, after, m.name, timings);
  history.entries[history.cursor - 1].material = edit;
  const { sequencerInstruments, audioGraph, mixer, routingLayout, dx7BankEdits } = working;
  return {
    required: [...required],
    ids,
    tracks,
    update: {
      sequencerInstruments,
      audioGraph,
      mixer,
      routingLayout,
      dx7BankEdits,
      sequencer: { ...seq, clipArrangement: after, clipHistory: history },
      sequencerEditRevision: state.sequencerEditRevision + 1,
    },
  };
}
