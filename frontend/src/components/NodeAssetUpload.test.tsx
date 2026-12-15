// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { defaultGenNodeConfig } from "../lib/genNodeConfig";
import type { GenAudioAssetRef } from "../types";
import { GenNodeEditorModal } from "./GenNodeEditorModal";
import { SfloadNodeEditorModal } from "./SfloadNodeEditorModal";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const asset = (name: string) => ({
  original_name: name, stored_name: name, asset_id: name, content_type: "application/octet-stream", size_bytes: 16
});

it.each(["gen", "sfload", "adsyn"] as const)("isolates pending %s files across draft changes", async opcode => {
  const onSave = vi.fn();
  const modal = (nodeId: string) => {
    const props = { nodeId, guiLanguage: "english" as const, onSave, onClose: vi.fn() };
    const config = { ...defaultGenNodeConfig(), routineNumber: 1, samplePath: "legacy" };
    return opcode === "gen" ? <GenNodeEditorModal {...props} initialConfig={config} />
      : <SfloadNodeEditorModal {...props} opcode={opcode} initialConfig={config} />;
  };
  let old!: (file: GenAudioAssetRef) => void;
  let latest!: (file: GenAudioAssetRef) => void;
  const uploads = vi.spyOn(api, "uploadGenAudioAsset")
    .mockImplementationOnce(() => new Promise(resolve => { old = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { latest = resolve; }))
    .mockRejectedValueOnce(new Error("Quota exhausted"));
  const view = render(modal("original"));
  const upload = (name: string) => fireEvent.change(view.container.querySelector('input[type="file"]')!, {
    target: { files: [new File(["notes"], name)] }
  });
  const save = () => screen.getByRole<HTMLButtonElement>("button", { name: opcode === "gen" ? "Save GEN" : "Save" });
  upload("old");
  expect(save().disabled).toBe(true);
  expect(uploads.mock.calls[0][1]?.aborted).toBe(false);
  view.rerender(modal("replacement"));
  expect(uploads.mock.calls[0][1]?.aborted).toBe(true);
  expect(save().disabled).toBe(false);
  upload("new");
  await act(async () => old(asset("old")));
  expect(save().disabled).toBe(true);
  expect(view.container.textContent).not.toContain("Uploaded asset: old");
  await act(async () => latest(asset("new")));
  expect(save().disabled).toBe(false);
  await act(async () => { upload("failed"); });
  expect(screen.getByText("Quota exhausted")).toBeTruthy();
  fireEvent.click(save());
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sampleAsset: asset("new"), samplePath: "" }));
});
