// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { GenNodeEditorModal } from "./GenNodeEditorModal";
import { defaultGenNodeConfig, normalizeGenNodeConfig } from "../lib/genNodeConfig";

afterEach(cleanup);

it("selects GEN19, edits partials, previews and saves rows", () => {
  const onSave = vi.fn();
  render(
    <GenNodeEditorModal
      nodeId="g"
      guiLanguage="english"
      initialConfig={defaultGenNodeConfig()}
      onClose={vi.fn()}
      onSave={onSave}
    />
  );
  fireEvent.change(screen.getByRole("combobox", { name: "GEN Routine" }), { target: { value: "num:19" } });
  for (const value of ["", "0", "0.", "0.5"]) {
    fireEvent.change(screen.getByRole("textbox", { name: "Partial number 1" }), { target: { value } });
    expect((screen.getByRole("textbox", { name: "Partial number 1" }) as HTMLInputElement).value).toBe(value);
  }
  fireEvent.change(screen.getByRole("textbox", { name: "Strength 1" }), { target: { value: "-2" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Phase (°) 1" }), { target: { value: "270" } });
  fireEvent.change(screen.getByRole("textbox", { name: "DC offset 1" }), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(screen.getByRole("textbox", { name: "Partial number 2" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove row 2" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Normalize table (use positive GEN number)" }));
  expect(screen.getByText("{ift} ftgen 0, 0, 16384, -19, 0.5, -2, 270, 2")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save GEN" }));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      routineNumber: 19,
      normalize: false,
      gen19Partials: [{ partial: 0.5, strength: -2, phase: 270, offset: 2 }]
    })
  );
});

it.each([
  ["english", "Partial number"],
  ["german", "Teiltonnummer"],
  ["french", "Numéro de partielle"],
  ["spanish", "Número de parcial"]
] as const)("shows localized GEN19 controls in %s", (language, label) => {
  render(
    <GenNodeEditorModal
      nodeId="g"
      guiLanguage={language}
      initialConfig={normalizeGenNodeConfig({ routineNumber: 19 })}
      onClose={vi.fn()}
      onSave={vi.fn()}
    />
  );
  expect(screen.getByRole("textbox", { name: `${label} 1` })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Csound GEN19" }).getAttribute("href")).toBe(
    "https://csound.com/docs/manual/GEN19.html"
  );
});

it("keeps the raw editor when opening an older GEN19 patch", () => {
  const onSave = vi.fn();
  render(
    <GenNodeEditorModal
      nodeId="g"
      guiLanguage="english"
      initialConfig={normalizeGenNodeConfig({ routineNumber: 19, rawArgs: [1, "1/2", 270, 0.5] })}
      onClose={vi.fn()}
      onSave={onSave}
    />
  );
  expect(screen.queryByRole("textbox", { name: "Partial number 1" })).toBeNull();
  expect(screen.getByDisplayValue("1, 1/2, 270, 0.5")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save GEN" }));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ gen19Partials: null, rawArgsText: "1, 1/2, 270, 0.5" })
  );
});

it("keeps table controls in the fixed header and preserves mode through GEN01", () => {
  const save = vi.fn();
  render(
    <GenNodeEditorModal
      nodeId="g"
      guiLanguage="english"
      initialConfig={defaultGenNodeConfig()}
      onSave={save}
      onClose={vi.fn()}
    />
  );
  const table = screen.getByLabelText("Table Number");
  const once = screen.getByRole("button", { name: "ftgenonce" }) as HTMLButtonElement;
  expect(table.closest("header")).toBeTruthy();
  expect(once.closest("header")).toBe(table.closest("header"));
  fireEvent.change(table, { target: { value: "42" } });
  fireEvent.click(once);
  const selector = screen.getByLabelText("GEN Routine");
  fireEvent.change(selector, { target: { value: "num:1" } });
  expect(once.disabled).toBe(true);
  expect(screen.getByRole("button", { name: "ftgen" }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.change(selector, { target: { value: "num:7" } });
  expect(once.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(screen.getByText("Save GEN"));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ tableNumber: 42, mode: "ftgenonce" }));
});

it("edits the same curve through the inspector, undo and redo, then cancels locally", () => {
  const save = vi.fn(),
    close = vi.fn();
  render(
    <GenNodeEditorModal
      nodeId="g"
      guiLanguage="english"
      initialConfig={{ ...defaultGenNodeConfig(), routineNumber: 7 }}
      onSave={save}
      onClose={close}
    />
  );
  fireEvent.change(screen.getByLabelText("Value"), { target: { value: "-0.75" } });
  expect(screen.getByText("{ift} ftgen 0, 0, 16384, 7, -0.75, 16384, 1")).toBeTruthy();
  fireEvent.keyDown(window, { ctrlKey: true, key: "z" });
  expect(screen.getByText("{ift} ftgen 0, 0, 16384, 7, 0, 16384, 1")).toBeTruthy();
  fireEvent.click(screen.getByText("Redo"));
  expect(screen.getByText("{ift} ftgen 0, 0, 16384, 7, -0.75, 16384, 1")).toBeTruthy();
  fireEvent.click(screen.getByText("Cancel"));
  expect(close).toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});
it("discards stale verification results without blocking save", async () => {
  const save = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ length: 16, buckets: [[0, 1]], maximum: 1, minimum: 0, diagnostics: [] }))
    )
  );
  try {
    render(
      <GenNodeEditorModal
        nodeId="g"
        guiLanguage="english"
        initialConfig={defaultGenNodeConfig()}
        onSave={save}
        onClose={vi.fn()}
      />
    );
    fireEvent.click(screen.getByText("Verify with Csound"));
    expect(await screen.findByText(/┄ Csound/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Table Size"), { target: { value: "1024" } });
    expect(screen.queryByText(/┄ Csound/)).toBeNull();
    expect(screen.getByText("Changed since verification")).toBeTruthy();
    fireEvent.click(screen.getByText("Save GEN"));
    expect(save).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("allows typing an interior position whose first digits precede its neighbour", () => {
  const onSave = vi.fn();
  const initialConfig = normalizeGenNodeConfig({
    routineNumber: 7,
    segments: [2048, 3072, 11264].map((length) => ({ length, value: 1 }))
  });
  render(
    <GenNodeEditorModal
      nodeId="g"
      guiLanguage="english"
      initialConfig={initialConfig}
      onSave={onSave}
      onClose={vi.fn()}
    />
  );
  fireEvent.change(screen.getByRole("combobox", { name: "Point" }), { target: { value: "2" } });
  const position = screen.getByRole("spinbutton", { name: "Position" }) as HTMLInputElement;
  for (const value of ["4", "45", "450", "4500"]) {
    fireEvent.change(position, { target: { value } });
    expect(position.value).toBe(value);
  }
  fireEvent.click(screen.getByText("Save GEN"));
  expect(onSave.mock.calls[0][0].segments.map((row: { length: number }) => row.length)).toEqual([2048, 2452, 11884]);
});

it("retains a draft with invalid spline lengths until corrected", () => {
  const initialConfig = normalizeGenNodeConfig({ routineNumber: 8, segments: [{ length: 0, value: 1 }] });
  render(
    <GenNodeEditorModal
      nodeId="g"
      guiLanguage="english"
      initialConfig={initialConfig}
      onSave={vi.fn()}
      onClose={vi.fn()}
    />
  );
  const save = screen.getByText("Save GEN") as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(screen.getByRole("textbox", { name: /Segments.*· 1/i }), { target: { value: "12.5" } });
  expect(save.disabled).toBe(false);
});

it("commits one history entry per freehand stroke and discards cancelled strokes", () => {
  const { container } = render(
    <GenNodeEditorModal
      nodeId="g"
      guiLanguage="english"
      initialConfig={{ ...defaultGenNodeConfig(), routineNumber: 7 }}
      onSave={vi.fn()}
      onClose={vi.fn()}
    />
  );
  const plot = container.querySelector("svg")!;
  plot.getBoundingClientRect = () => new DOMRect(0, 0, 960, 246);
  plot.setPointerCapture = vi.fn();
  const count = () => plot.querySelectorAll("circle").length;
  const stroke = () => {
    fireEvent.pointerDown(plot, { pointerId: 3, button: 0, clientX: 713, clientY: 165 });
    fireEvent.pointerMove(plot, { pointerId: 3, clientX: 492, clientY: 18 });
    fireEvent.pointerMove(plot, { pointerId: 3, clientX: 271, clientY: 116 });
  };
  fireEvent.click(screen.getByText("Draw"));
  stroke();
  fireEvent.pointerCancel(plot, { pointerId: 3 });
  expect(count()).toBe(2);
  stroke();
  fireEvent.pointerUp(plot, { pointerId: 3 });
  expect(count()).toBe(5);
  expect(screen.getByText("{ift} ftgen 0, 0, 16384, 7, 0, 4096, 0.5, 4096, 1, 4096, 0.25, 4096, 1")).toBeTruthy();
  fireEvent.click(screen.getByText("Undo"));
  expect(count()).toBe(2);
  fireEvent.click(screen.getByText("Redo"));
  expect(count()).toBe(5);
});
