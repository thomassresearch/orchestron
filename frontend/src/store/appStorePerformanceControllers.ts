import { rackKey, setLiveValue } from "../lib/liveAutomation";
import { markValueChange } from "./controllerValues";
import { AutomationMergeConflict, automationRouting, reconcileAutomation } from "../lib/clipArranger/automation";
import { chooseAutomationMerge } from "../lib/clipArranger/automationMerge";
import { automationRuntimeConfig } from "../lib/clipArranger/automationRuntime";
import { hasChangedClipDrafts } from "../lib/clipArranger/draftResolution";
import { useStructureDraft } from "../lib/clipArranger/structureStore";
import { automationCopy } from "../components/clipArranger/automationCopy";
import type { StoreApi } from "zustand";
import { api, isApiError } from "../api/client";
import { onMixerConnected } from "../lib/mixerRuntime";
import { normalizeControllerValue } from "../lib/performanceControllers";
import type { ControllerMidiChannel, PerformanceControllerSnapshot } from "../types";
import type { AppStore } from "./appStoreTypes";
import { sessionIsCurrent } from "./sessionSignature";
import { audioCopy } from "../lib/audioCopy";

type Actions = Pick<AppStore, "setPerformanceControllerChannel" | "setPerformanceControllerValue" | "setPerformanceControllerMidiCC" | "flushPerformanceControllers" | "receivePerformanceControllers" | "refreshPerformanceControllers">;
type Edit = { value?: number | null; cc?: number | null; initialRevision?: number; revision?: number; midiRevision?: number; sequence: number };

