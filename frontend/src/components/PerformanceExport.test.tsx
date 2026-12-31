// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PerformanceExport } from "./PerformanceExport";
import { TaskDetails, TaskIndicator } from "./BackgroundTasks";
import { dismissTask, useTasks } from "../store/backgroundTasks";
import { restoreAudio, trackAudio } from "../api/audioTasks";
import { ApiError } from "../api/client";
import * as jobs from "../api/renderJobs";

afterEach(() => {
  cleanup();
  useTasks.setState((s) => ({ tasks: s.tasks.map((task) => ({ ...task, status: "cancelled" })), limit: 5 }));
  useTasks.getState().tasks.forEach((task) => dismissTask(task.provider.id));
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});
function setup(controllers = true) {
  const props = {
    open: true,
    setOpen: vi.fn(),
    language: "english" as const,
    name: "Dawn",
    native: vi.fn(),
    csd: vi.fn(),
    prepare: vi.fn(),
    duration: () => 125,
    controllers
  };
  vi.spyOn(jobs, "renderCapabilities").mockResolvedValue({
    formats: ["wav", "aiff", "flac", "mp3"],
    clientLimit: 5
  });
  const view = render(
    <>
      <PerformanceExport {...props} />
      <TaskDetails language="english" />
    </>
  );
  return { ...props, view };
}
it("cancels and reopens the embedded CSD options without submitting an export", async () => {
  const { view, ...props } = setup();
  fireEvent.click(screen.getByText("Csound"));
  expect(document.activeElement).toBe(screen.getByRole("slider"));
  fireEvent.change(screen.getByRole("slider"), { target: { value: "8" } });
  fireEvent.click(screen.getByLabelText(/Place companion files/));
  fireEvent.click(screen.getByLabelText("Remove unused instrument branches"));
  fireEvent.click(screen.getByText("Cancel"));
  expect(props.setOpen).toHaveBeenCalledWith(false);
  view.rerender(<PerformanceExport {...props} open={false} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<PerformanceExport {...props} />);
  expect(screen.getByLabelText<HTMLInputElement>(/Place companion files/).checked).toBe(true);
  expect(screen.getByLabelText<HTMLInputElement>("Remove unused instrument branches").checked).toBe(false);
  expect(screen.getByRole<HTMLInputElement>("slider").value).toBe("1");
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(props.setOpen).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(props.csd).not.toHaveBeenCalled();
  expect(props.prepare).not.toHaveBeenCalled();
});

it("keeps the native action and both CSD modes in one dialog", async () => {
  const props = setup();
  fireEvent.click(screen.getByText("Csound"));
  const source = screen.getByLabelText<HTMLSelectElement>("Event source");
  expect(Array.from(source.options, option => option.text)).toEqual(["SCORE (.csd)", "MIDI (.mid)"]);
  expect(source.value).toBe("score");
  expect(screen.queryByLabelText("Singer audio format")).toBeNull();
  fireEvent.change(screen.getByRole("slider"), { target: { value: "4" } });
  fireEvent.click(screen.getByText("Export CSD"));
  await waitFor(() =>
    expect(props.csd).toHaveBeenCalledWith("score", { controllerCurveTolerance: 4, samplesInSubfolder: true })
  );
});
it("can remove unused instrument branches without controller tracks", async () => {
  const props = setup(false);
  fireEvent.click(screen.getByText("Csound"));
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.click(screen.getByLabelText("Remove unused instrument branches"));
  fireEvent.click(screen.getByText("Export CSD"));
  await waitFor(() => expect(props.csd).toHaveBeenCalledWith("score", {
    samplesInSubfolder: true, removeUnusedBranches: true
  }));
});
it("starts on SCORE even with a previous MIDI preference and still exports MIDI on request", async () => {
  localStorage.setItem("orchestron.export", JSON.stringify({ tab: "csd", source: "midiFile", audio: {} }));
  const props = setup();
  const source = screen.getByLabelText<HTMLSelectElement>("Event source");
  expect(source.value).toBe("score");
  fireEvent.click(screen.getByLabelText("Remove unused instrument branches"));
  fireEvent.change(source, { target: { value: "midiFile" } });
  expect(screen.queryByLabelText("Remove unused instrument branches")).toBeNull();
  expect(screen.queryByRole("slider")).toBeNull();
  fireEvent.click(screen.getByText("Export CSD"));
  await waitFor(() => expect(props.csd).toHaveBeenCalledWith("midiFile", { samplesInSubfolder: true }));
});
it("submits MP3 options, shows progress and explicitly cancels", async () => {
  const props = setup();
  props.prepare.mockResolvedValue({ payload: {}, filename: "Dawn" });
  const start = vi
    .spyOn(jobs, "startRender")
    .mockImplementation(async (_, options, name) => ({ id: "123", token: "secret", options, name }));
  const request = vi
    .spyOn(jobs, "jobRequest")
    .mockImplementation(async () =>
      Response.json({ status: "rendering", durationSeconds: 125, renderedSeconds: 50, elapsedSeconds: 10 })
    );
  fireEvent.click(screen.getByText("Audio file"));
  fireEvent.change(screen.getByLabelText("Format"), { target: { value: "mp3" } });
  fireEvent.change(screen.getByLabelText("Sample rate"), { target: { value: "44100" } });
  expect(screen.queryByLabelText("Bit depth")).toBeNull();
  expect((screen.getByLabelText("Bitrate") as HTMLSelectElement).value).toBe("320");
  const submit = screen.getByText("Render audio");
  await waitFor(() => expect(submit.hasAttribute("disabled")).toBe(false));
  fireEvent.click(submit);
  await screen.findByText("40%");
  expect(start).toHaveBeenCalledWith(
    {},
    expect.objectContaining({ format: "mp3", sampleRate: "44100", bitrate: "320" }),
    "Dawn"
  );
  fireEvent.click(screen.getAllByText("Cancel").pop()!);
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ id: "123" }), "", "DELETE");
});

