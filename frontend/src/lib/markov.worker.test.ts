import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

it("delivers generated events and infeasible phrases in distinct messages", async () => {
  const scope = { postMessage: vi.fn(), onmessage: (_message: unknown) => {} };
  vi.stubGlobal("self", scope);
  await import("./markov.worker");
  const recipe = { seed: 93, pitchLength: 4, rhythmLength: 4, restState: -1, pitch: [[100], [100]], rhythm: [[100], [100]] };
  scope.onmessage({ data: [4, [3], recipe] });
  scope.onmessage({ data: [4, [2], recipe] });
  expect(scope.postMessage.mock.calls).toEqual([
    [{ error: "rhythmPath" }],
    [{ events: [{ start: 0, length: 2, state: 0, durationState: 0 }, { start: 2, length: 2, state: 0, durationState: 0 }] }],
  ]);
});
