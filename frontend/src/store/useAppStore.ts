import { readTakes } from "../lib/singer";
import { sameControllerSetup } from "./controllerValues";
import { clearLiveAutomation } from "../lib/liveAutomation";
import { checkAuthoredVersion } from "./authoredFormats";
import { librarySaveCopy } from "../lib/librarySaveCopy";
import { readBanks } from "../lib/markovPresets";
import { libraryBaseline, loadedBaseline, performanceBaseline } from "./performanceChanges";
import { prepareInstrumentLaneGroups } from "../lib/clipArranger/rackLaneRouting";
import { versionNameError } from "../lib/versionNameCopy";
import { performanceSaveFolder, historyRackBindings, toPatchListItem } from "../lib/patchCatalog";
import { sameDx7Banks } from "../lib/dx7Banks";
import { observeMusicalEdit, observeStructuralEdit } from "./arrangementEdits";
import { useArrangementEdits, workingArrangement, workingSequencer } from "../lib/clipArranger/editSession";
import { sameSongEdits, songPatternEdits } from "../lib/clipArranger/songDrafts";
import { automationRouting, mappedControls, reconcileAutomation } from "../lib/clipArranger/automation";
import { isClipArrangerEnabled } from "../lib/clipArranger/feature";
import { useAutomationMerge } from "../lib/clipArranger/automationMerge";
import { refreshDuplicateEditors, reviewStructureDraft, useStructureDraft } from "../lib/clipArranger/structureStore";
import { arrangementTimings } from "../lib/clipArranger/migration";
import { matchesReplacement, confirmReplacement, resolveClipDrafts } from "../lib/clipArranger/draftResolution";
import { migrateSequencerTiming } from "../lib/sequencerTimingMigration";
import { createArrangerHistoryActions, emptyArrangerHistory, historyMatches, readArrangerHistory } from "./arrangerHistory";
import { reconcileLaneOutput } from "../lib/laneOutput";
import { instrumentMetadata } from "../lib/instrumentTypes";
import { executeStereoCommand, reconcileAudioGraph, deleteAudioGraphItems } from "../lib/audioBlocks";
import { addControlFlowBlock, BRANCH_OPCODES, patchSchemaVersion } from "../lib/controlFlow";
import { addBranchNode, branchOpcodeAllowed } from "../lib/branchTransfer";
import { controlFlowCopy } from "../lib/controlFlowCopy";
import { stereoOpcodeDirection } from "../lib/stereoCatalog";
import { createPerformanceControllerActions } from "./appStorePerformanceControllers";
import { readRoutingLayout } from "../lib/routingLayout";
import { createMixerActions, initialMixerState } from "./appStoreMixer";
import { hasSampleMaps, parseSampleAssets, readSampleBinding, sampleManifest } from "../lib/samplePlayer";
import { sampleCopy } from "../lib/sampleCopy";
import { audioCopy } from "../lib/audioCopy";
import { sessionAudioSignature, sessionIsCurrent, sessionRendererRequest } from "./sessionSignature";
import { emptyAudioGraph, emptyMixer, migrateAudio } from "../lib/audioRouting";
import { create } from "zustand";

import { api, isApiError } from "../api/client";
import {
  normalizeBrowserClockLatencySettings,
  resolveDefaultBrowserClockLatencySettings
} from "../lib/browserClockLatencyConfig";
import { normalizeGuiLanguage } from "../lib/guiLanguage";
import { normalizeParallelBatchFrames, PARALLEL_BATCH_FRAMES_DEFAULT } from "../lib/parallelPlaybackConfig";
import type {
  AppPage,
  GuiLanguage,
  NodeInstance,
  Patch,
  PersistedAppState,
  SequencerConfigSnapshot,
  SessionEvent
} from "../types";
import type { AppStore, EditablePatch, InstrumentTabState } from "./appStoreTypes";
import {
  APP_STATE_PERSIST_DEBOUNCE_MS,
  APP_STATE_VERSION,
  type PersistWatchState,
  buildPersistedAppStateSnapshot,
  buildSequencerConfigSnapshot,
  capturePersistWatchState,
  createInstrumentTab,
  defaultEditablePatch,
  defaultParams,
  defaultSequencerInstruments,
  defaultSequencerState,
  newPerformanceSequencerState,
  hasPersistableStateChange,
  hydrateEmbeddedPerformancePatches,
  initialBrowserClockLatencySettings,
  initialPatch,
  initialSequencerRuntimeState,
  initialSequencerState,
  initialTab,
  shouldDeferSequencerPersistence,
  normalizeAppPage,
  normalizeEngineConfig,
  normalizeMidiInputSelection,
  normalizePatch,
  normalizePersistedInstrumentTabs,
  normalizePersistedSequencerInstruments,
  normalizeSequencerState,
  normalizeSessionInstrumentAssignments,
  parseSequencerConfigSnapshot,
  performablePatches,
  randomPosition,
  sameAssignments,
  sequencerInstrumentsForPerformablePatches,
  sequencerRuntimeStateFromSequencer,
  updatePatchInTabs,
  normalizePatchGraph
} from "./appStoreModel";
import { createSequencerStoreActions } from "./appStoreSequencerActions";

export { ALWAYS_ON_REQUIRES_INLETA_MESSAGE } from "./appStoreModel";


let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistInFlight: Promise<boolean> | null = null;
let persistFailures = 0;
let pendingPersistState: PersistWatchState | null = null;
let lastPersistedSignature: string | null = null;
let lastPersistWatchState: PersistWatchState | null = null;
let performanceLoadRequest = 0;
let bootstrapLoadInFlight: Promise<void> | null = null;
let sessionCreationInFlight: Promise<string> | null = null;
let sessionStartInFlight: Promise<void> | null = null;
let sessionRequestGeneration = 0;

// List refreshes, local saves and clones must make the same decision about
// running sessions. An unrelated catalog revision must not rebuild the rack.
function catalogChange(state: AppStore, patches: AppStore["patches"]): Partial<AppStore> {
  if (sessionAudioSignature(state) === sessionAudioSignature({ ...state, patches })) return { patches };
  const message = audioCopy(state.guiLanguage)("rebuildSession");
  return {
    patches,
    sequencerInstruments: sequencerInstrumentsForPerformablePatches(state.sequencerInstruments, patches),
    ...(state.activeSessionId && state.activeSessionState === "running" && sessionIsCurrent(state)
      ? { mixerSyncError: message, performanceControllerSyncError: message } : {})
  };
}

