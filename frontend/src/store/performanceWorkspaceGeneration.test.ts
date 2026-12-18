import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../../backend/tests/fixtures/performances/collapsed_gui.json";
import { api } from "../api/client";
import { buildPersistedAppStateSnapshot, parseSequencerConfigSnapshot, buildSequencerConfigSnapshot } from "./appStoreModel";
import { useAppStore } from "./useAppStore";

beforeEach(() => useAppStore.setState(useAppStore.getInitialState(), true));
afterEach(() => vi.restoreAllMocks());
const parsed = parseSequencerConfigSnapshot(fixture.config, [], null);
const config = buildSequencerConfigSnapshot(parsed.sequencer, parsed.instruments, parsed.audioGraph, parsed.mixer);
const generation = () => useAppStore.getState().performanceWorkspaceGeneration;
it("advances only after successful replacements, including loading the same ID twice", async () => {
  const saved = { id: "same", name: "Audit", description: "", config, created_at: "2026-09-15", updated_at: "2026-09-15" };
  vi.spyOn(api, "getPerformance").mockResolvedValue(saved as Awaited<ReturnType<typeof api.getPerformance>>);
  await useAppStore.getState().loadPerformance("same"); expect(generation()).toBe(1);
  await useAppStore.getState().loadPerformance("same"); expect(generation()).toBe(2);
  useAppStore.getState().applySequencerConfigSnapshot(fixture.config); expect(generation()).toBe(3);
  useAppStore.getState().applySequencerConfigSnapshot(null); expect(generation()).toBe(3);
  vi.mocked(api.getPerformance).mockRejectedValueOnce(new Error("offline"));
  await useAppStore.getState().loadPerformance("other"); expect(generation()).toBe(3);
  await useAppStore.getState().newPerformanceWorkspace(); expect(generation()).toBe(4);
  await useAppStore.getState().newPerformanceWorkspace(); expect(generation()).toBe(5);
  useAppStore.setState({ activeSessionState: "running" });
  await useAppStore.getState().newPerformanceWorkspace(); expect(generation()).toBe(5);
});
it("does not advance on transport, edits or first save, and never persists the counter", async () => {
  await useAppStore.getState().newPerformanceWorkspace(); const before = generation();
  useAppStore.getState().setSequencerBpm(130);
  useAppStore.getState().syncSequencerTransportRuntime({ isPlaying: true, playhead: 2 });
  vi.spyOn(api, "createPerformance").mockResolvedValue({ id: "saved", name: "Audit", description: "", config, created_at: "2026-09-15", updated_at: "2026-09-15" } as Awaited<ReturnType<typeof api.createPerformance>>);
  vi.spyOn(api, "listPerformances").mockResolvedValue([]);
  await useAppStore.getState().saveCurrentPerformance();
  expect(useAppStore.getState().currentPerformanceId).toBe("saved"); expect(generation()).toBe(before);
  expect(buildPersistedAppStateSnapshot(useAppStore.getState())).not.toHaveProperty("performanceWorkspaceGeneration");
  expect(buildPersistedAppStateSnapshot(useAppStore.getState())).not.toHaveProperty("activeSessionWorkspaceGeneration");
  expect(useAppStore.getState().buildSequencerConfigSnapshot()).not.toHaveProperty("performanceWorkspaceGeneration");
});

it("keeps a checkpoint parent through working-copy saves and recovery, and clears it for a new performance", async () => {
  const project = { id: "song", name: "Song", description: "", config: { ...config, instruments: [] }, created_at: "2026-11-29", updated_at: "2026-11-29" };
  vi.spyOn(api, "loadVersion").mockResolvedValue(project);
  vi.spyOn(api, "getPerformance").mockResolvedValue({ ...project, updated_at: "2026-12-01" });
  vi.spyOn(api, "listPatches").mockResolvedValue([]);
  vi.spyOn(api, "listPerformances").mockResolvedValue([]);
  const checkpoint = vi.spyOn(api, "saveVersion").mockResolvedValue({
    id: "branch", performance_id: "song", parent_id: "original", label: "Variation", created_at: "2026-11-29"
  });
  const save = vi.spyOn(api, "updatePerformance").mockResolvedValue(project);
  const state = useAppStore.getState();
  await state.loadPerformance("song", undefined, "original");
  expect(api.loadVersion).toHaveBeenCalledWith("song", "original", "2026-12-01");
  useAppStore.setState({ pendingPerformanceFolder: "Live/November" });
  expect(await state.savePerformanceVersion("Variation")).toBe(true);
  expect(checkpoint).toHaveBeenCalledWith(expect.objectContaining({ performance_id: "song", parent_id: "original" }));
  expect(checkpoint.mock.calls[0][0]).not.toHaveProperty("folder");
  expect(save).not.toHaveBeenCalled();
  expect(buildPersistedAppStateSnapshot(useAppStore.getState()).currentVersionId).toBe("branch");
  expect(await state.saveCurrentPerformance()).toBe(true);
  expect(save).toHaveBeenCalledWith("song", expect.objectContaining({
    expected_updated_at: "2026-12-01", folder: "Live/November",
    config: expect.objectContaining({ versionBase: { performanceId: "song", id: "branch" } })
  }));
  await state.newPerformanceWorkspace();
  expect(useAppStore.getState().currentVersionId).toBeNull();
});
