import sampler from "../../backend/tests/fixtures/patches/sample_player.patch.json";
import { extractImportPatchDefinitions, resolvePatchImportOperation } from "../src/lib/bundleImportExport";
import { toPatchListItem } from "../src/lib/patchCatalog";

// Exercise the same native import and library projection used before rack selection.
export function importedSampler() {
  const [definition] = extractImportPatchDefinitions({ ...sampler, sourcePatchId: sampler.id });
  const operation = resolvePatchImportOperation(definition, [], new Map());
  if (operation.type !== "create") throw new Error("Expected a new Sample Player instrument.");
  return toPatchListItem({ ...operation.payload, id: sampler.id, created_at: "", updated_at: "" });
}