export const useAppStore = create<AppStore>((set, get) => {
  const commitCurrentPatch = (patch: EditablePatch, extra?: Partial<AppStore>, replaceDraft = false) => {
    patch = { ...patch, ...instrumentMetadata(patch), schema_version: patchSchemaVersion(patch.schema_version, patch.graph) };
    const state = get();
    const instrumentTabs = updatePatchInTabs(state.instrumentTabs, state.activeInstrumentTabId, patch, replaceDraft);
    set({
      ...extra,
      currentPatch: patch,
      instrumentTabs
    });
  };

  const patchRequests = new Map<string, number>();
  const beginPatchRequest = () => {
    const state = get();
    const tabId = state.activeInstrumentTabId;
    const generation = (patchRequests.get(tabId) ?? 0) + 1;
    patchRequests.set(tabId, generation);
    const view = state.instrumentTabs.find(tab => tab.id === tabId)?.viewGeneration ?? 0;
    return { tabId, generation, view, patch: state.currentPatch };
  };
  const finishPatchRequest = (
    request: ReturnType<typeof beginPatchRequest>, saved: EditablePatch,
    preserveEdits: boolean, extra: Partial<AppStore> = {}
  ) => {
    const state = get();
    const tab = state.instrumentTabs.find(item => item.id === request.tabId);
    if (!tab || (tab.viewGeneration ?? 0) !== request.view || patchRequests.get(request.tabId) !== request.generation) {
      set(extra);
      return;
    }
    let patch = saved;
    if (tab.patch !== request.patch) {
      if (!preserveEdits || tab.patch.id !== request.patch.id) {
        set(extra);
        return;
      }
      patch = {
        ...tab.patch, id: saved.id, created_at: saved.created_at, updated_at: saved.updated_at,
        name: tab.patch.name === request.patch.name ? saved.name : tab.patch.name
      };
    }
    set({
      ...extra,
      instrumentTabs: updatePatchInTabs(state.instrumentTabs, request.tabId, patch, !preserveEdits),
      ...(state.activeInstrumentTabId === request.tabId ? { currentPatch: patch } : {})
    });
  };

  return {
    ...initialMixerState(), routingLayout: {},
    ...createArrangerHistoryActions(set, get),
    ...createMixerActions(set, get),
    ...createPerformanceControllerActions(set, get),
    performanceControllerSyncError: null,
    loading: false,
    error: null,
    hasLoadedBootstrap: false,
    sampleUploads: 0,
    dx7BankEdits: {},

    activePage: "instrument",
    guiLanguage: "english",
    markovPresets: undefined, engineConfig: normalizeEngineConfig(undefined),
    browserClockLatencySettings: initialBrowserClockLatencySettings,
    parallelRenderBatchFrames: PARALLEL_BATCH_FRAMES_DEFAULT,
    setParallelRenderBatchFrames: (frames) => {
      if (get().activeSessionState === "running" || get().loading) return;
      set({ parallelRenderBatchFrames: normalizeParallelBatchFrames(frames) });
    },
    parallelPlaybackEnabled: true,
    setParallelPlaybackEnabled: (enabled) => {
      if (get().activeSessionState === "running" || get().loading) return;
      set({ parallelPlaybackEnabled: enabled });
    },

    opcodes: [],
    patches: [],
    performances: [],
    midiInputs: [],

    instrumentTabs: [initialTab],
    activeInstrumentTabId: initialTab.id,
    currentPatch: initialPatch,

    sequencer: initialSequencerState,
    sequencerRuntime: initialSequencerRuntimeState,
    sequencerEditRevision: 0,
    clipDrafts: {},
    clipEditingKey: null,
    clipAuditionDraft: null,
    padAudition: null,
    arrangerHistory: emptyArrangerHistory(),
    arrangerHistoryNotice: false,
    arrangerHistoryRestoreRevision: 0,
    sequencerEditingPads: {},
    performanceAuditions: {},
    selectSequencerEditingPad: (id, pad) => set(state => ({ sequencerEditingPads: { ...state.sequencerEditingPads, [id]: Math.max(0, Math.min(7, Math.round(pad))) } })),
    sequencerInstruments: [],
    performanceWorkspaceGeneration: 0,
    savedPerformanceBaseline: null,
    currentPerformanceId: null, currentPerformanceUpdatedAt: null,
    pendingPerformanceFolder: null,
    currentVersionId: null,
    performanceName: "Untitled Performance",
    performanceDescription: "",

    activeSessionId: null,
    activeSessionWorkspaceGeneration: 0,
    activeConfigurationGeneration: 0,
    coordinatedEditRevision: null,
    activeSessionState: "idle",
    activeMidiInput: null,
    activeSessionInstruments: [],
    compileOutput: null,

    events: [],

    setActivePage: (page) => {
      set({ activePage: page });
    },

    setGuiLanguage: (language) => {
      set({ guiLanguage: normalizeGuiLanguage(language) });
    },

    setBrowserClockLatencySettings: (settings) => {
      set({
        browserClockLatencySettings: normalizeBrowserClockLatencySettings(
          settings,
          resolveDefaultBrowserClockLatencySettings()
        )
      });
    },

    addInstrumentTab: () => {
      const tab = createInstrumentTab();
      set((state) => ({
        instrumentTabs: [...state.instrumentTabs, tab],
        activeInstrumentTabId: tab.id,
        currentPatch: tab.patch
      }));
    },

    closeInstrumentTab: (tabId) => {
      patchRequests.delete(tabId);
      const state = get();
      if (state.instrumentTabs.length <= 1) {
        const replacement = createInstrumentTab();
        set({
          instrumentTabs: [replacement],
          activeInstrumentTabId: replacement.id,
          currentPatch: replacement.patch
        });
        return;
      }

      const index = state.instrumentTabs.findIndex((tab) => tab.id === tabId);
      if (index < 0) {
        return;
      }

      const nextTabs = state.instrumentTabs.filter((tab) => tab.id !== tabId);
      if (state.activeInstrumentTabId !== tabId) {
        set({ instrumentTabs: nextTabs });
        return;
      }

      const nextActive = nextTabs[Math.max(0, index - 1)] ?? nextTabs[0];
      set({
        instrumentTabs: nextTabs,
        activeInstrumentTabId: nextActive.id,
        currentPatch: nextActive.patch
      });
    },

    setActiveInstrumentTab: (tabId) => {
      const tab = get().instrumentTabs.find((candidate) => candidate.id === tabId);
      if (!tab) {
        return;
      }

      set({
        activeInstrumentTabId: tabId,
        currentPatch: tab.patch
      });
    },

    loadBootstrap: async () => {
      if (get().hasLoadedBootstrap) {
        return;
      }
      if (bootstrapLoadInFlight) {
        return bootstrapLoadInFlight;
      }

      const initialState = get();
      const initialActivePage = initialState.activePage;
      const initialGuiLanguage = initialState.guiLanguage;

      bootstrapLoadInFlight = (async () => {
        set({ loading: true, error: null });
        try {
          const [opcodes, patches, performances, midiInputs, persistedState] = await Promise.all([
            api.listOpcodes(),
            api.listPatches(),
            api.listPerformances(),
            api.listMidiInputs(),
            api
              .getAppState()
              .then((response) => response.state)
              .catch((error: unknown) => {
                if (
                  error instanceof Error &&
                  (error.message.includes("API 404") || error.message.includes("App state not found"))
                ) {
                  return null;
                }
                throw error;
              })
          ]);

          let currentPatch = defaultEditablePatch();
          if (patches.length > 0) {
            const full = await api.getPatch(patches[0].id);
            currentPatch = normalizePatch(full);
          }

          let activePage: AppPage = "instrument";
          let instrumentTabs: InstrumentTabState[] = [createInstrumentTab(currentPatch)];
          let activeInstrumentTabId = instrumentTabs[0].id;
          let sequencer = isClipArrangerEnabled() ? newPerformanceSequencerState() : defaultSequencerState();
          let restoredHistory = readArrangerHistory(undefined, sequencer);
          let sequencerRuntime = sequencerRuntimeStateFromSequencer(sequencer);
          let sequencerInstruments = defaultSequencerInstruments(patches, currentPatch);
          let currentPerformanceId: string | null = null;
          let currentPerformanceUpdatedAt: string | null = null;
          let currentVersionId: string | null = null;
          let performanceName = "Untitled Performance";
          let performanceDescription = "";
          let guiLanguage: GuiLanguage = "english";
          let browserClockLatencySettings = resolveDefaultBrowserClockLatencySettings();
          let markovPresets: AppStore["markovPresets"];
          let engineConfig = normalizeEngineConfig(undefined);
          let parallelRenderBatchFrames = PARALLEL_BATCH_FRAMES_DEFAULT;

          const preferredMidi = normalizeMidiInputSelection(get().activeMidiInput, midiInputs);
          let routingLayout: AppStore["routingLayout"] = {};
          let audioGraph = emptyAudioGraph();
          let mixer = emptyMixer();
          let migrationNotice = false;
          let activeMidiInput = preferredMidi ?? midiInputs[0]?.id ?? null;

          if (persistedState && typeof persistedState === "object" && !Array.isArray(persistedState)) {
            const payload = migrateSequencerTiming(persistedState, true) as Partial<PersistedAppState>;
            if (payload.version === 26 || payload.version === 25 || payload.version === 24 || payload.version === 23 || payload.version === 22 || payload.version === 21 || payload.version === 20 || payload.version === 19 || payload.version === 18 || payload.version === 17 || payload.version === 16 || payload.version === 15 || payload.version === 14 || payload.version === 13 || payload.version === 12 || payload.version === 11 || payload.version === 10 || payload.version === 9 || payload.version === 8 || payload.version === 7 || payload.version === 6 || payload.version === 5 || payload.version === APP_STATE_VERSION || payload.version === 3 || payload.version === 2 || payload.version === 1) {
              const restoredTabs = normalizePersistedInstrumentTabs(payload.instrumentTabs);
              if (restoredTabs.length > 0) {
                instrumentTabs = restoredTabs;
                activeInstrumentTabId =
                  typeof payload.activeInstrumentTabId === "string" &&
                  instrumentTabs.some((tab) => tab.id === payload.activeInstrumentTabId)
                    ? payload.activeInstrumentTabId
                    : instrumentTabs[0].id;
                currentPatch =
                  instrumentTabs.find((tab) => tab.id === activeInstrumentTabId)?.patch ?? instrumentTabs[0].patch;
              }

              activePage = normalizeAppPage(payload.activePage);
              guiLanguage = normalizeGuiLanguage(payload.guiLanguage);
              markovPresets = readBanks(payload.markovPresets);
              engineConfig = normalizeEngineConfig(payload.engineConfig);
              parallelRenderBatchFrames = normalizeParallelBatchFrames(payload.parallelRenderBatchFrames);
              browserClockLatencySettings = normalizeBrowserClockLatencySettings(
                payload.browserClockLatencySettings,
                browserClockLatencySettings
              );
              sequencer = { ...normalizeSequencerState(payload.sequencer), ...readTakes(payload.singerTakes) };
              checkAuthoredVersion("recovery", payload.version, sequencer, payload.mixer, payload.sequencerInstruments, payload.arrangerHistory);
              restoredHistory = readArrangerHistory(payload.arrangerHistory, sequencer);

              const availableInstrumentPatches = performablePatches(patches);
              const fallbackPatchId = availableInstrumentPatches[0]?.id ?? null;
              sequencerInstruments = normalizePersistedSequencerInstruments(
                payload.sequencerInstruments,
                availableInstrumentPatches,
                fallbackPatchId,
                payload.sampleAssets
              );
              sequencer = prepareInstrumentLaneGroups(sequencer, sequencerInstruments);
              sequencerRuntime = sequencerRuntimeStateFromSequencer(sequencer);

              ({ audioGraph, mixer, migrationNotice } = migrateAudio(sequencerInstruments, patches, (payload.version ?? 1) >= 2 ? payload.audioGraph : undefined, payload.mixer));

              routingLayout = readRoutingLayout(payload.routingLayout, sequencerInstruments, audioGraph);
              currentPerformanceId =
                typeof payload.currentPerformanceId === "string" &&
                performances.some((performance) => performance.id === payload.currentPerformanceId)
                  ? payload.currentPerformanceId
                  : null;
              // A fresh catalog or recovery comparison cannot grant permission to replace a newer working copy.
              currentPerformanceUpdatedAt = currentPerformanceId && typeof payload.currentPerformanceUpdatedAt === "string"
                ? payload.currentPerformanceUpdatedAt : null;
              currentVersionId = currentPerformanceId && typeof payload.currentVersionId === "string" ? payload.currentVersionId : null;
              performanceName =
                typeof payload.performanceName === "string" && payload.performanceName.trim().length > 0
                  ? payload.performanceName
                  : "Untitled Performance";
              performanceDescription =
                typeof payload.performanceDescription === "string" ? payload.performanceDescription : "";

              const persistedMidiInput = normalizeMidiInputSelection(payload.activeMidiInput, midiInputs);
              if (persistedMidiInput) {
                activeMidiInput = persistedMidiInput;
              }
            }
          }

          const savedPerformanceBaseline = currentPerformanceId
            ? await api.getPerformance(currentPerformanceId).then(saved => libraryBaseline(saved, patches)).catch(() => null)
            : null;
          const latestState = get();
          const activePageChangedDuringBootstrap =
            !latestState.hasLoadedBootstrap && latestState.activePage !== initialActivePage;
          const guiLanguageChangedDuringBootstrap =
            !latestState.hasLoadedBootstrap && latestState.guiLanguage !== initialGuiLanguage;

          const resolvedActivePage = activePageChangedDuringBootstrap ? latestState.activePage : activePage;
          const resolvedGuiLanguage = guiLanguageChangedDuringBootstrap ? latestState.guiLanguage : guiLanguage;

          lastPersistWatchState = {
            activePage: resolvedActivePage,
            guiLanguage: resolvedGuiLanguage,
            browserClockLatencySettings,
            markovPresets, engineConfig,
            parallelRenderBatchFrames,
            instrumentTabs,
            activeInstrumentTabId,
            sequencer, routingLayout,
            arrangerHistory: restoredHistory.arrangerHistory,
            sequencerInstruments,
            audioGraph, mixer,
            currentPerformanceId, currentPerformanceUpdatedAt,
            currentVersionId,
            performanceName,
            performanceDescription,
            activeMidiInput
          };

          const baselineSnapshot = buildPersistedAppStateSnapshot(lastPersistWatchState);
          if (migrationNotice) await api.saveAppState(baselineSnapshot);
          lastPersistedSignature = JSON.stringify(baselineSnapshot);

          set({
            opcodes,
            patches,
            performances,
            midiInputs,
            activeMidiInput,
            activePage: resolvedActivePage,
            guiLanguage: resolvedGuiLanguage,
            browserClockLatencySettings,
            markovPresets, engineConfig,
            parallelRenderBatchFrames,
            instrumentTabs,
            activeInstrumentTabId,
            currentPatch,
            sequencer,
            routingLayout,
            ...restoredHistory,
            sequencerRuntime,
            sequencerInstruments,
            audioGraph, mixer, migrationNotice,
            currentPerformanceId, currentPerformanceUpdatedAt,
            currentVersionId,
            performanceName,
            performanceDescription,
            savedPerformanceBaseline,
            hasLoadedBootstrap: true,
            loading: false,
            error: null
          });
        } catch (error) {
          set({
            hasLoadedBootstrap: true,
            loading: false,
            error: error instanceof Error ? error.message : "Failed to load bootstrap data"
          });
        } finally {
          bootstrapLoadInFlight = null;
        }
      })();

      return bootstrapLoadInFlight;
    },

    loadPatch: async (patchId) => {
      const existingTab = get().instrumentTabs.find((tab) => tab.patch.id === patchId);
      if (existingTab) {
        set({
          activeInstrumentTabId: existingTab.id,
          currentPatch: existingTab.patch,
          error: null
        });
        return;
      }

      const request = beginPatchRequest();
      set({ loading: true, error: null });
      try {
        const patch = await api.getPatch(patchId);
        const currentPatch = normalizePatch(patch);
        finishPatchRequest(request, currentPatch, false);
        set({ loading: false, error: null });
      } catch (error) {
        set({
          loading: false,
          error: error instanceof Error ? error.message : "Failed to load patch"
        });
      }
    },

    refreshPatches: async () => {
      const patches = await api.listPatches();
      set(state => catalogChange(state, patches));
      return patches;
    },

    refreshPerformances: async () => {
      const performances = await api.listPerformances();
      set({ performances });
      return performances;
    },

    loadPerformance: async (performanceId, confirmed, versionId) => {
      const generation = get().performanceWorkspaceGeneration;
      if (!await confirmReplacement(get(), confirmed)) return;
      if (get().activeSessionState === "running") { set({ error: "Stop to edit routing" }); return; }
      const request = ++performanceLoadRequest;
      const isCurrent = () => request === performanceLoadRequest &&
        get().performanceWorkspaceGeneration === generation && get().activeSessionState !== "running";
      set({ loading: true, error: null });
      try {
        // Loading a checkpoint can create historical patches. Read the target
        // revision first and guard every transition into the restoration step.
        const cancelled = () => {
          if (isCurrent()) return false;
          if (request === performanceLoadRequest) set({ loading: false });
          return true;
        };
        const workingCopy = await api.getPerformance(performanceId);
        if (cancelled()) return;
        const performance = versionId
          ? await api.loadVersion(performanceId, versionId, workingCopy.updated_at)
          : workingCopy;
        if (versionId && cancelled()) return;
        const state = get();
        const hydrated = versionId
          ? { snapshot: performance.config, patches: await api.listPatches() }
          : await hydrateEmbeddedPerformancePatches(performance.config, state.patches, performance, isCurrent);
        if (cancelled()) return;
        const availableInstrumentPatches = performablePatches(hydrated.patches);
        const fallbackPatchId =
          availableInstrumentPatches[0]?.id ?? (state.currentPatch.is_template === true ? null : state.currentPatch.id ?? null);
        const parsed = parseSequencerConfigSnapshot(hydrated.snapshot, availableInstrumentPatches, fallbackPatchId);

        set({
          patches: hydrated.patches,
          markovPresets: parsed.markovPresets, engineConfig: parsed.engineConfig,
          sequencer: parsed.sequencer,
          arrangerHistory: parsed.arrangerHistory,
          arrangerHistoryNotice: parsed.arrangerHistoryNotice,
          sequencerRuntime: sequencerRuntimeStateFromSequencer(parsed.sequencer),
          sequencerInstruments: parsed.instruments,
          routingLayout: parsed.routingLayout,
          audioGraph: parsed.audioGraph, mixer: parsed.mixer, migrationNotice: parsed.migrationNotice,
          performanceWorkspaceGeneration: get().performanceWorkspaceGeneration + 1,
          dx7BankEdits: {},
          sequencerEditingPads: {},
          performanceAuditions: {},
          savedPerformanceBaseline: versionId ? libraryBaseline(workingCopy, hydrated.patches) : loadedBaseline(performance, parsed),
          currentPerformanceUpdatedAt: workingCopy.updated_at,
          currentPerformanceId: performance.id,
          pendingPerformanceFolder: null,
          currentVersionId: versionId ?? (performance.config.versionBase?.performanceId === performance.id ? performance.config.versionBase.id : null),
          performanceName: performance.name,
          performanceDescription: performance.description,
          loading: false,
          error: null
        });
      } catch (error) {
        if (request !== performanceLoadRequest) return;
        set({
          loading: false,
          error: error instanceof Error ? error.message : "Failed to load performance"
        });
      }
    },

    newPatch: () => {
      commitCurrentPatch(defaultEditablePatch(), undefined, true);
    },

    newPatchFromTemplate: (template) => {
      const draft = defaultEditablePatch();
      const graph = normalizePatchGraph(structuredClone(template.graph));
      delete graph.ui_layout.editor_state;
      commitCurrentPatch({
        ...draft,
        description: template.description,
        is_template: false,
        always_on: template.always_on === true,
        instrument_type: template.instrument_type,
        graph
      }, undefined, true);
    },

    setCurrentPatchMeta: (name, description) => {
      const current = get().currentPatch;
      commitCurrentPatch({
        ...current,
        name,
        description
      });
    },

    setCurrentPatchTemplate: (isTemplate) => {
      const current = get().currentPatch;
      commitCurrentPatch({
        ...current,
        is_template: isTemplate
      });
    },

    setCurrentPatchType: (instrumentType) => {
      const current = get().currentPatch;
      commitCurrentPatch({
        ...current,
        instrument_type: instrumentType,
        always_on: instrumentType === "continuous"
      });
    },

    setCurrentPerformanceMeta: (name, description) => {
      set({
        performanceName: name,
        performanceDescription: description
      });
    },

    clearCurrentPerformanceSelection: () => {
      set({ currentPerformanceId: null, currentPerformanceUpdatedAt: null, pendingPerformanceFolder: null, currentVersionId: null, savedPerformanceBaseline: null });
    },

    newPerformanceWorkspace: async () => {
      if (!await resolveClipDrafts(get().sequencer.clipArrangement, get().clipDrafts)) return;
      if (get().activeSessionState === "running") { set({ error: "Stop to edit routing" }); return; }
      const nextSequencer = newPerformanceSequencerState();
      set({
        performanceWorkspaceGeneration: get().performanceWorkspaceGeneration + 1,
        dx7BankEdits: {},
        sequencerEditingPads: {},
        performanceAuditions: {},
        markovPresets: undefined, engineConfig: normalizeEngineConfig(undefined),
        sequencer: nextSequencer,
        arrangerHistory: emptyArrangerHistory(),
        arrangerHistoryNotice: false,
        sequencerRuntime: sequencerRuntimeStateFromSequencer(nextSequencer),
        sequencerInstruments: [],
        ...initialMixerState(), routingLayout: {},
        savedPerformanceBaseline: null,
        currentPerformanceId: null, currentPerformanceUpdatedAt: null,
        pendingPerformanceFolder: performanceSaveFolder(get()),
        currentVersionId: null,
        performanceName: "new performance",
        performanceDescription: "new performance",
        compileOutput: null,
        error: null
      });
    },

    setGraph: (graph) => {
      const current = get().currentPatch;
      commitCurrentPatch({
        ...current,
        graph: normalizePatchGraph(reconcileAudioGraph(current.graph, graph))
      });
    },

    addNodeFromOpcode: (opcode, position, target) => {
      if (target && !branchOpcodeAllowed(opcode.name)) throw new Error(`${opcode.name} must remain in the main graph.`);
      const current = get().currentPatch;
      if (BRANCH_OPCODES.has(opcode.name)) {
        const copy = controlFlowCopy(get().guiLanguage);
        commitCurrentPatch({ ...current, graph: addControlFlowBlock(current.graph, opcode.name === "If" ? "if" : "switch", position,
          [copy("true"), copy("false"), copy("default")]) });
        return;
      }
      const direction = stereoOpcodeDirection(opcode.name);
      if (direction) {
        commitCurrentPatch({ ...current, graph: executeStereoCommand(current.graph, { kind: "create", direction, position }) });
        return;
      }
      const index = current.graph.nodes.length;

      const node: NodeInstance = {
        id: crypto.randomUUID(),
        opcode: opcode.name,
        params: defaultParams(opcode),
        position: position ?? randomPosition(index)
      };

      commitCurrentPatch({
        ...current,
        graph: addBranchNode(current.graph, node, target)
      });
    },

    removeNode: (nodeId) => {
      const current = get().currentPatch;
      commitCurrentPatch({
        ...current,
        graph: deleteAudioGraphItems(current.graph, [nodeId])
      });
    },

    removeConnection: (connectionIndex) => {
      const current = get().currentPatch;
      commitCurrentPatch({
        ...current,
        graph: {
          ...current.graph,
          connections: current.graph.connections.filter((_, index) => index !== connectionIndex)
        }
      });
    },

    saveCurrentPatch: async (copy) => {
      const current = {
        ...get().currentPatch,
        graph: normalizePatchGraph(get().currentPatch.graph)
      };
      commitCurrentPatch(current, { loading: true, error: null });
      const request = beginPatchRequest();

      try {
        const payload = {
          name: copy?.cloneName ?? current.name,
          description: current.description,
          is_template: current.is_template,
          always_on: current.always_on,
          instrument_type: current.instrument_type,
          schema_version: current.schema_version,
          graph: current.graph
        };

        let saved: Patch;
        if (current.id && !copy) {
          if (!current.updated_at) throw new Error(librarySaveCopy(get().guiLanguage).patchConflict);
          saved = await api.updatePatch(current.id, { ...payload, expected_updated_at: current.updated_at });
        } else {
          saved = await api.createPatch(payload);
        }

        const patches = [toPatchListItem(saved), ...get().patches.filter(p => p.id !== saved.id)];
        const normalizedPatch = normalizePatch(saved);
        const state = get();

        const hasKnownBindings = state.sequencerInstruments.length > 0;
        finishPatchRequest(request, normalizedPatch, true, {
          ...catalogChange(state, patches),
          ...(!hasKnownBindings ? { sequencerInstruments: defaultSequencerInstruments(patches, normalizedPatch) } : {})
        });
        // The returned document carries the canonical controller and MIDI
        // metadata. Refreshing the full library is unnecessary for this write.
        const recovered = await persistExplicitSave();
        set({ loading: false, error: recovered ? null : librarySaveCopy(state.guiLanguage).recovery });
        if (!hasKnownBindings && normalizedPatch.graph.audio_interface?.guided && normalizedPatch.graph.audio_interface.role === "instrument") await get().ensureMaster();
      } catch (error) {
        set({
          loading: false,
          error: isApiError(error) && error.status === 409 ? librarySaveCopy(get().guiLanguage).patchConflict
            : error instanceof Error ? error.message : "Failed to save patch"
        });
      }
    },

    savePerformanceVersion: async (label) => {
      const state = get();
      if (state.loading || state.sampleUploads || !label.trim() || !state.performanceName.trim()) return false;
      set({ loading: true, error: null });
      try {
        const version = await api.saveVersion({
          ...(!state.currentPerformanceId ? { folder: performanceSaveFolder(state) } : {}),
          performance_id: state.currentPerformanceId, parent_id: state.currentVersionId, label,
          name: state.performanceName.trim(), description: state.performanceDescription,
          config: state.buildSequencerConfigSnapshot()
        });
        const created = !state.currentPerformanceId;
        if (created) {
          const item = { id: version.performance_id, folder: performanceSaveFolder(state), name: state.performanceName.trim(),
            description: state.performanceDescription, updated_at: version.created_at };
          set(current => ({ performances: [item, ...current.performances.filter(p => p.id !== item.id)] }));
        }
        if (get().performanceWorkspaceGeneration !== state.performanceWorkspaceGeneration ||
            get().currentPerformanceId !== state.currentPerformanceId) {
          set({ loading: false });
          return false;
        }
        set({ currentPerformanceId: version.performance_id, currentVersionId: version.id,
          currentPerformanceUpdatedAt: created ? version.created_at : state.currentPerformanceUpdatedAt,
          ...(created ? { pendingPerformanceFolder: null, savedPerformanceBaseline: performanceBaseline(state), dx7BankEdits: {} } : {}) });
        const recovered = await persistExplicitSave();
        set({ loading: false, error: recovered ? null : librarySaveCopy(state.guiLanguage).recovery });
        return true;
      } catch (error) {
        set({ loading: false, error: versionNameError(error, state.guiLanguage) });
        return false;
      }
    },

    saveCurrentPerformance: async (clone) => {
      const state = get();
      if (state.loading) return false;
      if (state.sampleUploads) { set({ error: sampleCopy(state.guiLanguage).wait }); return false; }
      if (!clone && state.currentPerformanceId && !state.currentPerformanceUpdatedAt) {
        set({ error: librarySaveCopy(state.guiLanguage).conflict });
        return false;
      }
      const name = (clone?.cloneName ?? state.performanceName).trim();
      if (name.length === 0) {
        set({ error: "Performance name is required." });
        return false;
      }

      const replacement = clone ? await confirmReplacement(state) : null;
      if (clone && (!replacement || get().loading || get().activeSessionState === "running" ||
          get().performanceWorkspaceGeneration !== state.performanceWorkspaceGeneration)) return false;
      set({ loading: true, error: null });
      try {
        const snapshot = buildSequencerConfigSnapshot(state.sequencer, state.sequencerInstruments, state.audioGraph, state.mixer, state.arrangerHistory, state.routingLayout, state.engineConfig, state.markovPresets);
        const selectedPatchIds = [
          ...new Set([...snapshot.instruments,...historyRackBindings(snapshot)].map((instrument) => instrument.patchId.trim()).filter((patchId) => patchId.length > 0))
        ];
        const selectedPatches = await Promise.all(selectedPatchIds.map((patchId) => api.getPatch(patchId)));
        const patchNameById = new Map(selectedPatches.map((patch) => [patch.id, patch.name]));
        const configWithEmbeddedPatches: SequencerConfigSnapshot = {
          ...snapshot,
          ...(!clone && state.currentPerformanceId && state.currentVersionId
            ? { versionBase: { performanceId: state.currentPerformanceId, id: state.currentVersionId } } : {}),
          instruments: snapshot.instruments.map((instrument) => ({
            ...instrument,
            patchName: patchNameById.get(instrument.patchId) ?? instrument.patchName
          })),
          patchDefinitions: selectedPatches.map((patch) => ({
            sourcePatchId: patch.id,
            name: patch.name,
            description: patch.description,
            isTemplate: patch.is_template,
            alwaysOn: patch.always_on,
            instrumentType: patch.instrument_type,
            schema_version: patch.schema_version,
            graph: patch.graph
          }))
        };

        const payload = {
          ...(clone || state.pendingPerformanceFolder !== null ? { folder: performanceSaveFolder(state) } : {}),
          name,
          description: state.performanceDescription,
          config: configWithEmbeddedPatches
        };

        const saved = !clone && state.currentPerformanceId
          ? await api.updatePerformance(state.currentPerformanceId, { ...payload, expected_updated_at: state.currentPerformanceUpdatedAt! })
          : await api.createPerformance(payload);
        const { id, folder, description, updated_at } = saved;
        const current = get();
        const performances = [{ id, folder, name: saved.name, description, updated_at }, ...current.performances.filter(p => p.id !== id)];
        if (current.performanceWorkspaceGeneration !== state.performanceWorkspaceGeneration ||
            current.currentPerformanceId !== state.currentPerformanceId) {
          set({ performances, loading: false });
          return false;
        }
        set({
          performances,
          currentPerformanceUpdatedAt: updated_at,
          ...(clone ? { currentVersionId: null } : {}),
          // A late copy must not discard drafts opened after the original confirmation.
          ...(replacement && matchesReplacement(current, replacement) ? {
              performanceWorkspaceGeneration: current.performanceWorkspaceGeneration + 1,
              sequencerEditingPads: {}, performanceAuditions: {},
              sequencerRuntime: sequencerRuntimeStateFromSequencer(current.sequencer)
            } : {}),
          savedPerformanceBaseline: { ...performanceBaseline(state), name: saved.name, description: saved.description,
            folder: saved.folder ?? performanceSaveFolder(state) },
          // Cartridge edits are locked while saving. Establish the new baseline
          // before unlocking the rack, including saves from the main toolbar.
          dx7BankEdits: {},
          currentPerformanceId: saved.id,
          pendingPerformanceFolder: current.pendingPerformanceFolder === state.pendingPerformanceFolder ? null : current.pendingPerformanceFolder,
          performanceName: current.performanceName === state.performanceName ? saved.name : current.performanceName,
          performanceDescription: current.performanceDescription === state.performanceDescription ? saved.description : current.performanceDescription
        });
        const [recovered, refreshed] = await Promise.all([
          persistExplicitSave(), api.listPerformances().catch(() => null)
        ]);
        const copy = librarySaveCopy(state.guiLanguage);
        set({
          ...(refreshed && get().performances === performances ? { performances: refreshed } : {}),
          loading: false,
          error: !recovered ? copy.recovery : !refreshed ? copy.refresh : null
        });
        return true;
      } catch (error) {
        set({
          loading: false,
          error: isApiError(error) && error.status === 409 ? librarySaveCopy(state.guiLanguage).conflict
            : error instanceof Error ? error.message : "Failed to save performance"
        });
        return false;
      }
    },

    ...createSequencerStoreActions(set, get),
    applyEngineConfig: ({ sr, controlRate, softwareBuffer, hardwareBuffer }) => {
      if (get().activeSessionState === "running" || get().loading) return;
      set({ engineConfig: normalizeEngineConfig({
        ...get().engineConfig, sr, control_rate: controlRate,
        software_buffer: softwareBuffer, hardware_buffer: hardwareBuffer
      }) });
    },

    applyDx7Banks: (original, generation, banks) => {
      const state = get();
      if (state.activeSessionState === "running" || state.loading || sessionStartInFlight || sessionCreationInFlight ||
          generation !== state.performanceWorkspaceGeneration || !state.sequencerInstruments.includes(original)) return false;
      if (sameDx7Banks(original.dx7Banks, banks)) return true;
      const edits = { ...state.dx7BankEdits };
      const before = edits[original.id] ?? original.dx7Banks ?? {};
      if (sameDx7Banks(before, banks)) delete edits[original.id];
      else edits[original.id] = before;
      set({ dx7BankEdits: edits, sequencerInstruments: state.sequencerInstruments.map(row => row === original ?
        {...row, dx7Banks: Object.keys(banks).length ? banks : undefined} : row) });
      return true;
    },

    applySampleMap: (original, generation, map, assets) => {
      const state = get();
      const binding = state.sequencerInstruments.find(row => row.id === original.id);
      const copy = sampleCopy(state.guiLanguage);
      if (state.performanceWorkspaceGeneration !== generation || binding !== original) throw new Error(copy.stale);
      if (state.activeSessionState === "running" || sessionStartInFlight || sessionCreationInFlight) throw new Error(copy.lock);
      const capable = state.patches.some(patch => patch.id === binding.patchId && patch.has_sample_player && !patch.always_on);
      if (!capable && map?.entries.length) throw new Error(copy.incompatible);
      const validated = readSampleBinding(map, parseSampleAssets(assets));
      set({ sequencerInstruments: state.sequencerInstruments.map(row => row.id === binding.id ?
        { ...row, sampleMap: validated.sampleMap, sampleAssets: validated.sampleAssets } : row) });
    },

    ensureSession: async () => {
      if (get().sampleUploads) throw new Error(sampleCopy(get().guiLanguage).wait);
      if (sessionCreationInFlight) return sessionCreationInFlight;
      const generation = sessionRequestGeneration;
      const task = (async () => {
        const requestedBindings = get().sequencerInstruments;
        const workspaceGeneration = get().performanceWorkspaceGeneration;
        const requestedAssignments = normalizeSessionInstrumentAssignments(requestedBindings);
        const rendererRequest = sessionRendererRequest(get());
        const audioSignature = sessionAudioSignature(get());
        const setupIsCurrent = () => generation === sessionRequestGeneration &&
          workspaceGeneration === get().performanceWorkspaceGeneration &&
          requestedBindings === get().sequencerInstruments &&
          audioSignature === sessionAudioSignature(get());
        const sameAudio = get().activeSessionAudioSignature === audioSignature;
        const sameWorkspace = get().activeSessionWorkspaceGeneration === workspaceGeneration;
        let sessionId = get().activeSessionId;

        if (sessionId && sameWorkspace && sameAudio && sameAssignments(requestedAssignments, get().activeSessionInstruments)) {
          try {
            await api.getSession(sessionId);
            await get().flushMixer();
            await get().flushPerformanceControllers();
            if (get().activeSessionId !== sessionId || !sessionIsCurrent(get())) {
              throw new Error(audioCopy(get().guiLanguage)("rebuildSession"));
            }
            return sessionId;
          } catch (error) {
            if (!isApiError(error) || error.status !== 404) {
              throw error;
            }

            set({
              activeSessionId: null,
              activeSessionState: "idle",
              activeSessionInstruments: [],
              compileOutput: null,
              events: []
            });
            sessionId = null;
          }
        }

        if (sessionId && (!sameWorkspace || !sameAudio || !sameAssignments(requestedAssignments, get().activeSessionInstruments))) {
          if (get().activeSessionState === "running") {
            throw new Error(audioCopy(get().guiLanguage)("rebuildSession"));
          }
          try {
            await api.stopSession(sessionId);
          } catch {
            // Ignore if session wasn't running.
          }
          try {
            await api.deleteSession(sessionId);
          } catch {
            // Ignore cleanup failures and continue with a fresh session.
          }

          set({
            activeSessionId: null,
            activeSessionState: "idle",
            activeSessionInstruments: [],
            compileOutput: null,
            events: []
          });
          sessionId = null;
        }

        if (sessionId) {
          return sessionId;
        }

        const assets = hasSampleMaps(requestedBindings) ? sampleManifest(requestedBindings) : undefined;
        const requestedMixer = get().mixer;
        const session = await api.createSession({
          instruments: requestedAssignments, audio_graph: get().audioGraph, mixer: requestedMixer,
          ...rendererRequest, sample_assets: assets, engine_config: get().engineConfig
        });
        if (!setupIsCurrent()) {
          await api.deleteSession(session.session_id);
          throw new Error("Instrument session creation was cancelled because the setup changed.");
        }
        sessionId = session.session_id;

        const midiInput = get().activeMidiInput;
        let boundMidiInput = midiInput;
        if (midiInput) {
          try {
            const boundSession = await api.bindMidiInput(sessionId, midiInput);
            boundMidiInput = boundSession.midi_input ?? midiInput;
          } catch {
            // Keep session creation successful even if MIDI binding fails.
          }
        }

        if (!setupIsCurrent()) {
          await api.deleteSession(sessionId);
          throw new Error("Instrument session creation was cancelled.");
        }
        set({
          activeSessionId: sessionId,
          activeSessionWorkspaceGeneration: workspaceGeneration,
          activeConfigurationGeneration: 0,
          coordinatedEditRevision: null,
          activeSessionAudioSignature: audioSignature,
          mixerSyncError: null,
          performanceControllerSyncError: null,
          activeSessionState: session.state,
          activeMidiInput: boundMidiInput,
          activeSessionInstruments: session.instruments.length > 0 ? session.instruments : requestedAssignments
        });
        if (get().mixer !== requestedMixer) await get().flushMixer();
        return sessionId;
      })();
      sessionCreationInFlight = task;
      try {
        return await task;
      } finally {
        if (sessionCreationInFlight === task) sessionCreationInFlight = null;
      }
    },

    compileSession: async () => {
      set({ loading: true, error: null });
      try {
        const current = {
          ...get().currentPatch,
          graph: normalizePatchGraph(get().currentPatch.graph)
        };

        const patchName = current.name.trim().length > 0 ? current.name.trim() : "Untitled Patch";
        const compileOutput = await api.compileDraft({
          name: patchName,
          description: current.description,
          is_template: false,
          always_on: current.always_on,
          instrument_type: current.instrument_type,
          schema_version: current.schema_version,
          graph: current.graph
        }, get().engineConfig);

        set({
          compileOutput,
          loading: false,
          error: null
        });
        return compileOutput;
      } catch (error) {
        set({
          loading: false,
          error: error instanceof Error ? error.message : "Failed to compile session"
        });
        return null;
      }
    },

    startSession: async () => {
      if (get().sampleUploads) { set({ error: sampleCopy(get().guiLanguage).wait }); return; }
      if (sessionStartInFlight) return sessionStartInFlight;
      const generation = sessionRequestGeneration;
      const task = (async () => {
        set({ loading: true, error: null });
        try {
          const sessionId = await get().ensureSession();
          if (generation !== sessionRequestGeneration) return;
          if (get().activeSessionState === "running") { set({ loading: false }); return; }
          const compileOutput = await api.compileSession(sessionId);
          if (generation !== sessionRequestGeneration) return;
          const response = await api.startSession(sessionId);
          if (generation !== sessionRequestGeneration || get().activeSessionId !== sessionId) {
            await api.stopSession(sessionId);
            return;
          }
          set({ compileOutput, activeSessionState: response.state, loading: false });
        } catch (error) {
          if (generation === sessionRequestGeneration) set({ loading: false,
            activeSessionState: get().activeSessionState === "running" ? "running" : "error",
            error: error instanceof Error ? error.message : "Failed to start session" });
        }
      })();
      sessionStartInFlight = task;
      try {
        await task;
      } finally {
        if (sessionStartInFlight === task) sessionStartInFlight = null;
      }
    },

    stopSession: async () => {
      sessionRequestGeneration += 1;
      set({ loading: false });
      const sessionId = get().activeSessionId;
      if (!sessionId) {
        return;
      }

      set({ loading: true, error: null });
      try {
        const response = await api.stopSession(sessionId);
        set({
          activeSessionState: response.state,
          loading: false,
          sequencerRuntime: { ...get().sequencerRuntime, arpeggiatorStatusById: {} }
        });
      } catch (error) {
        set({
          loading: false,
          activeSessionState: "error",
          error: error instanceof Error ? error.message : "Failed to stop session"
        });
      }
    },

    panicSession: async () => {
      const sessionId = get().activeSessionId;
      if (!sessionId) {
        return;
      }

      set({ loading: true, error: null });
      try {
        await api.panicSession(sessionId);
        set({ loading: false });
      } catch (error) {
        set({
          loading: false,
          error: error instanceof Error ? error.message : "Failed to send panic"
        });
      }
    },

    bindMidiInput: async (midiInput: string) => {
      const sessionId = get().activeSessionId;
      if (!sessionId) {
        set({ activeMidiInput: midiInput });
        return;
      }

      set({ loading: true, error: null });
      try {
        const session = await api.bindMidiInput(sessionId, midiInput);
        set({
          activeSessionState: session.state,
          activeMidiInput: session.midi_input ?? midiInput,
          loading: false
        });
      } catch (error) {
        set({
          loading: false,
          error: error instanceof Error ? error.message : "Failed to bind MIDI input"
        });
      }
    },

    pushEvent: (event: SessionEvent) => {
      const events = get().events;
      set({ events: [...events.slice(-199), event] });
      if (event.type === "renderer_failed" && event.session_id === get().activeSessionId) {
        set({ activeSessionState: "error", error: String(event.payload.detail ?? "Audio rendering failed") });
        get().syncSequencerRuntime({ isPlaying: false });
      }
    }
  };
});

