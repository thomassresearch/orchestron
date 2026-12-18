// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { documentationUiCopy } from "../lib/documentationUi";
import { stereoCatalogEntries } from "../lib/stereoCatalog";
import type { OpcodeSpec } from "../types";
import { OpcodeDocumentationModal } from "./OpcodeDocumentationModal";

afterEach(cleanup);

it.each([
  ["english", "Inputs", "Outputs"], ["german", "Eingänge", "Ausgänge"],
  ["french", "Entrées", "Sorties"], ["spanish", "Entradas", "Salidas"]
] as const)("shows the live opcode's ports and the separate stereo command guide in %s", async (language, inputs, outputs) => {
  const { default: data } = await import("../../../backend/app/data/opcodes.json");
  const catalog = data as unknown as OpcodeSpec[];
  const osc = catalog.find(opcode => opcode.name === "oscili")!;
  const close = vi.fn();
  const modal = (opcode: OpcodeSpec) => <OpcodeDocumentationModal guiLanguage={language} opcode={opcode} onClose={close} />;
  const view = render(modal(osc));
  const dialog = screen.getByRole("dialog");
  for (const text of [inputs, outputs, ...osc.inputs.map(p => p.id), ...osc.outputs.map(p => p.id)]) {
    expect(dialog.textContent).toContain(text);
  }
  const link = dialog.querySelector("a[target='_blank']");
  expect(link?.getAttribute("href")).toBe(osc.documentation_url);
  expect(link?.getAttribute("rel")).toContain("noreferrer");
  const stereo = stereoCatalogEntries(catalog, language)[1];
  view.rerender(modal(stereo));
  expect(dialog.textContent).toContain(stereo.documentation_markdown);
  view.rerender(modal({ ...stereo, documentation_markdown: "", documentation_url: "" }));
  expect(dialog.textContent).toContain(documentationUiCopy(language).noOpcodeDocumentation);
  expect(dialog.querySelector("a")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: documentationUiCopy(language).close }));
  expect(close).toHaveBeenCalledOnce();
});
