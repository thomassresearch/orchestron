// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { api } from "../../api/client";
import { toPatchListItem } from "../../lib/patchCatalog";
import { useAppStore } from "../../store/useAppStore";
import type { Patch, SequencerInstrumentBinding } from "../../types";
import { sessionAudioSignature } from "../../store/sessionSignature";
import { factoryBank, initVoice } from "../../lib/dx7Files";
import { dx7Voice } from "../../lib/dx7";
import { Dx7BankRack } from "./Dx7BankRack";

const initial = useAppStore.getState();
const patch: Patch = { id: "dx7", name: "DX7", description: "", created_at: "", updated_at: "", schema_version: 1,
  instrument_type: "melody", always_on: false, is_template: false, graph: {
    nodes: [{ id: "voice", opcode: "fm_dx7", params: {}, position: { x: 0, y: 0 } }],
    connections: [], ui_layout: {}
  } };
const item = toPatchListItem(patch);
const binding: SequencerInstrumentBinding = { id: "rack", patchId: patch.id, level: 1, midiChannel: 1, effectRoutes: [], effectSourceIds: [] };

function Rack({ running = false }: { running?: boolean }) {
  const row = useAppStore(s => s.sequencerInstruments[0]);
  return <Dx7BankRack binding={row} definitions={item.performance_controllers!} language="english" running={running} />;
}

beforeEach(() => {
  vi.spyOn(api, "getPatch").mockResolvedValue(patch);
  useAppStore.setState({ patches: [item], sequencerInstruments: [binding], performanceName: "Brass" });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAppStore.setState(initial, true); });