function schedulePersistedAppState(state: PersistWatchState) {
  pendingPersistState = state;
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void flushPersistedAppState();
  }, Math.min(30_000, APP_STATE_PERSIST_DEBOUNCE_MS * 2 ** Math.min(persistFailures, 7)));
}

async function flushPersistedAppState(): Promise<boolean> {
  if (persistInFlight) return persistInFlight;
  const pending = pendingPersistState;
  if (!pending) return true;
  pendingPersistState = null;
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = null;

  // Watch snapshots hold immutable references only. Clone and serialize once per burst.
  persistInFlight = Promise.resolve().then(async () => {
    const snapshot = buildPersistedAppStateSnapshot(pending);
    const signature = JSON.stringify(snapshot);
    if (signature !== lastPersistedSignature) await api.saveAppState(snapshot);
    lastPersistedSignature = signature;
    persistFailures = 0;
    const state = useAppStore.getState();
    if (state.error === librarySaveCopy(state.guiLanguage).recovery) useAppStore.setState({ error: null });
    return true;
  }).catch(() => {
    pendingPersistState ??= pending;
    persistFailures += 1;
    return false;
  }).finally(() => {
    persistInFlight = null;
    if (pendingPersistState && persistTimer === null) schedulePersistedAppState(pendingPersistState);
  });
  return persistInFlight;
}

