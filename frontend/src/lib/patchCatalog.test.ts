import { expect, it } from "vitest";
import { suggestUniqueCopyName } from "./patchCatalog";

it("keeps copy names within the backend limit without splitting supplementary characters", () => {
  const base = "🎹".repeat(128);
  const first = suggestUniqueCopyName(base, [], "clone");
  expect(Array.from(first)).toHaveLength(128);
  expect(first).toEqual("🎹".repeat(121) + " (copy)");
  expect(suggestUniqueCopyName(base, [{ name: first.toUpperCase() }], "clone")).toEqual("🎹".repeat(119) + " (copy 2)");
  expect(suggestUniqueCopyName("Piano", [{ name: "piano copy" }])).toEqual("Piano Copy 2");
});
