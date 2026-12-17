import { beginMixerEdit, mixKey, receiveMixerAutomation } from "../lib/liveAutomation";
import { onMixerConnected, sendMixerUpdate } from "../lib/mixerRuntime";
import type { StoreApi } from "zustand";
import { api } from "../api/client";
import { MASTER, defaultStrip, emptyAudioGraph, emptyMixer, newRoute, mainPorts } from "../lib/audioRouting";
import { audioCopy } from "../lib/audioCopy";
import { canBypassInsert } from "../lib/insertRouting";
import type { MixerState } from "../types";
import type { AppStore } from "./appStoreTypes";
import { sessionIsCurrent } from "./sessionSignature";

type Actions = Pick<AppStore, "setAudioGraph" | "setMixerMidiChannel" | "setMixerStrip" | "setMixerSend" | "flushMixer" | "ensureMaster">;
export function createMixerActions(set: StoreApi<AppStore>["setState"], get: StoreApi<AppStore>["getState"]): Actions {
  let pending: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let dirty = false;
  let lastSentAt = -Infinity;
  let sessionRevision: { id: string; revision: number } | undefined;
  type Touch = { id: string; parameter: "gain" | "balance" | "send" };
  let touches = new Map<string, Touch>();
  let touchSession: string | null = null;
  const touch = (id: string, parameter: Touch["parameter"]) => {
    const session = get().activeSessionId;
    if (session !== touchSession) touches.clear();
    touchSession = session;
    if (session) {
      const key = mixKey(id, parameter);
      touches.set(key, { id, parameter });
      beginMixerEdit(key);
    }
  };
  const flush = async (immediate = true) => {
    if (pending) { clearTimeout(pending); pending = undefined; }
    if (running) { await running; if (dirty) return flush(immediate); return; }
    if (!immediate && Date.now() - lastSentAt < 34) { schedule(); return; }
    const state = get();
    if (!state.activeSessionId || state.activeSessionWorkspaceGeneration !== state.performanceWorkspaceGeneration) return;
    if (!sessionIsCurrent(state)) {
      if (dirty) set({ mixerSyncError: audioCopy(state.guiLanguage)("rebuildSession") });
      return;
    }
    const id = state.activeSessionId;
    const current = () => get().activeSessionId === id &&
      get().performanceWorkspaceGeneration === state.performanceWorkspaceGeneration && sessionIsCurrent(get());
    const pendingTouches = touchSession === id ? touches : new Map<string, Touch>();
    touches = new Map();
    const mixer: MixerState & { touched?: Touch[] } = structuredClone(state.mixer);
    if (pendingTouches.size) mixer.touched = [...pendingTouches.values()];
    dirty = false;
    running = (async () => {
      try {
        if (sessionRevision?.id !== id) {
          const current = await api.getMixer(id);
          sessionRevision = { id, revision: current.revision };
        }
        if (!current()) return;
        lastSentAt = Date.now();
        const response = await (sendMixerUpdate(id, mixer, sessionRevision.revision) ?? api.updateMixer(id, mixer, sessionRevision.revision));
        if (!current()) return;
        sessionRevision = { id, revision: response.revision };
        receiveMixerAutomation(response.automation, new Set([...pendingTouches.keys()].filter(key => !touches.has(key))));
        set({ mixerSyncError: null, ...(response.configuration_generation === undefined ? {} : {
          activeConfigurationGeneration: Math.max(get().activeConfigurationGeneration, response.configuration_generation)
        }) });
      } catch (e) {
        if (!current()) return;
        sessionRevision = undefined;
        if (touchSession === id) for (const [key, value] of pendingTouches) touches.set(key, value);
        dirty = true;
        const message = e instanceof Error ? e.message : "Mixer update failed";
        set({ mixerSyncError: message });
        throw e;
      }
    })();
    try { await running; } finally { running = undefined; }
    if (dirty) { if (immediate) await flush(); else schedule(); }
  };
  const schedule = () => {
    dirty = true;
    if (!pending) pending = setTimeout(() => { pending = undefined; void flush(false).catch(() => undefined); }, 34);
  };
  onMixerConnected((id) => { if (get().activeSessionId === id) { sessionRevision = undefined; schedule(); } });
  return {
    setAudioGraph: (audioGraph, newSendIds = []) => {
      if (get().activeSessionState === "running") return;
      if (audioGraph.routes.length > 1024) { set({ error: audioCopy(get().guiLanguage)("routeLimit") }); return; }
      const mixer = get().mixer;
      const ids = new Set(audioGraph.routes.map((r) => r.id));
      const sends = Object.fromEntries(Object.entries(mixer.sends).filter(([id]) => ids.has(id)));
      for (const id of newSendIds) if (ids.has(id)) sends[id] = { gainDb: null, tap: "post" };
      set({ audioGraph: { ...audioGraph, masterId: audioGraph.masterId ?? MASTER }, mixer: { ...mixer, sends }, error: null });
    },
    setMixerMidiChannel: (midiChannel) => {
      set({ mixer: { ...get().mixer, midiChannel } });
      schedule();
    },
    setMixerStrip: (id, update) => {
      const state = get();
      const binding = state.sequencerInstruments.find((item) => item.id === id);
      if ("gainCC" in update || "gainDb" in update && state.mixer.strips[id]?.gainCC != null) touch(id, "gain");
      if ("balanceCC" in update || "balance" in update && state.mixer.strips[id]?.balanceCC != null) touch(id, "balance");
      if (update.bypass && !canBypassInsert(state.audioGraph, id, state.patches.find((patch) => patch.id === binding?.patchId))) return;
      set({ mixer: { ...state.mixer, strips: { ...state.mixer.strips, [id]: { ...defaultStrip(), ...state.mixer.strips[id], ...update } } } });
      schedule();
    },
    setMixerSend: (ids, update) => {
      const state = get();
      const sends = { ...state.mixer.sends };
      for (const id of ids) {
        if ("gainCC" in update || "gainDb" in update && sends[id]?.gainCC != null) touch(id, "send");
        sends[id] = { ...(sends[id] ?? { gainDb: null, tap: "post" }), ...update };
      }
      set({ mixer: { ...state.mixer, sends } });
      schedule();
    },
    flushMixer: flush,
    ensureMaster: () => {
      const state = get();
      if (state.audioGraph.masterId && state.audioGraph.masterId !== MASTER) throw new Error(audioCopy(state.guiLanguage)("repairMaster"));
      if (state.activeSessionState === "running") {
        if (state.audioGraph.masterId === MASTER) return MASTER;
        throw new Error("Stop to edit routing");
      }
      const audioGraph = { ...state.audioGraph, masterId: MASTER, routes: [...state.audioGraph.routes] };
      for (const binding of state.sequencerInstruments) {
        const patch = state.patches.find(p => p.id === binding.patchId);
        if (patch?.audio_interface?.guided && patch.audio_interface.role === "instrument" && !audioGraph.routes.some(r => r.sourceId === binding.id)) {
          const ports = mainPorts(patch, "output");
          if (ports.length === 2) audioGraph.routes.push(...ports.map((sourcePort, i) => newRoute({ sourceId: binding.id, sourcePort, targetId: MASTER, targetPort: i ? "right" : "left", kind: "main", sourceStage: "strip", targetStage: "input" })));
        }
      }
      if (audioGraph.routes.length > 1024) throw new Error(audioCopy(state.guiLanguage)("routeLimit"));
      set({ audioGraph });
      return MASTER;
    }
  };
}
export const initialMixerState = () => ({ audioGraph: emptyAudioGraph(), mixer: emptyMixer(), migrationNotice: false, activeSessionAudioSignature: "", mixerSyncError: null });