async function persistExplicitSave(): Promise<boolean> {
  while (persistInFlight) await persistInFlight;
  const state = useAppStore.getState();
  if (!state.hasLoadedBootstrap) return true;
  // Include deferred edits even while the sequencer is playing.
  lastPersistWatchState = pendingPersistState = capturePersistWatchState(state);
  return flushPersistedAppState();
}

useAppStore.subscribe((state, previous) => {
  if (state.performanceWorkspaceGeneration !== previous.performanceWorkspaceGeneration || !state.sequencer.clipArrangement && previous.sequencer.clipArrangement) {
    useArrangementEdits.setState({ session: null, vocalDraft: undefined });
    return;
  }
  observeMusicalEdit(state, previous);
});

// Draft edits use the normal audio preparation revision. Opening an editor or updating
// its selection leaves the audio revision alone. Drafts never enter the authored sequencer.
useAppStore.subscribe((state, previous) => {
  if (state.clipDrafts === previous.clipDrafts || state.sequencerEditRevision !== previous.sequencerEditRevision ||
      state.performanceWorkspaceGeneration !== previous.performanceWorkspaceGeneration) return;
  if (Object.keys(state.clipDrafts).some(key => state.clipDrafts[key].transposeEdits !== previous.clipDrafts[key]?.transposeEdits) || !sameSongEdits(songPatternEdits(workingSequencer(previous.sequencer), previous.clipDrafts), songPatternEdits(workingSequencer(state.sequencer), state.clipDrafts))) {
    useAppStore.setState({ sequencerEditRevision: state.sequencerEditRevision + 1 });
  }
});