function tasks(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    status: "running" as const,
    phase: () => "Rendering",
    progress: 10 + i,
    provider: {
      id: String(i),
      type: "audio",
      title: "WAV",
      subject: "Mix " + i,
      description: "Stereo",
      read: async () => null
    }
  }));
}
it("rotates once per second, pauses on hover and keeps its position across progress updates", () => {
  vi.useFakeTimers();
  useTasks.setState({ tasks: tasks(5) });
  render(
    <div className="ws-control-band">
      <details><summary>Project</summary></details>
      <TaskIndicator language="english" />
    </div>
  );
  const indicator = screen.getByRole("button");
  expect(indicator.textContent).toContain("Mix 0");
  act(() => {
    vi.advanceTimersByTime(900);
    useTasks.setState({ tasks: tasks(5) });
  });
  expect(indicator.textContent).toContain("Mix 0");
  act(() => vi.advanceTimersByTime(100));
  expect(indicator.textContent).toContain("Mix 1");
  fireEvent.mouseEnter(indicator);
  act(() => vi.advanceTimersByTime(2000));
  expect(indicator.textContent).toContain("Mix 1");
  fireEvent.mouseLeave(indicator);
  act(() => vi.advanceTimersByTime(4000));
  expect(indicator.textContent).toContain("Mix 0");
});
it("limits only active audio jobs and frees a slot on completion", async () => {
  useTasks.setState({ tasks: tasks(5) });
  setup();
  fireEvent.click(screen.getByText("Audio file"));
  await screen.findByText(/Audio export limit reached/);
  expect(screen.getByText("Render audio").hasAttribute("disabled")).toBe(true);
  act(() => useTasks.setState({ tasks: [...tasks(4), { ...tasks(5)[4], status: "completed" }] }));
  await waitFor(() => expect(screen.getByText("Render audio").hasAttribute("disabled")).toBe(false));
});

