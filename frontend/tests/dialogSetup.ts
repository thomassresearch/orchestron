import { vi } from "vitest";

if (typeof HTMLDialogElement !== "undefined" && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
}

// Edit tests exercise the accepted action unless they explicitly test the dialog.
vi.mock("../src/lib/confirmDelete", () => ({
  confirmDelete: vi.fn((_action: string, _target: unknown, apply: () => void) => apply())
}));