useStructureDraft.subscribe(({ draft }, previous) => {
  observeStructuralEdit(draft, previous.draft);
  if (draft?.roots === previous.draft?.roots && draft?.editIntent?.scope === previous.draft?.editIntent?.scope) return;
  const state = useAppStore.getState();
  const model = workingArrangement(state.sequencer);
  if (!model || (!draft?.cursor && !previous.draft?.cursor)) return;
  const timings = arrangementTimings(state.sequencer);
  const changed = reviewStructureDraft(model, previous.draft, timings).result !== reviewStructureDraft(model, draft, timings).result;
  const clipDrafts = refreshDuplicateEditors(draft, state.clipDrafts);
  if (changed || clipDrafts !== state.clipDrafts) useAppStore.setState({
    clipDrafts, clipEditingKey: state.clipEditingKey && clipDrafts[state.clipEditingKey] ? state.clipEditingKey : null,
    sequencerEditRevision: state.sequencerEditRevision + Number(changed)
  });
});

// Channel/patch/rack changes derive bound routing without re-enabling suspended sources.
useAppStore.subscribe((state, previous) => {
  if (state !== useAppStore.getState() || state.sequencer === previous.sequencer && sameControllerSetup(state.sequencerInstruments, previous.sequencerInstruments) && state.patches === previous.patches &&
      state.mixer.midiChannel === previous.mixer.midiChannel && state.audioGraph.insertOwners === previous.audioGraph.insertOwners) return;
  if (state.patches !== previous.patches || state.sequencerInstruments !== previous.sequencerInstruments) {
    const changedControls = state.sequencer.controllerSequencers.some(t => {
      if (!t.automationTarget) return false;
      const before = previous.sequencerInstruments.find(b => b.id === t.automationTarget!.instrumentId);
      const after = state.sequencerInstruments.find(b => b.id === t.automationTarget!.instrumentId);
      const oldIds = new Map(before ? mappedControls(before, previous.patches).map(d => [d.node_id, d.cc]) : []);
      const newIds = new Map(after ? mappedControls(after, state.patches).map(d => [d.node_id, d.cc]) : []);
      return t.automationTarget.controllerNodeIds.some(id => oldIds.get(id) !== newIds.get(id));
    });
    if (changedControls) {
      try {
        const sequencer = reconcileAutomation(state.sequencer, state.sequencerInstruments, state.patches, {}, state);
        if (sequencer !== state.sequencer) { useAppStore.setState({ sequencer }); return; }
      } catch { /* Capacity may prevent a split. Retain the complete source, suspended below. */ }
    }
  }
  const tracks = state.sequencer.controllerSequencers.map(t => automationRouting(t, state.sequencerInstruments, state.patches, state));
  if (tracks.some((t, i) => t !== state.sequencer.controllerSequencers[i])) useAppStore.setState({ sequencer: { ...state.sequencer, controllerSequencers: tracks } });
});

