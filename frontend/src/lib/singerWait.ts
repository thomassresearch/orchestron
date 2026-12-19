import { create } from "zustand";
import { api } from "../api/client";
import type { SessionSequencerConfigRequest, SessionSequencerStatus } from "../types";

type SingerWait = { session: string; request: symbol; done: number; total: number };
export const useSingerWait = create<{ current?: SingerWait }>(() => ({}));

// Both browser-clock Play and HTTP auditions can wait on the same server-side preparation.
// Don't flash a progress panel for fast cache hits or renew a command on a failed status read.
export function withSingerProgress(
  session: string,
  config: SessionSequencerConfigRequest | null | undefined,
  response: Promise<SessionSequencerStatus>,
  current: () => boolean,
  renew?: () => void,
) {
  if (!config?.score_tracks?.some((track) => track.pads.some((pad) => pad.vocals))) return response;

  const request = Symbol();
  const clear = () => {
    if (useSingerWait.getState().current?.request === request) useSingerWait.setState({ current: undefined });
  };
  let disposed = false;
  let polling = false;
  const interval = window.setInterval(async () => {
    // Stop can leave the engine running while the server finishes a superseded render.
    if (!current()) {
      clear();
      window.clearInterval(interval);
      return;
    }
    if (polling) return;
    polling = true;
    try {
      const { singer_playback: job } = await api.getSessionSequencerStatus(session);
      if (disposed) return;
      if (!current() || job?.state !== "preparing") {
        clear();
        return;
      }
      useSingerWait.setState({
        current: {
          session,
          request,
          done: job.member_completed ?? job.completed,
          total: job.member_total ?? job.total,
        },
      });
      renew?.();
    } catch {
      // The original Play request owns errors and cancellation.
    } finally {
      polling = false;
    }
  }, 500);
  return response.finally(() => {
    disposed = true;
    window.clearInterval(interval);
    clear();
  });
}
