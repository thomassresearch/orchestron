import { ApiError } from "./client";
import { downloadAudio, jobRequest, type RenderJob, type RenderState } from "./renderJobs";
import { exportCopy } from "../components/exportCopy";
import { registerTask, selectTask, type TaskSnapshot } from "../store/backgroundTasks";

const key = "orchestron.audio.jobs";
const legacy = "orchestron.audio.job";
function saved(): RenderJob[] {
  try {
    const jobs = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(jobs) ? jobs.filter((job) => job?.id && job.token && job.options?.format) : [];
  } catch {
    return [];
  }
}
function persist(jobs: RenderJob[]) {
  // A full storage quota must never interrupt tracking of a submitted job.
  try {
    sessionStorage.setItem(key, JSON.stringify(jobs));
  } catch {
    /* In-memory tracking remains available. */
  }
}
function snapshot(job: RenderJob, state: RenderState): TaskSnapshot {
  const duration = state.durationSeconds;
  const position = state.encodedSeconds ?? state.renderedSeconds;
  const speed = state.speed;
  const phase = state.status;
  return {
    status:
      phase === "awaiting_confirmation"
        ? "attention"
        : phase === "queued" ||
            phase === "cancelling" ||
            phase === "cancelled" ||
            phase === "completed" ||
            phase === "failed"
          ? phase
          : "running",
    phase: (language) => exportCopy(language)[phase] + (state.position ? " #" + state.position : ""),
    position,
    duration,
    speed,
    elapsed: state.elapsedSeconds,
    progress: duration && position != null ? Math.min(100, (100 * position) / duration) : undefined,
    remaining: duration && speed && position != null ? Math.max(0, duration - position) / speed : undefined,
    error: state.error,
    warnings: state.warnings,
    expiresIn: state.expiresIn,
    actions:
      phase === "awaiting_confirmation"
        ? [true, false].map((value) => ({
            label: (language) => (value ? exportCopy(language).normalize : exportCopy(language).proceed),
            run: () => jobRequest(job, "/continue?normalize=" + value, "POST")
          }))
        : undefined
  };
}
export function trackAudio(job: RenderJob, fresh = true) {
  const { id, options } = job;
  const title = options.format.toUpperCase();
  if (fresh) persist([...saved().filter((j) => j.id !== id), job]);
  registerTask(
    {
      id,
      type: "audio",
      title,
      subject: job.name,
      description:
        title +
        " · " +
        Number(options.sampleRate) / 1000 +
        " kHz · Stereo · " +
        (options.format === "mp3" ? options.bitrate + " kbps" : options.bits + "-bit"),
      read: async () => {
        try {
          return snapshot(job, await (await jobRequest(job)).json());
        } catch (e) {
          if (e instanceof ApiError && e.status === 404) return null;
          throw e;
        }
      },
      cancel: () => jobRequest(job, "", "DELETE"),
      download: () => downloadAudio(job),
      forget: () => persist(saved().filter((j) => j.id !== id))
    },
    snapshot(job, { status: "queued" }),
    fresh
  );
  if (fresh) selectTask(id);
}
export function restoreAudio() {
  const jobs = saved();
  const old = sessionStorage.getItem(legacy);
  if (old) {
    try {
      const job = JSON.parse(old);
      if (job?.id && job.token && job.options?.format && !jobs.some((j) => j.id === job.id)) jobs.push(job);
      sessionStorage.setItem(key, JSON.stringify(jobs));
    } catch {
      /* Ignore damaged legacy state. */
    }
    sessionStorage.removeItem(legacy);
  }
  for (const job of jobs) trackAudio(job, false);
}
