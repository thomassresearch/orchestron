// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useMaterialAudition } from "./useMaterialAudition";
import type { Summary } from "../lib/songMaterials/material";
const stub = vi.hoisted(() => ({
  createPreview: vi.fn(),
  startSession: vi.fn(),
  deleteSession: vi.fn(),
  disconnect: vi.fn(),
  setVolume: vi.fn(),
  startSequencer: vi.fn(),
  setup: vi.fn(() => ({ payload: {}, config: {} })),
}));
vi.mock("../api/client", () => ({ api: stub, request: async () => ({ revision: 1, length: 100 }) }));
vi.mock("../store/useAppStore", () => ({
  useAppStore: { getState: () => ({ sequencer: { timing: { tempoBPM: 88 } } }) },
}));
vi.mock("../lib/songMaterials/audition", () => ({ auditionSetup: stub.setup }));
vi.mock("../lib/browserClockAudio", () => ({
  BrowserClockAudioClient: class {
    prime = vi.fn();
    connect = vi.fn();
    disconnect = stub.disconnect;
    setVolume = stub.setVolume;
    startSequencer = stub.startSequencer;
    getPlaybackTransportSubunit = () => 50;
  },
}));
const card = { id: "a", bpm: 125, revision: 1 } as Summary;
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});
it("cancels an in-flight create and releases the late session before switching", async () => {
  vi.useFakeTimers();
  let finish!: (value: { session_id: string }) => void;
  stub.createPreview
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ session_id: "next" });
  const { result, unmount } = renderHook(() => useMaterialAudition(true, "failure"));
  await act(async () => result.current.play(card));
  expect(stub.createPreview).toHaveBeenCalledTimes(1);
  await act(async () => result.current.play({ ...card, id: "b" }, true, true));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(40);
  });
  expect(stub.createPreview).toHaveBeenCalledTimes(1);
  await act(async () => finish({ session_id: "old" }));
  expect(stub.deleteSession).toHaveBeenCalledWith("old");
  expect(stub.startSession.mock.calls).toEqual([["next"]]);
  expect(stub.setup).toHaveBeenLastCalledWith(expect.anything(), 88, true);
  expect(result.current.active).toMatchObject({ id: "b", position: 0.5 });
  act(() => result.current.changeVolume(0.25));
  expect(stub.setVolume).toHaveBeenLastCalledWith(0.25);
  unmount();
  await vi.advanceTimersByTimeAsync(50);
  expect(stub.deleteSession.mock.calls).toEqual([["old"], ["next"]]);
  expect(stub.disconnect).toHaveBeenCalledTimes(2);
});
it("releases a failed session without starting the sequencer", async () => {
  vi.useFakeTimers();
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  stub.createPreview.mockResolvedValueOnce({ session_id: "bad" });
  stub.startSession.mockRejectedValueOnce(Error("compile failed"));
  const { result } = renderHook(() => useMaterialAudition(true, "failure"));
  await act(async () => result.current.play(card));
  expect(result.current.error).toBe("failure");
  expect(result.current.active).toBeUndefined();
  await vi.advanceTimersByTimeAsync(50);
  expect(stub.deleteSession).toHaveBeenCalledWith("bad");
  expect(stub.startSequencer).not.toHaveBeenCalled();
  warning.mockRestore();
});
