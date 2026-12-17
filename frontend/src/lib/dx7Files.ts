import { api } from "../api/client";
import factory from "../../../backend/app/data/dx7-presets.json";
import data from "../../../backend/app/data/dx7.json";
import { dx7Name, dx7Voice } from "./dx7";

export type Cartridge = { name: string; data: string };
export const initVoice = data.initialVoice;
export const emptyBank = () => Array<string>(32).fill(initVoice);
export const factoryBank = () => factory.presets.map(preset => preset.voice);
export const programName = (voice: string) => dx7Name(dx7Voice({ voice })).trim();
export const numberLabel = (value: number) => String(value).padStart(2, "0");
export const bankName = (name: string) => name.replace(/\.syx$/i, "");
export const validName = (name: string) => !!name.trim() && !/[/\\\p{Cc}]/u.test(name) && name.trim().length <= 251;

export function cartridgeBlob(data: string) {
  return new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: "application/octet-stream" });
}

export async function readPrograms(blob: Blob) {
  return (await api.dx7Voices(blob)).map(item => item.voice);
}

export async function encodeBank(voices: string[], original?: Cartridge) {
  const channel = original ? atob(original.data).charCodeAt(2) : 0;
  const raw = await api.dx7Sysex(voices, channel);
  return btoa(String.fromCharCode(...new Uint8Array(await raw.arrayBuffer())));
}

export function downloadSysex(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = (bankName(name).replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").trim() || "DX7") + ".syx";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export async function exportVoice(voice: string) {
  downloadSysex(await api.dx7Sysex([voice]), programName(voice));
}
