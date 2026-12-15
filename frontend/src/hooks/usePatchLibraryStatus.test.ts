// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { audioTemplate } from "../lib/audioTemplates";
import { normalizePatch } from "../store/appStoreModel";
import type { EditablePatch } from "../store/appStoreTypes";
import type { Patch } from "../types";
import { usePatchLibraryStatus } from "./usePatchLibraryStatus";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("ignores stale library reads across revisions and compares recovered edits without refetching", async () => {
  const saved = audioTemplate("instrument");
  let resolve!: (saved: Patch) => void;
  const old = new Promise<Patch>(done => { resolve = done; });
  const read = vi.spyOn(api, "getPatch").mockReturnValueOnce(old).mockResolvedValueOnce(saved)
    .mockRejectedValueOnce(new Error("offline"));
  const current = normalizePatch(saved);
  const { result, rerender } = renderHook(
    ({ patch, revision, visible }: { patch: EditablePatch; revision: string; visible: boolean }) =>
      usePatchLibraryStatus(patch, revision, visible),
    { initialProps: { patch: current, revision: "1", visible: false } }
  );
  expect(read).not.toHaveBeenCalled();
  rerender({ patch: current, revision: "1", visible: true });
  expect(result.current).toBe("checking");
  rerender({ patch: current, revision: "2", visible: true });
  await waitFor(() => expect(result.current).toBe("saved"));
  await act(async () => { resolve({ ...saved, name: "Old" }); await old; });
  expect(result.current).toBe("saved");
  rerender({ patch: { ...current, name: "Recovered" }, revision: "2", visible: true });
  expect(result.current).toBe("changed");
  expect(read).toHaveBeenCalledTimes(2);
  rerender({ patch: current, revision: "3", visible: true });
  await waitFor(() => expect(result.current).toBe("unknown"));
  rerender({ patch: { ...current, id: undefined }, revision: "3", visible: true });
  expect(result.current).toBe("unsaved");
  expect(read).toHaveBeenCalledTimes(3);
});
