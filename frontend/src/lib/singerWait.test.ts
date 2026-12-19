// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { SessionSequencerStatus } from "../types";
import { useSingerWait, watchSinger } from "./singerWait";

it("renews a pending vocal Play command only while the server confirms preparation", async () => {
  vi.useFakeTimers();
  const status = vi.spyOn(api, "getSessionSequencerStatus");
  const renew = vi.fn();
  const stop = watchSinger("test", "r", renew);
  try {
    status.mockResolvedValue({
      singer_playback: { state: "preparing", member_completed: 4, member_total: 16 },
    } as SessionSequencerStatus);
    await vi.advanceTimersByTimeAsync(6000);
    expect(renew).toHaveBeenCalledTimes(3);
    expect(useSingerWait.getState().current).toMatchObject({ done: 4, total: 16 });
    status.mockResolvedValue({ singer_playback: { state: "ready" } } as SessionSequencerStatus);
    await vi.advanceTimersByTimeAsync(2000);
    expect(renew).toHaveBeenCalledTimes(3);
    stop();
    expect(useSingerWait.getState().current).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    stop();
    status.mockRestore();
    vi.useRealTimers();
  }
});
