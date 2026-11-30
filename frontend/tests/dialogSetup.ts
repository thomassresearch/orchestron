if (typeof HTMLDialogElement !== "undefined" && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
}

// jsdom does not implement native browser prompts. Existing edit tests exercise acceptance.
// Cancellation tests override the answer before invoking the same user action.
if (typeof window !== "undefined") window.confirm = () => true;
