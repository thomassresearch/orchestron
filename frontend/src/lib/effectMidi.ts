import type { AudioGraph, ControllerMidiChannel, MixerState, SequencerInstrumentBinding as Binding } from "../types";

export type ControllerRouting = {
  audioGraph?: Pick<AudioGraph, "insertOwners">;
  mixer?: Pick<MixerState, "midiChannel">;
};

export function channelFields(value: unknown, noteChannel: number) {
  if (noteChannel || value === undefined || value === "auto") return {};
  if (value === "off" || (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 16)) {
    return { controllerMidiChannel: value as ControllerMidiChannel };
  }
  throw new Error("Invalid effect MIDI channel.");
}

export function usesEffectMidi(b: Partial<Binding>) {
  return b.midiChannel === 0 && ((b.controllerMidiChannel ?? "auto") !== "auto" ||
    Object.keys(b.performanceControllerMidiCCs ?? {}).length > 0);
}

/** A Continuous instance never acquires a note channel, even when it follows an insert owner. */
export function controllerChannel(b: Binding, bindings: Binding[], routing?: ControllerRouting): number {
  if (b.midiChannel) return b.midiChannel;
  if (b.controllerMidiChannel === "off") return 0;
  if (typeof b.controllerMidiChannel === "number") return b.controllerMidiChannel;
  const owner = routing?.audioGraph?.insertOwners?.[b.id];
  return bindings.find(other => other.id === owner)?.midiChannel || routing?.mixer?.midiChannel || 16;
}
