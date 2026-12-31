import { nativeJsonBlob } from "./nativeBundle";
import { withLaneOutput } from "../lib/laneOutput";
import type { EngineConfig, SessionRendererRequest } from "../types";
import type { SampleAsset, SampleAssets, SessionInstrumentAssignment } from "../types";
import type { AudioDiagnostic, AudioGraph, MixerState, MixerResponse } from "../types";
import type {
  AppStateResponse,
  CompileArtifact,
  CompileResponse,
  GenAudioAssetRef,
  MidiInputRef,
  OpcodeSpec,
  Patch,
  PatchListItem,
  Performance,
  PerformanceListItem,
  PerformanceVersion,
  PersistedAppState,
  RuntimeConfigResponse,
  SequencerConfigSnapshot,
  SessionActionResponse,
  SessionArpeggiatorConfigRequest,
  SessionArpeggiatorStatus,
  SessionCreateResponse,
  SessionSequencerConfigRequest,
  SessionSequencerQueuePadRequest,
  SessionAuditionRequest,
  SessionSequencerStartRequest,
  SessionSequencerSeekRequest,
  SessionSequencerStatus,
  SessionMidiEventRequest,
  SessionInfo
} from "../types";

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";

type PatchWrite = Pick<Patch, "name" | "description" | "is_template" | "always_on" | "instrument_type" | "schema_version" | "graph">;

type SessionSetup = Partial<SessionRendererRequest> & {
  instruments: SessionInstrumentAssignment[];
  engine_config: EngineConfig;
  audio_graph?: AudioGraph;
  mixer?: MixerState;
  sample_assets?: SampleAssets;
};

export class ApiError extends Error {
  status: number;
  statusText: string;
  body: string;
  audioDiagnostics: AudioDiagnostic[];

