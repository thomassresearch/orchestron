import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { versionNameCopy, versionNameError } from "./versionNameCopy";

describe("version name feedback", () => {
  it("localizes duplicate names while preserving other conflicts during Save Version", () => {
    const conflict = (detail: string) => new ApiError(409, "Conflict", JSON.stringify({ detail }));
    const duplicate = conflict("A version in this performance already has that name.");
    const folder = conflict("A project folder with different capitalization already exists.");
    expect(versionNameError(duplicate, "german")).toBe(versionNameCopy.german.duplicate);
    expect(versionNameError(folder, "german")).toBe(folder.message);
  });
});