// Invalidate outside the component lifetime, including edits made while collapsed.
useAppStore.subscribe((state, previous) => {
  if (state.performanceWorkspaceGeneration !== previous.performanceWorkspaceGeneration) {
    useAutomationMerge.getState().resolve?.(null);
    useStructureDraft.setState({draft:null});
    useAppStore.setState({ clipDrafts: {}, clipEditingKey: null, clipAuditionDraft: null, padAudition: null });
  }
  if (state.sequencer !== previous.sequencer && state.arrangerHistory === previous.arrangerHistory &&
      state.arrangerHistory.entries.length && !historyMatches(state.sequencer, state.arrangerHistory)) {
    useAppStore.setState({ arrangerHistory: emptyArrangerHistory(), arrangerHistoryNotice: true });
  }
});

useAppStore.subscribe((state, previous) => {
  if (state.activeSessionId !== previous.activeSessionId ||
      state.performanceWorkspaceGeneration !== previous.performanceWorkspaceGeneration ||
      state.activeSessionInstruments !== previous.activeSessionInstruments ||
      (previous.activeSessionState === "running" && state.activeSessionState !== "running")) clearLiveAutomation();
});

reconcileLaneOutput(useAppStore.getState().sequencer, false, useAppStore.getState().sequencerInstruments);
useAppStore.subscribe((state, previous) => {
  if (state.sequencer !== previous.sequencer || !sameControllerSetup(state.sequencerInstruments, previous.sequencerInstruments) || state.performanceWorkspaceGeneration !== previous.performanceWorkspaceGeneration) {
    reconcileLaneOutput(state.sequencer, state.performanceWorkspaceGeneration !== previous.performanceWorkspaceGeneration, state.sequencerInstruments);
  }
});

// A replacement engine session never inherits the previous session's playback overlays.
useAppStore.subscribe((state, previous) => {
  if (state.activeSessionId !== previous.activeSessionId) {
    useAppStore.setState({ performanceAuditions: {}, sequencerRuntime: sequencerRuntimeStateFromSequencer({ ...state.sequencer, isPlaying: false }) });
  }
});

useAppStore.subscribe((state, previous) => {
  // A prior subscriber may have invalidated history in a nested update.
  if (state !== useAppStore.getState()) return;
  if (!state.hasLoadedBootstrap) {
    return;
  }

  const watchState = capturePersistWatchState(state);
  const transportStopped = previous.sequencerRuntime.isPlaying && !state.sequencerRuntime.isPlaying;
  if (!transportStopped && !hasPersistableStateChange(watchState, lastPersistWatchState)) {
    return;
  }
  // Sequencer edits and controller-value updates wait until transport stops
  // (or another persistable setting changes). Explicit Save still works.
  if (shouldDeferSequencerPersistence(watchState, lastPersistWatchState, state.sequencerRuntime.isPlaying)) return;

  lastPersistWatchState = watchState;
  schedulePersistedAppState(watchState);
});
