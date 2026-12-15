import { useCallback, useSyncExternalStore } from "react";
import type { MixerAutomation } from "../types";

// Runtime only. Absence means use the authored value. null is an automated mute.
type LiveValue = number | null;
const values = new Map<string, LiveValue>();
const listeners = new Map<string, Set<() => void>>();
export const rackKey = (id: string, node: string) => "rack:" + id.length + ":" + id + node;
export const mixKey = (id: string, parameter: string) => "mixer:" + parameter + ":" + id;

export function useLiveValue(key: string) {
  const subscribe = useCallback((notify: () => void) => {
    if (!key) return () => {};
    const group = listeners.get(key) ?? new Set();
    listeners.set(key, group);
    group.add(notify);
    return () => {
      group.delete(notify);
      if (!group.size) listeners.delete(key);
    };
  }, [key]);
  return useSyncExternalStore(subscribe, () => values.get(key));
}

export function setLiveValue(key: string, value?: LiveValue) {
  if (values.get(key) === value) return;
  if (value === undefined) values.delete(key);
  else values.set(key, value);
  listeners.get(key)?.forEach(notify => notify());
}

let latest: MixerAutomation | undefined;
let mixerKeys = new Set<string>();
const pending = new Set<string>();

export function beginMixerEdit(key: string) {
  pending.add(key);
  setLiveValue(key);
}

export function receiveMixerAutomation(snapshot?: MixerAutomation, acknowledged?: Set<string>) {
  acknowledged?.forEach(key => pending.delete(key));
  if (snapshot && (!latest || snapshot.revision >= latest.revision)) latest = snapshot;
  else if (!acknowledged?.size) return;
  if (!latest) return;
  const next = new Set<string>();
  for (const { id, parameter, value } of latest.controls) {
    const key = mixKey(id, parameter);
    next.add(key);
    if (!pending.has(key)) setLiveValue(key, value);
  }
  for (const key of mixerKeys) if (!next.has(key)) setLiveValue(key);
  mixerKeys = next;
}

export function clearLiveAutomation() {
  latest = undefined;
  pending.clear();
  mixerKeys.clear();
  for (const key of values.keys()) setLiveValue(key);
}