  constructor(status: number, statusText: string, body: string) {
    let message = body;
    let audioDiagnostics: AudioDiagnostic[] = [];
    try {
      const detail = JSON.parse(body)?.detail;
      if (typeof detail === "string") message = detail;
      if (Array.isArray(detail?.diagnostics) && detail.diagnostics.every((item: unknown) => typeof item === "string")) {
        message = detail.diagnostics.join("\n");
      }
      if (Array.isArray(detail?.audioDiagnostics)) audioDiagnostics = detail.audioDiagnostics;
    } catch { /* Keep non-JSON errors readable too. */ }
    super(`API ${status} ${statusText}: ${message}`);
    this.name = "ApiError";
    this.status = status;
    this.statusText = statusText;
    this.body = body;
    this.audioDiagnostics = audioDiagnostics;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export async function request<T>(path: string, init?: RequestInit, discardResponse = false): Promise<T> {
  const providedHeaders = new Headers(init?.headers ?? {});
  const isFormDataBody = typeof FormData !== "undefined" && init?.body instanceof FormData;
  if (!isFormDataBody && !providedHeaders.has("Content-Type")) {
    providedHeaders.set("Content-Type", "application/json");
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: providedHeaders
  });

  if (!response.ok) {
    const text = await response.text();
    throw new ApiError(response.status, response.statusText, text);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  if (discardResponse) {
    await response.body?.cancel();
    return undefined as T;
  }

  return (await response.json()) as T;
}

async function requestBlob(path: string, init?: RequestInit): Promise<{ blob: Blob; headers: Headers }> {
  const providedHeaders = new Headers(init?.headers ?? {});
  const isFormDataBody = typeof FormData !== "undefined" && init?.body instanceof FormData;
  if (!isFormDataBody && init?.body && !providedHeaders.has("Content-Type")) {
    providedHeaders.set("Content-Type", "application/json");
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: providedHeaders
  });

  if (!response.ok) {
    const text = await response.text();
    throw new ApiError(response.status, response.statusText, text);
  }

  return { blob: await response.blob(), headers: response.headers };
}

export type Dx7Voice = { name: string; algorithm: number; voice: string };

export type Dx7BankInfo = { id: string; name: string; revision: number; created_at: string; updated_at: string };
export type Dx7BankDocument = Dx7BankInfo & { data: string };
const dx7Banks = "/opcodes/fm_dx7/banks";

export const api = {
  dx7Sysex: (voices: string[], channel = 0) => requestBlob("/opcodes/fm_dx7/sysex", {
    method: "POST", body: JSON.stringify({ voices, channel })
  }).then(result => result.blob),
  listDx7Banks: () => request<Dx7BankInfo[]>(dx7Banks),
  getDx7Bank: (id: string) => request<Dx7BankDocument>(dx7Banks + "/" + encodeURIComponent(id)),
  saveDx7Bank: (name: string, data: string, original?: Dx7BankInfo) => request<Dx7BankDocument>(
    original ? dx7Banks + "/" + encodeURIComponent(original.id) + "?revision=" + original.revision : dx7Banks,
    { method: original ? "PUT" : "POST", body: JSON.stringify({ name, data }) }),
  deleteDx7Bank: (bank: Dx7BankInfo) => request<void>(dx7Banks + "/" + encodeURIComponent(bank.id) + "?revision=" + bank.revision,
    { method: "DELETE" }),
  previewDx7: (session: string, assignment: string, voice: string | null) =>
    request<void>(`/sessions/${encodeURIComponent(session)}/instruments/${encodeURIComponent(assignment)}/dx7-preview`,
      { method: "PATCH", body: JSON.stringify({ voice }) }),
  dx7Voices: (file: Blob) => request<Dx7Voice[]>("/opcodes/fm_dx7/voices", {
    method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file
  }),
  repairPerformanceMaster: (config: SequencerConfigSnapshot) => request<SequencerConfigSnapshot>("/performances/repair-master", { method: "POST", body: JSON.stringify({ config }) }),
  listOpcodes: () => request<OpcodeSpec[]>("/opcodes"),
  exportPatchBundle: (payload: Record<string, unknown>) =>
    requestBlob("/bundles/export/patch", { method: "POST", body: nativeJsonBlob(payload) }),
  exportPerformanceBundle: (payload: Record<string, unknown>, editable = false) =>
    requestBlob("/bundles/export/performance" + (editable ? "?editable_only=true" : ""), { method: "POST", body: nativeJsonBlob(payload) }),
  projectVocals: (id: string) => request<{bytes:number; voices:string[]}>(`/bundles/export/project/${encodeURIComponent(id)}/vocals`),
  exportProject: (id: string, editable = false) => requestBlob(`/bundles/export/project/${encodeURIComponent(id)}` + (editable ? "?editable_only=true" : "")),
  importProject: (file: File, folder: string, token?: string) =>
    request<{ id: string; name: string; folder: string }>(`/bundles/import/project?folder=${encodeURIComponent(folder)}`, {
      method: "POST", headers: token ? { "X-Import-Token": token } : { "Content-Type": "application/zip" }, body: token ? undefined : file
    }),
  exportPerformanceCsdBundle: exportCsd,
  stageImport: (file: File) => request<{ token: string; preview: unknown }>("/bundles/import/stage", {
    method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file
  }),
  discardImport: (token: string) => request<void>("/bundles/import/stage", {
    method: "DELETE", headers: { "X-Import-Token": token }
  }).catch(() => undefined), // Abandoned uploads also expire on the server.
  expandStaged: (token: string) => request<unknown>("/bundles/import/expand", {
    method: "POST", headers: { "X-Import-Token": token }
  }),
  commitStaged: (token: string, plan: import("../lib/bundleImportExport").BundleImportPlan) => {
    const { patches, reusedPatches, performance } = plan;
    const choices = performance && {
      ...performance,
      payload: {
        name: performance.payload.name, description: performance.payload.description, folder: performance.payload.folder,
        patchIds: performance.payload.config.instruments.map(item => item.patchId)
      }
    };
    return request<{ patches: { id: string }[]; performance: { id: string } | null }>("/bundles/import/stage/commit", {
      method: "POST", headers: { "X-Import-Token": token }, body: JSON.stringify({ patches, reusedPatches, checkNames: true, performance: choices })
    });
  },
  uploadGenAudioAsset: async (file: File, signal?: AbortSignal) => {
    const response = await fetch(`${API_BASE}/assets/gen-audio`, {
      method: "POST",
      signal,
      headers: {
        "X-File-Name": file.name,
        "Content-Type": file.type && file.type.trim().length > 0 ? file.type : "application/octet-stream"
      },
      body: file
    });

    if (!response.ok) {
      const text = await response.text();
      throw new ApiError(response.status, response.statusText, text);
    }

    return (await response.json()) as GenAudioAssetRef;
  },
  getRuntimeConfig: () => request<RuntimeConfigResponse>("/runtime-config"),
  getAppState: () => request<AppStateResponse>("/app-state"),
  saveAppState: (state: PersistedAppState) =>
    request<void>("/app-state?return_state=false", {
      method: "PUT",
      body: JSON.stringify({ state })
    }, true),
  listPatches: () => request<PatchListItem[]>("/patches"),
  listProjectFolders: () => request<string[]>("/performances/folders"),
  createProjectFolder: (folder: string) => request<string[]>("/performances/folders", {
    method: "POST", body: JSON.stringify({ folder })
  }),
  listPerformances: () => request<PerformanceListItem[]>("/performances"),
  getPatch: (patchId: string) => request<Patch>(`/patches/${patchId}`),
  restoreInstruments: (id: string, updatedAt: string) =>
    request<Record<string, string>>(`/performances/${encodeURIComponent(id)}/restore-instruments?expected_updated_at=${encodeURIComponent(updatedAt)}`, { method: "POST" }),
  getPerformance: (performanceId: string) => request<Performance>(`/performances/${performanceId}`),
  listVersions: (id: string) => request<PerformanceVersion[]>(`/performances/${id}/versions`),
  deleteVersion: (projectId: string, versionId: string, mode: "reroot" | "subtree", descendants: string[]) =>
    request<{ removed: string[]; parent: string | null; previous_updated_at: string; updated_at: string }>(`/performances/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}?mode=${mode}`, {
      method: "DELETE", body: JSON.stringify(descendants)
    }),
  renameVersion: (projectId: string, versionId: string, label: string) =>
    request<PerformanceVersion>(`/performances/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`, {
      method: "PATCH", body: JSON.stringify({ label })
    }),
  saveVersion: (payload: { folder?: string; performance_id: string | null; parent_id: string | null; label: string;
    name: string; description: string; config: SequencerConfigSnapshot }) =>
    request<PerformanceVersion>("/performances/versions", { method: "POST", body: JSON.stringify(payload) }),
  versionClips: (projectId: string, versionId: string) =>
    request<Pick<SequencerConfigSnapshot, "version" | "sequencer">>(`/performances/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/clips`),
  loadVersion: (projectId: string, versionId: string, updatedAt: string) =>
    request<Performance>(`/performances/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/load?expected_updated_at=${encodeURIComponent(updatedAt)}`, { method: "POST" }),
  compileDraft: (patch: PatchWrite, engine_config: EngineConfig) =>
    request<CompileArtifact>("/patches/compile", { method: "POST", body: JSON.stringify({ patch, engine_config }) }),
  createPatch: (payload: PatchWrite) => request<Patch>("/patches", { method: "POST", body: JSON.stringify(payload) }),
  deletePatch: (patchId: string) => request<void>(`/patches/${patchId}`, { method: "DELETE" }),
  createPerformance: (payload: { folder?: string; name: string; description: string; config: SequencerConfigSnapshot }) =>
    request<Performance>("/performances", { method: "POST", body: JSON.stringify(payload) }),
  deletePerformance: (performanceId: string) => request<void>(`/performances/${performanceId}`, { method: "DELETE" }),
  updatePatch: (patchId: string, payload: PatchWrite & { expected_updated_at: string }) =>
    request<Patch>("/patches/" + encodeURIComponent(patchId), { method: "PUT", body: JSON.stringify(payload) }),
  updatePerformance: (
    performanceId: string,
    payload: { folder?: string; name?: string; description?: string; config?: SequencerConfigSnapshot; expected_updated_at: string }
  ) => request<Performance>(`/performances/${performanceId}`, { method: "PUT", body: JSON.stringify(payload) }),
  uploadSample: (file: File, signal: AbortSignal) => request<{asset_id: string; asset: SampleAsset}>("/assets/samples", {
    method: "POST", headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
    body: file, signal
  }),
  previewSample: (id: string, assignment: string, payload: {action: "start" | "stop"; gesture: string; note: number}) =>
    request<void>(`/sessions/${id}/instruments/${encodeURIComponent(assignment)}/sample-preview`, { method: "POST", body: JSON.stringify(payload) }),
  createSession: (setup: SessionSetup) =>
    request<SessionCreateResponse>("/sessions", { method: "POST", body: JSON.stringify(setup) }),
  createPreview: (payload: { isolated?: boolean; patches: Patch[]; session: SessionSetup }) => request<SessionCreateResponse>("/sessions/preview", { method: "POST", body: JSON.stringify(payload) }),
  updateFm6Preview: (sessionId: string, nodeId: string, values: Record<string, number>) =>
    request<void>(`/sessions/${encodeURIComponent(sessionId)}/instruments/preview/fm6-preview`,
      { method: "PATCH", body: JSON.stringify({ node_id: nodeId, values }) }),
  getPerformanceControllers: (id: string) => request<Record<string, import("../types").PerformanceControllerSnapshot>>(`/sessions/${id}/performance-controllers`),
  patchPerformanceControllers: (id: string, assignment: string, delta: import("../types").PerformanceControllerDelta) => request<import("../types").PerformanceControllerSnapshot>(`/sessions/${id}/instruments/${encodeURIComponent(assignment)}/performance-controllers`, { method: "PATCH", body: JSON.stringify(delta) }),
  updatePerformanceControllers: (id: string, assignmentId: string, values: Record<string, number>) =>
    request<{ values: Record<string, number> }>(`/sessions/${encodeURIComponent(id)}/instruments/${encodeURIComponent(assignmentId)}/performance-controllers`, { method: "PUT", body: JSON.stringify({ values }) }),
  getMixer: (id: string) => request<MixerResponse>(`/sessions/${id}/mixer`),
  updateMixer: (id: string, mixer: MixerState, revision?: number) => request<MixerResponse>(`/sessions/${id}/mixer`, { method: "PUT", body: JSON.stringify({ ...mixer, revision }) }),
  validateAudio: (instruments: SessionInstrumentAssignment[], audio_graph: AudioGraph, mixer: MixerState, sample_assets?: SampleAssets) => request<{ diagnostics: import("../types").AudioDiagnostic[] }>("/sessions/validate-instruments", { method: "POST", body: JSON.stringify({ instruments, audio_graph, mixer, sample_assets }) }),
  getSession: (sessionId: string) => request<SessionInfo>(`/sessions/${sessionId}`),
  getEngineStats: (sessionId: string, signal?: AbortSignal) =>
    request<import("../types").EngineStats>(`/sessions/${sessionId}/engine-stats`, { signal }),
  compileSession: (sessionId: string) =>
    request<CompileResponse>(`/sessions/${sessionId}/compile`, { method: "POST" }),
  startSession: (sessionId: string) =>
    request<SessionActionResponse>(`/sessions/${sessionId}/start`, { method: "POST" }),
  stopSession: (sessionId: string) =>
    request<SessionActionResponse>(`/sessions/${sessionId}/stop`, { method: "POST" }),
  panicSession: (sessionId: string) =>
    request<SessionActionResponse>(`/sessions/${sessionId}/panic`, { method: "POST" }),
  sendSessionMidiEvent: (sessionId: string, payload: SessionMidiEventRequest) =>
    request<SessionActionResponse>(`/sessions/${sessionId}/midi-event`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  configureSessionSequencer: (sessionId: string, payload: SessionSequencerConfigRequest) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/config`, {
      method: "PUT",
      body: JSON.stringify(withLaneOutput(payload))
    }),
  commandArpeggiator: (sessionId: string, arpeggiatorId: string, payload: import("../types").ArpeggiatorCommand) =>
    request<SessionArpeggiatorStatus[]>(`/sessions/${sessionId}/arpeggiators/${arpeggiatorId}/command`, {
      method: "POST", body: JSON.stringify(payload)
    }),
  deviceTransport: (sessionId: string, payload: import("../types").SessionDeviceTransportRequest) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/device-transport`, {
      method: "POST", body: JSON.stringify({ ...payload, config: payload.config ? withLaneOutput(payload.config) : undefined })
    }),

  setArrangerActive: (sessionId: string, active: boolean) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/arranger`, {
      method: "PUT", body: JSON.stringify({ active })
    }),
  configureSessionArpeggiators: (sessionId: string, payload: SessionArpeggiatorConfigRequest) =>
    request<{ configuration_generation: number; arpeggiators: SessionArpeggiatorStatus[] }>(`/sessions/${sessionId}/arpeggiators/config?include_generation=true`, {
      method: "PUT",
      body: JSON.stringify(payload)
    }),
  startSessionSequencer: (sessionId: string, payload: SessionSequencerStartRequest) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/start`, {
      method: "POST",
      body: JSON.stringify({ ...payload, config: payload.config ? withLaneOutput(payload.config) : payload.config })
    }),
  stopSessionSequencer: (sessionId: string) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/stop`, { method: "POST" }),
  getSessionSequencerStatus: (sessionId: string) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/status`),
  seekSessionSequencer: (sessionId: string, payload: SessionSequencerSeekRequest) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/seek`, {
      method: "POST",
      body: JSON.stringify({ ...payload, config: payload.config ? withLaneOutput(payload.config) : payload.config })
    }),
  rewindSessionSequencerCycle: (sessionId: string) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/rewind`, { method: "POST" }),
  forwardSessionSequencerCycle: (sessionId: string) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/forward`, { method: "POST" }),
  setLaneOutput: (sessionId: string, payload: import("../types").SessionLaneOutputRequest) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/lane-output`, { method: "PUT", body: JSON.stringify(payload) }),
  auditionSequence: (sessionId: string, payload: SessionAuditionRequest) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/audition`, { method: "POST", body: JSON.stringify(payload) }),
  queueSessionSequencerPad: (sessionId: string, trackId: string, payload: SessionSequencerQueuePadRequest) =>
    request<SessionSequencerStatus>(`/sessions/${sessionId}/sequencer/tracks/${trackId}/queue-pad`, {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  bindMidiInput: (sessionId: string, midiInput: string) =>
    request<SessionInfo>(`/sessions/${sessionId}/midi-input`, {
      method: "PUT",
      body: JSON.stringify({ midi_input: midiInput })
    }),
  deleteSession: (sessionId: string) => request<void>(`/sessions/${sessionId}`, { method: "DELETE" }),
  listMidiInputs: () => request<MidiInputRef[]>("/midi/inputs")
};

export function wsBaseUrl(): string {
  const fromEnv = import.meta.env.VITE_WS_BASE as string | undefined;
  if (fromEnv && fromEnv.length > 0) {
    return fromEnv;
  }

  if (typeof window !== "undefined") {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}`;
  }

  return "ws://localhost:8000";
}

// Serialize once. Edits made during preparation cannot change the download.
async function exportCsd(payload: Record<string, unknown>, signal?: AbortSignal) {
  const path = "/bundles/export/performance-csd";
  const init = { method: "POST", body: JSON.stringify(payload) };
  try {
    return await requestBlob(path, { ...init, signal });
  } catch (error) {
    if (!isApiError(error) || error.status !== 409) throw error;
  }
  signal?.throwIfAborted();
  const owner = {
    "X-Render-Client": Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")
  };
  const job = await request<{ id: string; token: string }>(path + "/prepare", { ...init, headers: owner });
  const url = "/render-jobs/" + job.id;
  const headers = { ...owner, "X-Render-Job": job.id, "X-Render-Token": job.token };
  try {
    for (;;) {
      signal?.throwIfAborted();
      const state = await request<{ status: string; error?: string }>(url, { headers, signal, cache: "no-store" });
      if (state.status === "completed") return await requestBlob(path, { ...init, headers, signal });
      if (["failed", "cancelled"].includes(state.status)) throw new Error(state.error ?? state.status);
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  } catch (error) {
    await request(url, { method: "DELETE", headers }).catch(() => undefined);
    throw error;
  }
}
