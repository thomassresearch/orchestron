import { create } from "zustand";
import { api } from "../api/client";

// The audio worker keeps refilling while the server owns preparation. Renew only the
// outstanding control request and only on positive evidence of a running preparation.
export const useSingerWait = create<{ current?: { session: string; request: string; done: number; total: number } }>(
  () => ({}),
);

export function watchSinger(session: string, request: string, renew: () => void) {
  let disposed = false,
    polling = false;
  const interval = window.setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      const { singer_playback: job } = await api.getSessionSequencerStatus(session);
      if (!disposed && job?.state === "preparing") {
        useSingerWait.setState({
          current: {
            session,
            request,
            done: job.member_completed ?? job.completed,
            total: job.member_total ?? job.total,
          },
        });
        renew();
      }
    } catch {
      // A failed status read cannot keep a hung command alive.
    } finally {
      polling = false;
    }
  }, 1800);
  return () => {
    disposed = true;
    window.clearInterval(interval);
    if (useSingerWait.getState().current?.request === request) useSingerWait.setState({ current: undefined });
  };
}
