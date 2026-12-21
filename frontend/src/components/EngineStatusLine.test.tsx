// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { useAppStore } from "../store/useAppStore";
import type { EngineStats } from "../types";
import { cpuLoadColor, EngineStatusLine } from "./EngineStatusLine";

const observation: EngineStats = { session_id: "one", state: "running", available: true, scope: "renderer_cpus",
  cpus: [{ cpu: 0, percent: 60 }, { cpu: 1, percent: 45 }, { cpu: 3, percent: 90 }],
  process_percent: null, sample_seconds: 1,
  renderer: { requested: "auto", selected: "parallel", worker_count: 3, qualified: true, failed: false,
    committed_sample: 32, published_sample: 32, fallback_reason: null } };

beforeEach(() => {
  vi.useFakeTimers();
  useAppStore.setState(useAppStore.getInitialState(), true);
  Object.defineProperty(document, "hidden", { configurable: true, value: false });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllTimers(); vi.useRealTimers(); });

it("shows only the used CPU IDs, colors the numbers and keeps mode changes stopped-only", async () => {
  vi.spyOn(api, "getEngineStats").mockResolvedValue(observation);
  useAppStore.setState({ activeSessionId: "one", activeSessionState: "running" });
  render(<EngineStatusLine />);
  await act(async () => {});
  expect(screen.getByText("60%").className).toContain("text-orange-400");
  expect(screen.getByText("45%").className).toContain("text-emerald-400");
  expect(screen.getByText("90%").className).toContain("text-red-400");
  expect(screen.getByText("cpu3:")).toBeTruthy();
  expect(screen.queryByText("cpu2:")).toBeNull();
  expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByLabelText("Engine stats").className).toContain("fixed");
});

it("covers the previously unspecified range without a color gap", () => {
  for (const value of [0, 50]) expect(cpuLoadColor(value)).toBe("text-emerald-400");
  for (const value of [50.1, 59, 60, 85]) expect(cpuLoadColor(value)).toBe("text-orange-400");
  for (const value of [85.1, 100]) expect(cpuLoadColor(value)).toBe("text-red-400");
  expect(cpuLoadColor(null)).toBe("text-slate-400");
});

it("defaults to parallel playback and allows a stopped-session opt-out and does not start or change audio", () => {
  const start = vi.spyOn(api, "startSession");
  render(<EngineStatusLine />);
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByRole("checkbox"));
  expect(useAppStore.getState().parallelPlaybackEnabled).toBe(false);
  expect(start).not.toHaveBeenCalled();
  expect(useAppStore.getState().activeSessionId).toBeNull();
});

it("suspends polling while hidden and cancels observation when unmounted", async () => {
  const get = vi.spyOn(api, "getEngineStats").mockResolvedValue(observation);
  useAppStore.setState({ activeSessionId: "one", activeSessionState: "running" });
  const view = render(<EngineStatusLine />);
  await act(async () => {});
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(get).toHaveBeenCalledTimes(2);
  Object.defineProperty(document, "hidden", { configurable: true, value: true });
  fireEvent(document, new Event("visibilitychange"));
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(get).toHaveBeenCalledTimes(2);
  Object.defineProperty(document, "hidden", { configurable: true, value: false });
  fireEvent(document, new Event("visibilitychange"));
  await act(async () => {});
  expect(get).toHaveBeenCalledTimes(3);
  view.unmount();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(get).toHaveBeenCalledTimes(3);
});

it("ignores a late response from another session and labels single-process usage honestly", async () => {
  let finish!: (value: EngineStats) => void;
  vi.spyOn(api, "getEngineStats").mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ ...observation, session_id: "two", renderer: null, scope: "server_process", cpus: [], process_percent: 21 });
  useAppStore.setState({ activeSessionId: "one", activeSessionState: "running" });
  render(<EngineStatusLine />);
  await act(async () => { useAppStore.setState({ activeSessionId: "two" }); });
  await act(async () => { finish(observation); });
  expect(screen.queryByText("cpu0:")).toBeNull();
  expect(screen.getByText("Server process:")).toBeTruthy();
  expect(screen.getByText("21%")).toBeTruthy();
});

it("does not turn unavailable readings into zero load", async () => {
  vi.spyOn(api, "getEngineStats").mockRejectedValue(new Error("offline"));
  useAppStore.setState({ activeSessionId: "one", activeSessionState: "running", guiLanguage: "german" });
  render(<EngineStatusLine />);
  await act(async () => {});
  expect(screen.getByText("CPU-Auslastung nicht verfügbar")).toBeTruthy();
  expect(screen.queryByText("0%")).toBeNull();
});

