// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { createClipGroup, editClipGroup } from "../../lib/clipArranger/clipGroups";
import { workingArrangement, useArrangementEdits } from "../../lib/clipArranger/editSession";
import { migrateClipArrangement } from "../../lib/clipArranger/migration";
import { buildSequencerConfigSnapshot, defaultSequencerState } from "../../store/appStoreModel";
import { useClipClipboard } from "../../store/clipClipboard";
import { useAppStore } from "../../store/useAppStore";
import { VersionClips } from "../sequencer/VersionClips";
import { ClipPaste } from "./ClipPaste";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useArrangementEdits.setState({ session: null });
  useClipClipboard.setState(useClipClipboard.getInitialState(), true);
  useAppStore.setState(useAppStore.getInitialState(), true);
});

it.each([{ complete: true, overlap: false }, { complete: true, overlap: true }, { complete: false, overlap: true }])(
  "copies a checkpoint through Browse clips and pastes at the playhead ($complete, overlap $overlap)", async ({ complete, overlap }) => {
  const sequencer = defaultSequencerState();
  const first = sequencer.tracks[0];
  first.padLoopEnabled = true;
  first.padLoopRepeat = false;
  first.padLoopPattern.rootSequence = [{ type: "pad", padIndex: 0 }];
  sequencer.tracks.push({ ...structuredClone(first), id: "second-track" });
  const model = migrateClipArrangement(sequencer).model!;
  sequencer.clipArrangement = model;
  const ids = new Set(model.lanes.map(l => l.clips[0].id));
  let historical = createClipGroup(model, ids);
  if (overlap) {
    const next = createClipGroup(historical, ids);
    historical = editClipGroup(next, next.clipGroups![1].id, "Pickup");
  }
  vi.spyOn(api, "versionClips").mockResolvedValue(buildSequencerConfigSnapshot({ ...sequencer, clipArrangement: historical }, []));
  useAppStore.setState({ sequencer });
  render(<>
    <VersionClips version={{ id: "take-a", performance_id: "project", label: "Take A", parent_id: null, created_at: "" }}
      language="english" loading="Loading" close={() => {}} />
    <ClipPaste model={model} sequencer={sequencer} tick={model.end} language="english" onClose={() => {}} />
  </>);
  const group = await screen.findByRole("checkbox", { name: /Clip Group/ });
  fireEvent.click(group);
  const groupBoxes = within(group.closest("fieldset")!).getAllByRole("checkbox");
  const members = screen.getAllByRole<HTMLInputElement>("checkbox").filter(box => !groupBoxes.includes(box));
  expect(members.map(box => box.checked)).toEqual([true, true]);
  if (!complete) {
    fireEvent.click(members[1]);
    expect((group as HTMLInputElement).indeterminate).toBe(true);
  }
  fireEvent.click(screen.getByRole("button", { name: complete ? "Copy clips (2)" : "Copy clips (1)" }));
  fireEvent.click(screen.getByRole("button", { name: "Paste clips" }));
  const pasted = workingArrangement(useAppStore.getState().sequencer)!;
  const copies = pasted.lanes.flatMap(l => l.clips.filter(c => c.start === model.end).map(c => c.id));
  expect(copies).toHaveLength(complete ? 2 : 1);
  if (complete) {
    expect(pasted.clipGroups?.map(g => g.label)).toEqual(overlap ? ["Clip Group", "Pickup"] : ["Clip Group"]);
    for (const pastedGroup of pasted.clipGroups!) {
      expect(pastedGroup.memberIds).toEqual(copies);
      expect(historical.clipGroups!.some(g => g.id === pastedGroup.id)).toBe(false);
    }
  } else {
    expect(pasted.clipGroups).toBeUndefined();
  }
});
