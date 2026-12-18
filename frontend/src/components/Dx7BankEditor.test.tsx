// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api, ApiError } from "../api/client";
import { emptyBank, factoryBank, initVoice } from "../lib/dx7Files";
import { Dx7VoiceEditor } from "./Dx7VoiceEditor";
import { dx7Voice } from "../lib/dx7";

vi.unmock("../lib/confirmDelete");

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const choose = (name: string, value: string) => fireEvent.change(screen.getByRole("combobox", { name }), { target: { value } });
const info = { name: "Original", revision: 3, id: "kept", created_at: "", updated_at: "" };
function mount() {
  const change = vi.fn(), close = vi.fn();
  vi.spyOn(api, "listDx7Banks").mockResolvedValue([info]);
  render(<Dx7VoiceEditor language="english" node={{ id: "dx", opcode: "fm_dx7", position: { x: 0, y: 0 },
    params: {} }} onChange={change} onClose={close} />);
  return { change, close };
}

it("stores the unsaved editor voice, arranges slots and keeps the bank draft when editing a program", async () => {
  const { change, close } = mount();
  const raw = new Uint8Array(4104);
  const dump = new Blob([raw]);
  Object.defineProperty(dump, "arrayBuffer", { value: async () => raw.buffer });
  const encode = vi.spyOn(api, "dx7Sysex").mockResolvedValue(dump);
  const save = vi.spyOn(api, "saveDx7Bank").mockResolvedValue({ ...info, name: "Set", data: btoa(String.fromCharCode(...raw)) });
  choose("Algorithm", "5");
  const custom = change.mock.lastCall![0];
  click("Manage banks");
  await screen.findByRole("option", { name: info.name });
  click("Store current voice → 01");
  click("Copy");
  choose("To program", "2");
  click("Move");
  choose("To program", "3");
  click("Swap");
  click("Edit voice");
  expect((screen.getByRole("combobox", { name: "Algorithm" }) as HTMLSelectElement).value).toBe("5");
  click("Manage banks");
  fireEvent.change(screen.getByRole("textbox", { name: "Bank name" }), { target: { value: "Set" } });
  click("Save bank");
  await screen.findByText("Saved to library.");
  const expected = emptyBank();
  expected[0] = expected[3] = custom;
  expect(encode).toHaveBeenCalledWith(expected, 0);
  expect(save).toHaveBeenCalledWith("Set", expect.any(String), undefined);
  click("Back to voice"); click("Cancel");
  expect(change.mock.lastCall).toEqual([undefined, undefined]);
  expect(close).toHaveBeenCalledOnce();
});

it("restores the implicit opening voice after a preview and guards an unsaved factory copy", async () => {
  const { change, close } = mount();
  click("Manage banks");
  await screen.findByRole("option", { name: info.name });
  click("Copy factory bank");
  click("Preview program");
  expect(change).toHaveBeenLastCalledWith(factoryBank()[0]);
  fireEvent.click(screen.getByRole("button", { name: /^32 / }));
  expect(change).toHaveBeenLastCalledWith(factoryBank()[31]);
  click("Back to voice");
  expect(change).toHaveBeenLastCalledWith(undefined, undefined);
  click("Cancel");
  const confirm = await screen.findByRole("dialog", { name: "Discard unsaved bank changes?" });
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
  expect(close).not.toHaveBeenCalled();
});

it("round trips a library cartridge, checks revisions and retains a conflicted rename", async () => {
  mount();
  const data = btoa("a".repeat(4104));
  vi.spyOn(api, "getDx7Bank").mockResolvedValue({ ...info, data });
  vi.spyOn(api, "dx7Voices").mockResolvedValue(emptyBank().map(voice => ({ voice, name: "INIT VOICE", algorithm: dx7Voice({ voice: initVoice })[134] + 1 })));
  const save = vi.spyOn(api, "saveDx7Bank").mockRejectedValue(new ApiError(409, "Conflict", "Collision"));
  click("Manage banks");
  await screen.findByRole("option", { name: info.name });
  choose("Voice bank library", info.id);
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Bank name" });
  await waitFor(() => expect(input.value).toBe(info.name));
  fireEvent.change(input, { target: { value: "Updated" } });
  click("Save bank");
  await screen.findByRole("alert");
  expect(save).toHaveBeenCalledWith("Updated", data, { ...info, data });
  expect((input as HTMLInputElement).value).toBe("Updated");
});