it("meters queued PCM against the current refill target and clears stale readings on stop", async () => {
  vi.spyOn(api, "getEngineStats").mockResolvedValue(observation);
  useAppStore.setState({ activeSessionId: "one", activeSessionState: "running" });
  const diagnostics = { sampleRate: 48000, highWaterFrames: 4800, lowWaterFrames: 1200, queuedFrames: 240,
    pendingRenderFrames: 9600, underrunCount: 2, overrunCount: 0, renderTimeRatio: null,
    playbackMode: "live" as const, playbackState: "live" as const };
  const view = render(<EngineStatusLine embedded diagnostics={diagnostics} />);
  await act(async () => {});
  const meter = screen.getByRole("meter", { name: "Playback buffer" });
  expect(meter.getAttribute("aria-valuenow")).toBe("5");
  expect(meter.getAttribute("data-level")).toBe("low");
  expect(screen.getByText("5 / 100 ms")).toBeTruthy();
  expect(screen.getByText("Underruns 2")).toBeTruthy();
  view.rerender(<EngineStatusLine embedded diagnostics={{ ...diagnostics, queuedFrames: 6000 }} />);
  expect(meter.getAttribute("aria-valuenow")).toBe("100");
  expect(meter.getAttribute("data-level")).toBe("high");
  await act(async () => { useAppStore.setState({ activeSessionState: "compiled" }); });
  expect(screen.queryByRole("meter")).toBeNull();
});

function singleStats(fallback_reason: string | null): EngineStats {
  return { ...observation, renderer: { ...observation.renderer!, selected: "single", worker_count: 1, fallback_reason } };
}

it("explains fallback on hover and focus and updates with the next observation", async () => {
  const reason = "parallel_start_failed: Worker 2, CPU assignment failed";
  vi.spyOn(api, "getEngineStats").mockResolvedValueOnce(singleStats("capacity_unknown"))
    .mockResolvedValueOnce(singleStats(reason)).mockResolvedValue(observation);
  useAppStore.setState({ activeSessionId: "one", activeSessionState: "running" });
  render(<EngineStatusLine embedded />);
  await act(async () => {});
  const label = screen.getByText("Single fallback");
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.mouseEnter(label);
  expect(screen.getByRole("tooltip").textContent).toContain("could not determine");
  expect(screen.getByText("capacity_unknown")).toBeTruthy();
  fireEvent.mouseLeave(label);
  expect(screen.queryByRole("tooltip")).toBeNull();
  act(() => label.focus());
  expect(label.getAttribute("aria-describedby")).toBe(screen.getByRole("tooltip").id);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.getByRole("tooltip").textContent).toContain("could not start");
  expect(screen.getByText(reason)).toBeTruthy();
  expect(screen.queryByText("capacity_unknown")).toBeNull();
  fireEvent.keyDown(label, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.mouseEnter(label);
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(screen.getByText("Parallel (3)")).toBeTruthy();
});

it("shows the exact detection error only while capacity is unknown", async () => {
  const capacity_error = "FileNotFoundError: [Errno 2] No such file or directory: '/sys/fs/cgroup/session/cpu.max'";
  const stats = singleStats("capacity_unknown");
  stats.renderer!.capacity_error = capacity_error;
  vi.spyOn(api, "getEngineStats").mockResolvedValueOnce(stats).mockResolvedValue({
    ...stats, renderer: { ...stats.renderer!, fallback_reason: "insufficient_cpu_capacity" }
  });
  useAppStore.setState({ activeSessionId: "one", activeSessionState: "running" });
  render(<EngineStatusLine embedded />);
  await act(async () => {});
  fireEvent.mouseEnter(screen.getByText("Single fallback"));
  expect(screen.getByRole("tooltip").textContent).toContain(capacity_error);
  expect(screen.getByText("capacity_unknown")).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(screen.getByRole("tooltip").textContent).not.toContain(capacity_error);
});

it("localizes multiple planner reasons and preserves unfamiliar codes", async () => {
  const reason = "soundfont_handle_unknown,insufficient_concurrency,new_code";
  vi.spyOn(api, "getEngineStats").mockResolvedValue(singleStats(reason));
  useAppStore.setState({ activeSessionId: "one", activeSessionState: "running", guiLanguage: "german" });
  render(<EngineStatusLine />);
  await act(async () => {});
  fireEvent.mouseEnter(screen.getByText("Einzel-Rendering als Rückfall"));
  expect(screen.getByRole("tooltip").textContent).toContain("Verbinde sfload");
  expect(screen.getByRole("tooltip").textContent).toContain("unabhängige Gruppen");
  expect(screen.getByText(reason)).toBeTruthy();
});

it.each([{ reason: null, label: "Single" }, { reason: "parallel_disabled", label: "Parallel playback disabled on server" }])(
  "keeps $label separate from fallback", async ({ reason, label }) => {
    vi.spyOn(api, "getEngineStats").mockResolvedValue(singleStats(reason));
    useAppStore.setState({ activeSessionId: "one", activeSessionState: "running" });
    render(<EngineStatusLine />);
    await act(async () => {});
    fireEvent.mouseEnter(screen.getByText(label));
    expect(screen.queryByRole("tooltip")).toBeNull();
  }
);