export function createPerformanceControllerActions(set: StoreApi<AppStore>["setState"], get: StoreApi<AppStore>["getState"]): Actions {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let active: AppStore["activeSessionInstruments"] | undefined;
  let rack: AppStore["sequencerInstruments"] | undefined;
  let session: string | null = null;
  let generation = 0;
  let sequence = 0;
  let mappingWork: Promise<void> | undefined;
  const remapping = new Set<string>();
  const known = new Map<string, PerformanceControllerSnapshot>();
  const pending = new Map<string, Map<string, Edit>>();

  function context() {
    const state = get();
    if (generation !== state.performanceWorkspaceGeneration) {
      pending.clear(); known.clear(); generation = state.performanceWorkspaceGeneration;
    }
    // Creation already seeded the new engine from the current authored values.
    // Retrying edits against revisions from the previous runtime can undo a newer CC.
    if (session !== state.activeSessionId || active !== state.activeSessionInstruments) {
      pending.clear();
      known.clear();
      session = state.activeSessionId;
      active = state.activeSessionInstruments;
      rack = undefined;
    }
    return state;
  }

  const indices = new Map<string, number>();
  function activeBindings(state: AppStore) {
    if (rack !== state.sequencerInstruments) {
      rack = state.sequencerInstruments;
      const byId = new Map(state.activeSessionInstruments.map(item => [item.id, item]));
      indices.clear();
      rack.forEach((binding, index) => {
        const assigned = byId.get(binding.id);
        if (assigned && assigned.patch_id === binding.patchId && assigned.midi_channel === binding.midiChannel) {
          indices.set(binding.id, index);
        }
      });
    }
    return indices;
  }

  const receive: Actions["receivePerformanceControllers"] = (id, snapshots) => {
    const state = context();
    if (id !== state.activeSessionId || !sessionIsCurrent(state)) return;
    const byId = activeBindings(state);
    let bindings = state.sequencerInstruments;
    let mappingsChanged = false;
    for (const [bindingId, incoming] of Object.entries(snapshots)) {
      const index = byId.get(bindingId);
      if (index === undefined) continue;
      const binding = bindings[index];
      // Private revision cache. A late GUI response may clear a pending edit
      // after a newer MIDI value arrived, so project from the newest cache.
      const merged: PerformanceControllerSnapshot = known.get(bindingId) ??
        { values: {}, midi_ccs: {}, revisions: {}, midi_revisions: {} };
      if (incoming.channel_revision !== undefined && incoming.channel_revision >= (merged.channel_revision ?? -1)) {
        merged.channel_revision = incoming.channel_revision;
        merged.controller_midi_channel = incoming.controller_midi_channel;
      }
      const choice = merged.controller_midi_channel;
      const changedChannel = choice !== undefined && !remapping.has(bindingId) && choice !== (binding.controllerMidiChannel ?? "auto");
      const edits = pending.get(bindingId);
      let values: Record<string, number> | undefined;
      let ccs: Record<string, number> | undefined;
      const live = new Set(merged.live_nodes);
      const incomingLive = new Set(incoming.live_nodes);
      for (const [node, revision] of Object.entries(incoming.revisions)) {
        if (revision >= (merged.revisions[node] ?? -1)) {
          merged.revisions[node] = revision;
          if (incoming.initial_revisions?.[node] !== undefined) {
            (merged.initial_revisions ??= {})[node] = incoming.initial_revisions[node];
          }
          const initial = incoming.initial_values ?? incoming.values;
          merged.initial_values ??= {};
          if (Object.prototype.hasOwnProperty.call(initial, node)) merged.initial_values[node] = initial[node];
          else delete merged.initial_values[node];
          if (incomingLive.has(node)) live.add(node);
          else live.delete(node);
          if (incoming.midi_revisions?.[node] !== undefined) merged.midi_revisions![node] = incoming.midi_revisions[node];
          for (const key of ["values", "midi_ccs"] as const) {
            if (Object.prototype.hasOwnProperty.call(incoming[key], node)) merged[key][node] = incoming[key][node];
            else delete merged[key][node];
          }
        }
        const edit = edits?.get(node);
        const value = merged.initial_values?.[node], cc = merged.midi_ccs[node];
        if (!edit && !remapping.has(bindingId)) {
          setLiveValue(rackKey(bindingId, node), state.activeSessionState === "running" && live.has(node) ? merged.values[node] : undefined);
        }
        if (edit?.value === undefined && binding.performanceControllerValues?.[node] !== value) {
          values ??= { ...binding.performanceControllerValues };
          if (value === undefined) delete values[node]; else values[node] = value;
        }
        if (edit?.cc === undefined && !remapping.has(bindingId) && binding.performanceControllerMidiCCs?.[node] !== cc) {
          ccs ??= { ...binding.performanceControllerMidiCCs };
          if (cc === undefined) delete ccs[node]; else ccs[node] = cc;
        }
      }
      merged.live_nodes = [...live];
      known.set(bindingId, merged);
      if (!values && !ccs && !changedChannel) continue;
      if (bindings === state.sequencerInstruments) bindings = bindings.slice();
      if (ccs || changedChannel) mappingsChanged = true;
      bindings[index] = { ...binding,
        ...(changedChannel ? { controllerMidiChannel: choice } : {}),
        ...(values ? { performanceControllerValues: values } : {}),
        ...(ccs ? { performanceControllerMidiCCs: ccs } : {}) };
    }
    if (bindings !== state.sequencerInstruments) {
      rack = bindings;
      set({ sequencerInstruments: mappingsChanged ? bindings : markValueChange(state.sequencerInstruments, bindings) });
    }
  };

  const refresh: Actions["refreshPerformanceControllers"] = async id => {
    const epoch = context().performanceWorkspaceGeneration;
    const snapshots = await api.getPerformanceControllers(id);
    if (get().performanceWorkspaceGeneration === epoch && get().activeSessionId === id) receive(id, snapshots);
  };

  const flush = async (): Promise<void> => {
    if (timer) { clearTimeout(timer); timer = undefined; }
    if (running) { await running; return flush(); }
    running = (async () => {
      while (true) {
        const state = context();
        const id = state.activeSessionId, epoch = state.performanceWorkspaceGeneration;
        if (!id || state.activeSessionWorkspaceGeneration !== epoch) return;
        if (!sessionIsCurrent(state)) {
          // A stopped session will be rebuilt from the authored rack at Start.
          if (pending.size && state.activeSessionState === "running") {
            set({ performanceControllerSyncError: audioCopy(state.guiLanguage)("rebuildSession") });
          }
          return;
        }
        const byId = activeBindings(state);
        const next = [...pending].find(([bindingId, edits]) => edits.size && byId.has(bindingId));
        if (!next) return;
        const [bindingId, edits] = next;
        try {
          if ([...edits.keys()].some(node => known.get(bindingId)?.revisions[node] === undefined)) {
            await refresh(id);
            if (id !== get().activeSessionId || epoch !== get().performanceWorkspaceGeneration) continue;
          }
          if (!sessionIsCurrent(get())) continue;
          const snapshot = known.get(bindingId);
          if (!snapshot) return;
          const sent = new Map(edits);
          const values: Record<string, number | null> = {}, midi_ccs: Record<string, number | null> = {}, revisions: Record<string, number> = {};
          const midi_revisions: Record<string, number> = {}, initial_revisions: Record<string, number> = {};
          for (const [node, edit] of sent) {
            if (edit.cc !== undefined && snapshot.midi_revisions?.[node] !== undefined) midi_revisions[node] = edit.midiRevision ?? snapshot.midi_revisions[node];
            if (edit.value !== undefined) {
              values[node] = edit.value;
              const revision = edit.initialRevision ?? snapshot.initial_revisions?.[node];
              if (revision !== undefined) initial_revisions[node] = revision;
            }
            if (edit.cc !== undefined) midi_ccs[node] = edit.cc;
            revisions[node] = edit.revision ?? snapshot.revisions[node];
          }
          let result: PerformanceControllerSnapshot;
          let conflict = false;
          try { result = await api.patchPerformanceControllers(id, bindingId, { values, midi_ccs, revisions, ...(Object.keys(initial_revisions).length ? { initial_revisions } : {}), ...(Object.keys(midi_revisions).length ? { midi_revisions } : {}) }); }
          catch (error) {
            if (!isApiError(error) || error.status !== 409) throw error;
            const parsed = JSON.parse(error.body) as { detail?: { snapshot?: PerformanceControllerSnapshot } };
            if (!parsed.detail?.snapshot) throw error;
            result = parsed.detail.snapshot; conflict = true;
          }
          if (id !== get().activeSessionId || epoch !== get().performanceWorkspaceGeneration) continue;
          if (!sessionIsCurrent(get())) continue;
          for (const [node, edit] of sent) {
            const latest = edits.get(node);
            if (latest?.sequence === edit.sequence) {
              if (conflict && edit.cc !== undefined) edits.set(node, { cc: edit.cc, revision: result.revisions[node], midiRevision: result.midi_revisions?.[node], sequence: ++sequence });
              else edits.delete(node);
            }
            else if (latest && !conflict) {
              if (latest.revision === edit.revision) latest.revision = result.revisions[node];
              if (latest.initialRevision === edit.initialRevision) latest.initialRevision = result.initial_revisions?.[node];
            }
          }
          if (!edits.size) pending.delete(bindingId);
          receive(id, { [bindingId]: result });
          set({ performanceControllerSyncError: null });
        } catch (error) {
          if (id !== get().activeSessionId || epoch !== get().performanceWorkspaceGeneration) continue;
          set({ performanceControllerSyncError: error instanceof Error ? error.message : String(error) });
          throw error;
        }
      }
    })();
    try { await running; } finally { running = undefined; }
  };

  function edit(bindingId: string, nodeId: string, change: { value?: number | null; cc?: number | null }) {
    const state = context(), binding = state.sequencerInstruments.find(item => item.id === bindingId);
    const patch = state.patches.find(item => item.id === binding?.patchId);
    const definition = patch?.performance_controllers?.find(item => item.node_id === nodeId);
    if (!binding || !definition || definition.error) return;
    if (change.cc !== undefined && ((binding.midiChannel === 0 && definition.update_mode !== "live") || (change.cc !== null && (!Number.isInteger(change.cc) || change.cc < 1 || change.cc > 50)))) return;
    if (change.value !== undefined && change.value !== null) {
      if (!Number.isFinite(change.value)) return;
      change.value = normalizeControllerValue(change.value, definition);
    }
    const values = { ...binding.performanceControllerValues }, ccs = { ...binding.performanceControllerMidiCCs };
    for (const [field, target] of [["value", values], ["cc", ccs]] as const) {
      if (change[field] === null) delete target[nodeId];
      else if (change[field] !== undefined) target[nodeId] = change[field];
    }
    const edits = pending.get(bindingId) ?? new Map<string, Edit>();
    setLiveValue(rackKey(bindingId, nodeId));
    edits.set(nodeId, { ...edits.get(nodeId), ...change, initialRevision: known.get(bindingId)?.initial_revisions?.[nodeId], revision: known.get(bindingId)?.revisions[nodeId], midiRevision: known.get(bindingId)?.midi_revisions?.[nodeId], sequence: ++sequence });
    pending.set(bindingId, edits);
    const bindings = state.sequencerInstruments.map(item => item.id === bindingId
      ? { ...item, performanceControllerValues: values, performanceControllerMidiCCs: ccs, performanceControllerNotice: false } : item);
    set({ sequencerInstruments: change.cc !== undefined || binding.performanceControllerNotice
      ? bindings : markValueChange(state.sequencerInstruments, bindings) });
    if (!timer) timer = setTimeout(() => { timer = undefined; void flush().catch(() => undefined); }, 34);
  }

  type RoutingEdit = { choice: ControllerMidiChannel } | { nodeId: string; cc: number | null };
  function queueRemap(bindingId: string, request: RoutingEdit) {
    const epoch = get().performanceWorkspaceGeneration;
    mappingWork = (mappingWork ?? Promise.resolve()).then(() => {
      if (get().performanceWorkspaceGeneration === epoch) return remap(bindingId, request, epoch);
    });
  }

  async function remap(bindingId: string, request: RoutingEdit, epoch: number) {
    let initial = context();
    if ("nodeId" in request && !initial.sequencer.controllerSequencers.some(t => t.automationTarget?.instrumentId === bindingId)) {
      edit(bindingId, request.nodeId, { cc: request.cc });
      return;
    }
    const choices: Record<string, string> = {};
    while (true) {
      initial = context();
      if (initial.performanceWorkspaceGeneration !== epoch) return;
      // Cancel, Undo and scope changes can alter playback without replacing the authored sequencer.
      const musicChanged = (state: AppStore) => state.sequencer !== initial.sequencer ||
        state.sequencerEditRevision !== initial.sequencerEditRevision;
      const affected = new Set(initial.sequencer.controllerSequencers.filter(t => t.automationTarget?.instrumentId === bindingId).map(t => t.id));
      if (hasChangedClipDrafts(initial.sequencer.clipArrangement, Object.fromEntries(Object.entries(initial.clipDrafts).filter(([, d]) => affected.has(d.target.laneId)))) ||
          affected.has(useStructureDraft.getState().draft?.laneId ?? "")) {
        set({ performanceControllerSyncError: automationCopy(initial.guiLanguage).saveDrafts });
        return;
      }
      const binding = initial.sequencerInstruments.find(b => b.id === bindingId);
      if (!binding) return;
      let change: Partial<typeof binding>;
      if ("choice" in request) {
        const { choice } = request;
        if (binding.midiChannel || choice === (binding.controllerMidiChannel ?? "auto")) return;
        if (typeof choice === "number" && (!Number.isInteger(choice) || choice < 1 || choice > 16)) return;
        change = { controllerMidiChannel: choice };
      } else {
        const { nodeId, cc } = request;
        const definition = initial.patches.find(p => p.id === binding.patchId)?.performance_controllers?.find(d => d.node_id === nodeId);
        if (!definition || definition.error || (!binding.midiChannel && definition.update_mode !== "live") ||
            cc !== null && (!Number.isInteger(cc) || cc < 1 || cc > 50)) return;
        const mappings = { ...binding.performanceControllerMidiCCs };
        if (cc === null) delete mappings[nodeId]; else mappings[nodeId] = cc;
        change = { performanceControllerMidiCCs: mappings };
      }
      const bindings = initial.sequencerInstruments.map(b => b.id === bindingId ? { ...b, ...change } : b);
      try {
        let sequencer = initial.sequencer;
        if ("nodeId" in request) {
          sequencer = reconcileAutomation(sequencer, bindings, initial.patches, choices, initial);
        } else if (affected.size) {
          // A channel change cannot split or merge lanes. Keep their order, drafts and Undo history.
          sequencer = { ...sequencer, controllerSequencers: sequencer.controllerSequencers.map(track =>
            affected.has(track.id) ? automationRouting(track, bindings, initial.patches, initial) : track) };
        }
        let appliedGeneration: number | undefined;
        if (initial.activeSessionId && sessionIsCurrent(initial)) {
          await flush();
          await refresh(initial.activeSessionId);
          if (get().performanceWorkspaceGeneration !== epoch || get().activeSessionId !== initial.activeSessionId) return;
          if (musicChanged(get()) || !sessionIsCurrent(get())) continue;
          const snapshot = known.get(bindingId);
          if (!snapshot) throw new Error("Instrument controller state is unavailable.");
          remapping.add(bindingId);
          const delta = (source: PerformanceControllerSnapshot, restore = false) => {
            if ("choice" in request) return {
              controller_midi_channel: restore ? binding.controllerMidiChannel ?? "auto" : request.choice,
              channel_revision: source.channel_revision, revisions: {}
            };
            const { nodeId, cc } = request;
            return {
              midi_ccs: { [nodeId]: restore ? binding.performanceControllerMidiCCs?.[nodeId] ?? null : cc },
              revisions: { [nodeId]: source.revisions[nodeId] },
              midi_revisions: source.midi_revisions ? { [nodeId]: source.midi_revisions[nodeId] } : undefined
            };
          };
          const result = await api.patchPerformanceControllers(initial.activeSessionId, bindingId, {
            ...delta(snapshot),
            sequencer_config: affected.size ? { ...automationRuntimeConfig(sequencer), expected_generation: initial.activeConfigurationGeneration } : undefined });
          appliedGeneration = result.configuration_generation;
          if (affected.size && appliedGeneration === undefined) throw new Error("Missing sequencer acknowledgement. Reload the session.");
          const current = get();
          if (current.performanceWorkspaceGeneration !== epoch || current.activeSessionId !== initial.activeSessionId) { remapping.delete(bindingId); return; }
          if (affected.size && musicChanged(current)) {
            // A musical edit arrived while preparing. Restore the old assignment together
            // with that newer music; never overwrite it with the prepared snapshot.
            const restored = await api.patchPerformanceControllers(initial.activeSessionId, bindingId, {
              ...delta(result, true),
              sequencer_config: { ...automationRuntimeConfig(current.sequencer), expected_generation: appliedGeneration }
            });
            remapping.delete(bindingId);
            if (get().performanceWorkspaceGeneration !== epoch || get().activeSessionId !== initial.activeSessionId) return;
            if (restored.configuration_generation === undefined) throw new Error("Missing sequencer acknowledgement. Reload the session.");
            set({ activeConfigurationGeneration: Math.max(get().activeConfigurationGeneration, restored.configuration_generation) });
            continue;
          }
        }
        remapping.delete(bindingId);
        const current = get();
        if (current.performanceWorkspaceGeneration !== epoch || affected.size && musicChanged(current)) throw new Error("The performance changed while remapping automation. Retry the assignment.");
        set({ sequencer: affected.size ? sequencer : current.sequencer, sequencerInstruments: current.sequencerInstruments.map(b => b.id === bindingId ? { ...b, ...change } : b),
          ...(appliedGeneration !== undefined ? {
            activeConfigurationGeneration: Math.max(current.activeConfigurationGeneration, appliedGeneration),
            coordinatedEditRevision: current.sequencerEditRevision + 1
          } : {}),
          sequencerEditRevision: current.sequencerEditRevision + Number(affected.size > 0),
          performanceControllerSyncError: current.activeSessionId && !sessionIsCurrent(current)
            ? audioCopy(current.guiLanguage)("rebuildSession") : null });
        if (current.activeSessionId) await refresh(current.activeSessionId);
        return;
      } catch (error) {
        remapping.delete(bindingId);
        if (get().performanceWorkspaceGeneration !== epoch || get().activeSessionId !== initial.activeSessionId) return;
        if (error instanceof AutomationMergeConflict) {
          const selected = await chooseAutomationMerge(error);
          if (!selected || get().performanceWorkspaceGeneration !== epoch) return;
          choices[error.key] = selected;
        } else {
          set({ performanceControllerSyncError: error instanceof Error ? error.message : String(error) });
          return;
        }
      }
    }
  }

  onMixerConnected(id => { if (get().activeSessionId === id) void refresh(id).then(flush).catch(() => undefined); });
  return { setPerformanceControllerValue: (binding, node, value) => edit(binding, node, { value }),
    setPerformanceControllerChannel: (binding, choice) => {
      queueRemap(binding, { choice });
    },
    setPerformanceControllerMidiCC: (binding, node, cc) => {
      if (!get().sequencer.controllerSequencers.some(t => t.automationTarget?.instrumentId === binding)) edit(binding, node, { cc });
      else queueRemap(binding, { nodeId: node, cc });
    },
    flushPerformanceControllers: () => mappingWork ? mappingWork.then(flush) : flush(), receivePerformanceControllers: receive, refreshPerformanceControllers: refresh };
}
