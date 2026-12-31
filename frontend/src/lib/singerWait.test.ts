// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import type { SessionSequencerConfigRequest, SessionSequencerStatus } from "../types";
import { useSingerWait, withSingerProgress } from "./singerWait";

const vocals = { score_tracks: [{ pads: [{ vocals: {} }] }] } as SessionSequencerConfigRequest;
const preparing = {
  singer_playback: { state: "preparing", member_completed: 4, member_total: 16, completed: 1, total: 4 },
} as SessionSequencerStatus;
const ready = { singer_playback: { state: "ready" } } as SessionSequencerStatus;

function pending() {
  let resolve!: (status: SessionSequencerStatus) => void;
  const response = new Promise<SessionSequencerStatus>((finish) => { resolve = finish; });
  return { response, resolve };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  useSingerWait.setState({ current: undefined });
});

it("reports member progress promptly and renews Play only while preparation is confirmed", async () => {
  const status = vi.spyOn(api, "getSessionSequencerStatus").mockResolvedValue(preparing);
  const renew = vi.fn();
  const play = pending();
  const result = withSingerProgress("test", vocals, play.response, () => true, renew);
  await vi.advanceTimersByTimeAsync(500);
  expect(renew).toHaveBeenCalledOnce();
  expect(useSingerWait.getState().current).toMatchObject({ session: "test", done: 4, total: 16 });
  status.mockRejectedValueOnce(new Error("offline"));
  await vi.advanceTimersByTimeAsync(500);
  expect(renew).toHaveBeenCalledOnce();
  status.mockResolvedValue(ready);
  await vi.advanceTimersByTimeAsync(500);
  expect(renew).toHaveBeenCalledOnce();
  expect(useSingerWait.getState().current).toBeUndefined();
  play.resolve(ready);
  expect(await result).toBe(ready);
  expect(vi.getTimerCount()).toBe(0);
});

it("skips non-vocal requests and never flashes for a cache hit", async () => {
  const status = vi.spyOn(api, "getSessionSequencerStatus");
  const play = pending();
  expect(withSingerProgress("test", { ...vocals, score_tracks: [] }, play.response, () => true)).toBe(play.response);
  await withSingerProgress("test", vocals, Promise.resolve(ready), () => true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(status).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("clears failed auditions and ignores a late status response after cancellation", async () => {
  const late = pending();
  const status = vi.spyOn(api, "getSessionSequencerStatus").mockResolvedValueOnce(preparing).mockReturnValue(late.response);
  let reject!: (reason: Error) => void;
  const response = new Promise<SessionSequencerStatus>((_, fail) => { reject = fail; });
  const result = withSingerProgress("test", vocals, response, () => true);
  await vi.advanceTimersByTimeAsync(2000);
  expect(status).toHaveBeenCalledTimes(2);
  expect(useSingerWait.getState().current).toBeDefined();
  reject(new Error("superseded"));
  await expect(result).rejects.toThrow("superseded");
  late.resolve(preparing);
  await vi.advanceTimersByTimeAsync(500);
  expect(useSingerWait.getState().current).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

it("hides a stopped Play even if the engine is still preparing the old request", async () => {
  const status = vi.spyOn(api, "getSessionSequencerStatus").mockResolvedValue(preparing);
  const play = pending();
  let current = true;
  const result = withSingerProgress("test", vocals, play.response, () => current);
  await vi.advanceTimersByTimeAsync(500);
  expect(useSingerWait.getState().current).toBeDefined();
  current = false;
  await vi.advanceTimersByTimeAsync(1000);
  expect(useSingerWait.getState().current).toBeUndefined();
  expect(status).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  play.resolve(ready);
  await result;
});
