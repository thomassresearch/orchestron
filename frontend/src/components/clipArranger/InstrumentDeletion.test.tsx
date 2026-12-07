// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { migrateClipArrangement } from "../../lib/clipArranger/migration";
import { addInstrumentLane } from "../../store/clipActions";
import { useAppStore } from "../../store/useAppStore";
import { ClipPerformance } from "./ClipPerformance";

vi.unmock("../../lib/confirmDelete");
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAppStore.setState(useAppStore.getInitialState(), true);
});

it("removes empty rows immediately and confirms even a single track with no clips", () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const sequencer = structuredClone(useAppStore.getState().sequencer);
  sequencer.tracks = [];
  sequencer.clipArrangement = migrateClipArrangement(sequencer).model!;
  useAppStore.setState({ sequencer, guiLanguage: "english", sequencerInstruments: ["Piano", "Strings"].map((id, i) => ({
    id, patchId: id, midiChannel: i + 1, level: 1, effectRoutes: [], effectSourceIds: []
  })) });
  addInstrumentLane("score", "Piano");
  render(<ClipPerformance language="english" renderEditor={() => null} />);
  const remove = () => fireEvent.click(screen.getByRole("menuitem", { name: "Delete instrument group" }));
  fireEvent.contextMenu(screen.getByRole("group", { name: "Strings" }));
  remove();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("group", { name: "Strings" })).toBeNull();
  const piano = screen.getByRole("group", { name: "Piano" });
  fireEvent.contextMenu(piano);
  remove();
  fireEvent.click(within(screen.getByRole("dialog")).getByText("Cancel"));
  expect(useAppStore.getState().sequencer.scoreTracks).toHaveLength(1);
  fireEvent.keyDown(piano, { key: "F10", shiftKey: true });
  remove();
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete instrument group" }));
  expect(useAppStore.getState().sequencer.scoreTracks).toEqual([]);
  expect(useAppStore.getState().sequencerInstruments).toEqual([]);
  const step = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  step("Undo");
  expect(screen.getByRole("group", { name: "Piano" })).toBeTruthy();
  expect(useAppStore.getState().sequencer.scoreTracks).toHaveLength(1);
  step("Undo");
  expect(screen.getByRole("group", { name: "Strings" })).toBeTruthy();
  step("Redo");
  step("Redo");
  expect(useAppStore.getState().sequencerInstruments).toEqual([]);
});
