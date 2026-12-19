// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Profile } from "../../api/singer";
import { useLyricTranscription } from "./useLyricTranscription";

const voice: Profile = {
  bankId: "test",
  digest: "voice",
  version: "1",
  adapterRevision: "1",
  credit: "test",
  languages: { en: "arpabet-1" },
  controls: [],
  lexicon: "lexicon",
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("predicts repeated words once and ignores stale lookup results and manually marked syllables", async () => {
  vi.useFakeTimers();
  let resolveFirst!: (r: Response) => void;
  const response = (count: number) =>
    Response.json({ syllables: Array.from({ length: count }, () => ({ word: 0 })) });
  const fetch = vi
    .fn()
    .mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFirst = resolve;
      }),
    )
    .mockResolvedValueOnce(response(2));
  vi.stubGlobal("fetch", fetch);
  const view = renderHook((line: string) => useLyricTranscription(line, "en", voice), { initialProps: "day" });
  await act(() => vi.advanceTimersByTimeAsync(300));
  view.rerender("hello hello, a-cross /d aw n/ +");
  expect(view.result.current.pending).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(300));
  expect(JSON.parse(fetch.mock.calls[1][1].body).words).toEqual(["hello"]);
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => resolveFirst(response(1)));
  expect(view.result.current.counts).toEqual(new Map([["hello", 2]]));
  view.rerender("/s k ay/ +");
  expect(view.result.current.pending).toBe(false);
  expect(view.result.current.counts).toBeUndefined();
});