it("defaults to the editor voice and selects rack presets during playback", async () => {
  render(<Rack running />);
  const display = screen.getByLabelText("Selected preset");
  await waitFor(() => expect(display.textContent).toContain("P00"));
  const preset = screen.getByLabelText("Preset");
  const previous = screen.getByRole<HTMLButtonElement>("button", { name: "Previous preset" });
  const next = screen.getByRole<HTMLButtonElement>("button", { name: "Next preset" });
  expect(previous.disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Next bank" }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Previous bank" }).disabled).toBe(true);
  fireEvent.click(next);
  expect(display.textContent).toContain("B00 / P01");
  fireEvent.click(previous);
  expect(display.textContent).toContain("B00 / P00");
  fireEvent.change(preset, { target: { value: "2" } });
  expect(display.textContent).toContain("B00 / P02");
  fireEvent.change(preset, { target: { value: "32" } });
  expect(next.disabled).toBe(true);
  fireEvent.click(previous);
  expect(display.textContent).toContain("B00 / P31");
  fireEvent.change(preset, { target: { value: "0" } });
  expect(display.textContent).toContain("P00");
  expect((preset as HTMLSelectElement).options).toHaveLength(33);
  fireEvent.click(screen.getByText("Manage banks"));
  expect((screen.getByLabelText("Cartridge slot") as HTMLSelectElement).disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

it("shows Save only for changed cartridges, retaining the edit through remount and save failure", async () => {
  vi.spyOn(api, "dx7Voices").mockResolvedValue([]);
  vi.spyOn(api, "createPerformance").mockRejectedValueOnce(new Error("Save failed"))
    .mockImplementation(async payload => ({ ...payload, id: "saved", created_at: "", updated_at: "" }));
  vi.spyOn(api, "listPerformances").mockResolvedValue([]);
  const view = render(<Rack />);
  fireEvent.click(screen.getByText("Manage banks"));
  const input = view.container.querySelector('input[type="file"]')!;
  fireEvent.change(input, { target: { files: [new File(["invalid"], "invalid.syx")] } });
  expect(screen.getByRole("alert").textContent).toContain("32-voice");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

  const raw = new Uint8Array(4104);
  raw.set([240, 67, 0, 9, 32, 0]);
  raw.set(Array.from("Loop Brass", c => c.charCodeAt(0)), 124);
  raw[4102] = -raw.slice(6, 4102).reduce((sum, n) => sum + n, 0) & 127;
  raw[4103] = 247;
  const file = new File([raw], "Studio.syx");
  Object.defineProperty(file, "arrayBuffer", { value: async () => raw.buffer });
  fireEvent.change(screen.getByLabelText("Cartridge slot"), { target: { value: "3" } });
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByRole("button", { name: "Save" });
  fireEvent.change(screen.getByLabelText("Preset"), { target: { value: "1" } });
  const nextBank = screen.getByRole<HTMLButtonElement>("button", { name: "Next bank" });
  fireEvent.click(nextBank);
  expect(screen.getByLabelText("Selected preset").textContent).toBe("B03 / P01Loop Brass");
  expect(nextBank.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Previous bank" }));
  expect(screen.getByLabelText("Selected preset").textContent).toContain("B00 / P01");
  fireEvent.change(screen.getByLabelText("Bank"), { target: { value: "3" } });
  view.unmount();
  render(<Rack />);
  fireEvent.click(screen.getByText("Manage banks"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Save failed");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Performance saved.");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Cartridge slot"), { target: { value: "3" } });
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(screen.getByLabelText("Selected preset").textContent).toContain("B00 / P01");
  expect(screen.getByRole("button", { name: "Save" })).toBeDefined();
});

it("debounces searches across banks and applies a result during playback", async () => {
  const raw = new Uint8Array(4104);
  raw.set(Array.from("Short Bell", c => c.charCodeAt(0)), 124 + 128);
  useAppStore.setState({ sequencerInstruments: [{ ...binding, dx7Banks: {
    "7": { name: "Studio.syx", data: btoa(String.fromCharCode(...raw)) }
  } }] });
  render(<Rack running />);
  const toggle = screen.getByRole("button", { name: "Search banks and presets" });
  fireEvent.click(toggle);
  const input = screen.getByRole("searchbox");
  const type = (value: string) => fireEvent.change(input, { target: { value } });
  type("Studio");
  type("s");
  await new Promise(resolve => setTimeout(resolve, 300));
  expect(screen.queryByRole("list")).toBeNull();
  type(" STu ");
  expect(screen.queryByRole("list")).toBeNull();
  await screen.findByRole("button", { name: /Studio.syx.*Short Bell/ });
  type("SHorT");
  expect(screen.queryByRole("list")).toBeNull();
  await screen.findByRole("button", { name: /Factory.*Short Sub/ });
  fireEvent.click(screen.getByRole("button", { name: /Studio.syx.*Short Bell/ }));
  expect((screen.getByLabelText("Bank") as HTMLSelectElement).value).toBe("7");
  expect((screen.getByLabelText("Preset") as HTMLSelectElement).value).toBe("2");
  expect(screen.getByLabelText("Selected preset").textContent).toBe("B07 / P02Short Bell");
  expect(document.activeElement).toBe(toggle);
  fireEvent.click(toggle);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Unknown preset" } });
  await screen.findByText("No matching presets.");
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" });
  expect(screen.queryByRole("searchbox")).toBeNull();
});

it("opens the current rack preset and serializes cancellation after an in-flight live edit", async () => {
  let resolve!: () => void;
  const pending = new Promise<void>(done => { resolve = done; });
  const preview = vi.spyOn(api, "previewDx7").mockImplementationOnce(() => pending).mockResolvedValue(undefined);
  const first = { ...binding, performanceControllerValues: { __dx7_program: 5 } };
  const second = { ...binding, id: "second", midiChannel: 2 };
  useAppStore.setState({ sequencerInstruments: [first, second], activeSessionId: "live", activeSessionState: "running" });
  useAppStore.setState({ activeSessionAudioSignature: sessionAudioSignature(useAppStore.getState()),
    activeSessionWorkspaceGeneration: useAppStore.getState().performanceWorkspaceGeneration });
  render(<Rack running />);
  fireEvent.click(screen.getByRole("button", { name: "Edit voice" }));
  const algorithm = await screen.findByRole<HTMLSelectElement>("combobox", { name: "Algorithm" });
  const before = dx7Voice({ voice: factoryBank()[4] })[134];
  expect(Number(algorithm.value)).toBe(before);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Store in instance" }).disabled).toBe(true);
  fireEvent.change(algorithm, { target: { value: String((before + 1) % 32) } });
  fireEvent.change(algorithm, { target: { value: String((before + 2) % 32) } });
  expect(preview).toHaveBeenCalledExactlyOnceWith("live", "rack", expect.any(String));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  resolve();
  await waitFor(() => expect(preview).toHaveBeenLastCalledWith("live", "rack", null));
  expect(preview).toHaveBeenCalledTimes(2);
  expect(useAppStore.getState().sequencerInstruments).toEqual([first, second]);
});

it("ends a library preview by returning to rack program selection before closing the editor", async () => {
  const preview = vi.spyOn(api, "previewDx7").mockResolvedValue(undefined);
  vi.spyOn(api, "listDx7Banks").mockResolvedValue([]);
  useAppStore.setState({ activeSessionId: "live", activeSessionState: "running" });
  useAppStore.setState({ activeSessionAudioSignature: sessionAudioSignature(useAppStore.getState()),
    activeSessionWorkspaceGeneration: useAppStore.getState().performanceWorkspaceGeneration });
  render(<Rack running />);
  fireEvent.click(screen.getByText("Manage banks"));
  fireEvent.click(screen.getByRole("button", { name: "Open library" }));
  fireEvent.click(await screen.findByRole("button", { name: "Copy factory bank" }));
  fireEvent.click(screen.getByRole("button", { name: "Preview program" }));
  await waitFor(() => expect(preview).toHaveBeenCalledWith("live", "rack", factoryBank()[0]));
  fireEvent.click(screen.getByRole("button", { name: "End preview" }));
  await waitFor(() => expect(preview).toHaveBeenLastCalledWith("live", "rack", null));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Load into slot" }).disabled).toBe(true);
});

it("places a single SysEx voice into a chosen cartridge without changing another instance", async () => {
  const voice = factoryBank()[3];
  vi.spyOn(api, "dx7Voices").mockResolvedValue([{ voice, algorithm: 5, name: "Voice" }]);
  const raw = new Uint8Array(4104);
  const file = new Blob([raw]);
  Object.defineProperty(file, "arrayBuffer", { value: async () => raw.buffer });
  const encode = vi.spyOn(api, "dx7Sysex").mockResolvedValue(file);
  const other = { ...binding, id: "other", midiChannel: 2 };
  useAppStore.setState({ sequencerInstruments: [binding, other], activeSessionState: "idle", activeSessionId: "old" });
  const view = render(<Rack />);
  fireEvent.click(screen.getByText("Manage banks"));
  fireEvent.change(view.container.querySelector('input[type="file"]')!,
    { target: { files: [new File([new Uint8Array(163)], "voice.syx")] } });
  const program = await screen.findByRole("combobox", { name: "Program" });
  fireEvent.change(program, { target: { value: "32" } });
  fireEvent.click(screen.getByRole("button", { name: "Store in instance" }));
  await screen.findByRole("button", { name: "Save" });
  expect(encode.mock.calls[0][0]).toEqual([...Array(31).fill(initVoice), voice]);
  const [changed, untouched] = useAppStore.getState().sequencerInstruments;
  expect(untouched).toBe(other);
  expect(changed.dx7Banks?.[1].data).toHaveLength(5472);
  expect(changed.performanceControllerValues).toMatchObject({ __dx7_bank: 1, __dx7_program: 32 });
  await useAppStore.getState().flushPerformanceControllers();
  expect(useAppStore.getState().performanceControllerSyncError).toBeNull();
});