const audioJob = (id: string) => ({
  id,
  token: "secret",
  name: "Mix",
  options: { format: "wav", bits: "32", bitrate: "320", sampleRate: "48000", normalize: false }
});
it("restores old and new jobs once, drops missing jobs and expires results without downloading again", async () => {
  vi.useFakeTimers();
  const read = vi.spyOn(jobs, "jobRequest").mockImplementation(async (job) => {
    if (job.id === "gone") throw new ApiError(404, "Not Found", "");
    return Response.json({ status: "completed", expiresIn: 10 });
  });
  const download = vi.spyOn(jobs, "downloadAudio").mockResolvedValue();
  sessionStorage.setItem("orchestron.audio.job", JSON.stringify(audioJob("old")));
  sessionStorage.setItem("orchestron.audio.jobs", JSON.stringify([audioJob("new"), audioJob("gone")]));
  restoreAudio();
  restoreAudio();
  await vi.advanceTimersByTimeAsync(1);
  expect(read).toHaveBeenCalledTimes(3);
  expect(useTasks.getState().tasks.map((t) => t.provider.id)).toEqual(["new", "old"]);
  expect(useTasks.getState().selected).toBeNull();
  expect(sessionStorage.getItem("orchestron.audio.job")).toBeNull();
  await vi.advanceTimersByTimeAsync(10000);
  expect(useTasks.getState().tasks).toEqual([]);
  expect(sessionStorage.getItem("orchestron.audio.jobs")).toBe("[]");
  expect(download).not.toHaveBeenCalled();
});
it("reconnects after an interrupted poll and downloads a fresh result just once", async () => {
  vi.useFakeTimers();
  const read = vi
    .spyOn(jobs, "jobRequest")
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ status: "completed", expiresIn: 120 }));
  const download = vi.spyOn(jobs, "downloadAudio").mockResolvedValue();
  trackAudio(audioJob("retry"));
  await vi.advanceTimersByTimeAsync(1);
  expect(useTasks.getState().tasks[0].offline).toBe(true);
  await vi.advanceTimersByTimeAsync(15000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(download).toHaveBeenCalledTimes(1);
  expect(useTasks.getState().tasks[0].status).toBe("completed");
});

it("estimates unique vocal files and only omits them by explicit choice", async () => {
  const { vocalTransfer } = await import("../lib/bundleImportExport");
  const take = { digest: "d", size: 1048576 - 44 };
  const vocals = vocalTransfer({
    instruments: [{ singer: { voices: [{ bankId: "Test", version: "1" }] } }],
    singerTakes: { selections: [take, take] }
  });
  expect(vocals).toEqual({ bytes: 1048576, voices: ["Test 1"] });
  const { view, ...props } = setup();
  view.rerender(<PerformanceExport {...props} vocals={vocals} />);
  expect(screen.getByText("1.00 MiB")).toBeTruthy();
  const choice = screen.getByLabelText<HTMLInputElement>(/Editable only/);
  expect(choice.checked).toBe(false);
  fireEvent.click(choice);
  expect(screen.getByText("0 MiB")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Export performance" }));
  await waitFor(() => expect(props.native).toHaveBeenCalledWith(true));
});

it("can cancel a pending Singer CSD preparation", async () => {
  const { view, ...props } = setup();
  props.csd.mockImplementation((_mode, _options, signal: AbortSignal) =>
    new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()))
  );
  view.rerender(<PerformanceExport {...props} vocals={{ bytes: 100, voices: ["Test"] }} />);
  fireEvent.click(screen.getByText("Csound"));
  fireEvent.click(screen.getByText("Export CSD"));
  fireEvent.click(screen.getAllByRole("button", { name: "Cancel" }).find((b) => !b.hasAttribute("disabled") && !b.closest("fieldset"))!);
  await waitFor(() => expect(props.csd.mock.calls[0][2].aborted).toBe(true));
});

it.each(["score", "midiFile"] as const)("submits the Singer format for %s and resets on reopen", async mode => {
  const { view, ...props } = setup();
  const vocals = { bytes: 0, voices: ["Solo"] };
  view.rerender(<PerformanceExport {...props} vocals={vocals} />);
  fireEvent.click(screen.getByText("Csound"));
  const format = () => screen.getByLabelText<HTMLSelectElement>("Singer audio format");
  expect(format().value).toBe("wav");
  expect(Array.from(format().options, option => option.value)).toEqual(["wav", "flac", "opus", "mp3"]);
  fireEvent.change(format(), { target: { value: "opus" } });
  fireEvent.change(screen.getByLabelText("Event source"), { target: { value: mode } });
  fireEvent.click(screen.getByText("Export CSD"));
  await waitFor(() => expect(props.csd).toHaveBeenCalledWith(
    mode, expect.objectContaining({ singerAudioFormat: "opus" }), expect.any(AbortSignal)
  ));
  view.rerender(<PerformanceExport {...props} vocals={vocals} open={false} />);
  view.rerender(<PerformanceExport {...props} vocals={vocals} />);
  expect(format().value).toBe("wav");
});
