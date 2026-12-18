// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReteNodeEditor } from "./ReteNodeEditor";
import { AudioGraphEditor } from "./AudioGraphEditor";
import { audioTemplate } from "../lib/audioTemplates";
import type { OpcodeSpec, PatchGraph } from "../types";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("keeps the original graph order when choosing a DX7 preset beside a collapsed stereo output", async () => {
  const { default: fixture } = await import("../../../backend/tests/fixtures/patches/dx7.patch.json");
  const { default: catalog } = await import("../../../backend/app/data/opcodes.json");
  const graph = structuredClone(fixture.graph) as unknown as PatchGraph;
  graph.nodes.push({ id: "polyphony", opcode: "maxalloc", params: { icount: 16 }, position: { x: 40, y: 330 } });
  const change = vi.fn();
  const selection = vi.fn();
  render(<AudioGraphEditor graph={graph} opcodes={catalog as unknown as OpcodeSpec[]} guiLanguage="english"
    viewportKey="dx7-stereo" onGraphChange={change} onSelectionChange={selection} onDeleteAudioGroup={vi.fn()} />);
  await waitFor(() => expect(selection).toHaveBeenCalled(), { timeout: 3000 });
  fireEvent.click(await screen.findByRole("button", { name: "Edit DX7 voice" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Preset" }), { target: { value: "1" } });
  const next: PatchGraph = change.mock.lastCall![0];
  const params = next.nodes.find(n => n.opcode === "fm_dx7")!.params;
  expect(params.custom_voice).toBeTruthy();
  expect(params.voice).not.toBe(params.custom_voice);
  expect(next).toEqual({ ...graph, nodes: graph.nodes.map(n => n.opcode === "fm_dx7" ? { ...n, params } : n) });
});

it("refreshes changed formulas without replacing unrelated nodes or resetting focus", async () => {
  const opcodes = [
    { name: "const_i", category: "constants", inputs: [], outputs: [] },
    { name: "test", category: "math", inputs: [{ id: "in", name: "Input", signal_type: "i", required: false, default: 1 }], outputs: [] }
  ] as unknown as OpcodeSpec[];
  const graph: PatchGraph = {
    nodes: [
      { id: "constant", opcode: "const_i", params: { value: "1" }, position: { x: 0, y: 0 } },
      { id: "target", opcode: "test", params: {}, position: { x: 400, y: 0 } }
    ], connections: [], ui_layout: { input_formulas: { "target::in": { expression: "2", inputs: [] } } },
    engine_config: { sr: 48000, control_rate: 1500, ksmps: 32, nchnls: 2, software_buffer: 128, hardware_buffer: 512, "0dbfs": 1 }
  };
  const selection = vi.fn(), change = vi.fn();
  const editor = (value: PatchGraph) => <ReteNodeEditor graph={value} opcodes={opcodes} viewportKey="formula-test"
    guiLanguage="english" onGraphChange={change} onSelectionChange={selection} />;
  const view = render(editor(graph));
  await waitFor(() => expect(selection).toHaveBeenCalled());
  const input = await screen.findByRole("textbox");
  const socket = await screen.findByTitle(/^Saved formula: 2/);
  input.focus();
  const selectionCalls = selection.mock.calls.length;
  const moved = { ...graph, nodes: graph.nodes.map(node => ({ ...node, position: { x: node.position.x + 100, y: 50 } })) };
  view.rerender(editor(moved));
  await waitFor(() => expect(screen.getByTitle(/^Saved formula: 2/)).toBe(socket));
  view.rerender(editor({ ...moved, ui_layout: { input_formulas: { "target::in": { expression: "3", inputs: [] } } } }));
  await screen.findByTitle(/^Saved formula: 3/);
  expect(screen.getByRole("textbox")).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(selection).toHaveBeenCalledTimes(selectionCalls);
});

it.each(["const_i", "const_k", "const_a", "const_s", "zfilter2"])("keeps the %s input focused across graph updates", async opcode => {
  const parameter = opcode === "zfilter2" ? "icoeffs" : "value";
  const changes = vi.fn();
  const selection = vi.fn();
  const opcodes = [{ name: opcode, category: "constants", inputs: [], outputs: [] }] as unknown as OpcodeSpec[];
  function Harness() {
    const [graph, setGraph] = useState<PatchGraph>({ nodes: [{ id: "constant", opcode, params: { [parameter]: "0" }, position: { x: 0, y: 0 } }], connections: [], ui_layout: {}, engine_config: { sr: 48000, control_rate: 1500, ksmps: 32, nchnls: 2, software_buffer: 128, hardware_buffer: 512, "0dbfs": 1 } });
    // The store callback is stable, as it is in the instrument editor.
    const onChange = useState(() => (next: PatchGraph) => { changes(next); setGraph(next); })[0];
    return <ReteNodeEditor graph={graph} opcodes={opcodes} viewportKey="test" guiLanguage="english"
      onGraphChange={onChange} onSelectionChange={selection} />;
  }
  render(<Harness />);
  await waitFor(() => expect(selection).toHaveBeenCalled());
  const input = await screen.findByRole("textbox") as HTMLInputElement;
  input.focus();
  const drafts = opcode === "const_s" ? ["a", "ab", "abc"] : opcode === "zfilter2" ? ["1", "1,", "1, .", "1, .5"] : [".", ".2", ".25"];
  for (const value of drafts) {
    await act(async () => { fireEvent.change(input, { target: { value } }); });
    await waitFor(() => expect(changes.mock.lastCall?.[0].nodes[0].params[parameter]).toBe(value));
    expect(screen.getByRole("textbox")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe(value);
  }
});

it("opens FM6, preserves formulas and connections, and keeps connected controls visible when collapsed", async () => {
  const { default: catalog } = await import("../../../backend/app/data/opcodes.json");
  const opcodes = catalog.filter(s => ["fm6_voice", "const_i"].includes(s.name)) as unknown as OpcodeSpec[];
  const change = vi.fn(), selection = vi.fn();
  const graph: PatchGraph = {
    nodes: [{ id: "fm", opcode: "fm6_voice", params: { ipreset: 1 }, position: { x: 300, y: 0 } },
      { id: "control", opcode: "const_i", params: { value: 100 }, position: { x: 0, y: 0 } }],
    connections: [{ from_node_id: "control", from_port_id: "iout", to_node_id: "fm", to_port_id: "ibrightness" }],
    ui_layout: { input_formulas: { "fm::ibrightness": { expression: "in1 / 2", inputs: [{ token: "in1", from_node_id: "control", from_port_id: "iout" }] } } },
    engine_config: { sr: 48000, control_rate: 1500, ksmps: 32, nchnls: 2, software_buffer: 128, hardware_buffer: 512, "0dbfs": 1 }
  };
  render(<ReteNodeEditor graph={graph} opcodes={opcodes} viewportKey="fm6-test" guiLanguage="english" onGraphChange={change} onSelectionChange={selection} />);
  const edit = await screen.findByRole("button", { name: "Edit FM6 voice" });
  expect(await screen.findByTitle(/^Saved formula: in1 \/ 2/)).toBeTruthy();
  expect(screen.queryByText("Vibrato rate")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "+ Performance inputs" }));
  expect(await screen.findByText("Vibrato rate")).toBeTruthy();
  fireEvent.click(edit);
  await screen.findByRole("dialog", { name: "FM6 Voice Editor" });
  fireEvent.click(screen.getByRole("button", { name: "Operator 1 Carrier" }));
  fireEvent.change(screen.getByLabelText("Ratio ×"), { target: { value: "2.25" } });
  expect(change.mock.lastCall?.[0].nodes[0].params).toMatchObject({ ipreset: 0, op1_ratio: 2.25 });
  expect(change.mock.lastCall?.[0].connections).toEqual(graph.connections);
  expect(change.mock.lastCall?.[0].ui_layout).toEqual(graph.ui_layout);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(change.mock.lastCall?.[0].nodes[0].params).toEqual({ ipreset: 1 });
});

it("edits a literal on a keyboard-selected node and keeps a wired input in the formula editor", async () => {
  const { default: catalog } = await import("../../../backend/app/data/opcodes.json");
  const { audioTemplate } = await import("../lib/audioTemplates");
  const graph = audioTemplate("instrument").graph;
  const selection = vi.fn(), change = vi.fn();
  render(<ReteNodeEditor graph={graph} opcodes={catalog as unknown as OpcodeSpec[]} viewportKey="inline-input"
    guiLanguage="english" onGraphChange={change} onSelectionChange={selection} />);
  await waitFor(() => expect(selection).toHaveBeenCalled());
  fireEvent.click(await screen.findByRole("button", { name: "madsr" }));
  const attack = await screen.findByRole("textbox", { name: "Attack" });
  fireEvent.change(attack, { target: { value: ".04" } });
  fireEvent.blur(attack);
  const next: PatchGraph = change.mock.lastCall![0];
  expect(next.nodes.find(n => n.id === "envelope")?.params.iatt).toBe(.04);
  expect(next.connections).toEqual(graph.connections);
  fireEvent.click(screen.getByRole("button", { name: "oscili" }));
  const formula = await screen.findByRole("button", { name: "Edit formula · Frequency" });
  expect(screen.queryByRole("textbox", { name: "Frequency" })).toBeNull();
  fireEvent.click(formula);
  const input = await screen.findByRole("textbox", { name: "Value or formula" }) as HTMLTextAreaElement;
  expect(input.value).toBe("in1");
  input.select();
  fireEvent.click(screen.getByRole("button", { name: "limit()" }));
  expect(input.value).toBe("limit(in1, , )");
  const save = screen.getByRole("button", { name: "Save input" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(input, { target: { value: "limit(in1, 20, sr / 2)" } });
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  expect(change.mock.lastCall![0].ui_layout.input_formulas["oscillator::freq"].expression).toBe(input.value);
});

it("reviews stereo channel edits as one transaction and invalidates a stale preview", async () => {
  const { default: catalog } = await import("../../../backend/app/data/opcodes.json");
  const graph = audioTemplate("instrument").graph;
  const change = vi.fn(), selection = vi.fn();
  const editor = (value: PatchGraph) => <AudioGraphEditor graph={value} opcodes={catalog as unknown as OpcodeSpec[]}
    guiLanguage="english" viewportKey="stereo" onGraphChange={change} onSelectionChange={selection} onDeleteAudioGroup={vi.fn()} />;
  const view = render(editor(graph));
  await waitFor(() => expect(selection).toHaveBeenCalled());
  fireEvent.click(screen.getByText(/Stereo Input \/ Stereo Output/i, { selector: "summary" }));
  const set = (name: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
  const review = () => fireEvent.click(screen.getByRole("button", { name: "Apply" }));
  const dialog = () => within(screen.getByRole("dialog", { name: "Review stereo changes" }));
  set("Left", "right");
  review();
  expect(screen.getByRole("alert")).toBeTruthy();
  set("Left", "dry");
  set("Right", "wet");
  review();
  expect(dialog().getByText(/left \/ right → dry \/ wet/)).toBeTruthy();
  fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));
  review();
  const moved = { ...graph, nodes: graph.nodes.map(node => ({ ...node, position: { x: node.position.x + 5, y: 50 } })) };
  view.rerender(editor(moved));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(change).not.toHaveBeenCalled();
  review();
  fireEvent.click(dialog().getByRole("button", { name: "Apply" }));
  expect(change).toHaveBeenCalledTimes(1);
  const next: PatchGraph = change.mock.lastCall![0];
  expect(next.audio_interface!.groups[0].ports).toEqual(["dry", "wet"]);
  expect(next.nodes.filter(n => n.opcode === "outleta").map(n => n.params.sname)).toEqual(["dry", "wet"]);
  expect(next.nodes.map(n => n.position)).toEqual(moved.nodes.map(n => n.position));
  expect(next.connections).toEqual(graph.connections);
  expect(graph.audio_interface!.groups[0].ports).toEqual(["left", "right"]);
});
