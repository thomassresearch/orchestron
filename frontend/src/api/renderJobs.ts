import { ApiError } from "./client";
import type { PerformanceCsdExportRequestPayload } from "../lib/bundleImportExport";

const base = (import.meta.env.VITE_API_BASE ?? "/api") + "/render-jobs";
export type AudioOptions = {
  format: string;
  bits: string;
  bitrate: string;
  sampleRate: string;
  normalize: boolean;
};
export type RenderJob = { id: string; token: string; name: string; options: AudioOptions };
export type RenderState = {
  status:
    | "queued"
    | "preparing"
    | "compiling"
    | "rendering"
    | "analyzing"
    | "encoding"
    | "finalizing"
    | "cancelling"
    | "cancelled"
    | "completed"
    | "failed"
    | "awaiting_confirmation";
  durationSeconds?: number;
  elapsedSeconds?: number;
  renderedSeconds?: number;
  encodedSeconds?: number;
  expiresIn?: number;
  speed?: number;
  error?: string;
  warnings?: string[];
  position?: number;
};

async function checked(path: string, init: RequestInit) {
  const response = await fetch(base + path, { cache: "no-store", ...init });
  if (!response.ok) throw new ApiError(response.status, response.statusText, await response.text());
  return response;
}
export async function startRender(
  payload: PerformanceCsdExportRequestPayload,
  options: AudioOptions,
  name: string
): Promise<RenderJob> {
  const client =
    sessionStorage.getItem("render-client") ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  sessionStorage.setItem("render-client", client);
  const query = new URLSearchParams({ ...options, normalize: String(options.normalize) });
  const response = await checked("?" + query, {
    method: "POST",
    body: JSON.stringify(payload),
    headers: { "Content-Type": "application/json", "X-Render-Client": client }
  });
  return { ...(await response.json()), options, name };
}
export async function renderCapabilities(): Promise<{ formats: string[]; clientLimit: number }> {
  return (await checked("/capabilities", {})).json();
}
export function jobRequest(job: RenderJob, path = "", method = "GET") {
  return checked("/" + job.id + path, {
    method,
    headers: { "X-Render-Token": job.token },
    signal: AbortSignal.timeout(15000)
  });
}
export async function downloadAudio(job: RenderJob) {
  const response = await checked("/" + job.id + "/download", { headers: { "X-Render-Token": job.token } });
  const url = URL.createObjectURL(await response.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = job.name + "." + job.options.format;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
