import type { AppStore } from "./appStoreTypes";

type Rack = AppStore["sequencerInstruments"];

// A value-only edit keeps the same routing and persistence dependencies across
// a whole burst. Ordinary rack edits create a new array with its own identity.
const dependencies = new WeakMap<Rack, object>();

export function markValueChange(previous: Rack, next: Rack): Rack {
  dependencies.set(next, dependencies.get(previous) ?? previous);
  return next;
}

export function sameControllerSetup(current: Rack, previous: Rack): boolean {
  if ((dependencies.get(current) ?? current) === (dependencies.get(previous) ?? previous)) return true;
  // Other store actions can replace a binding directly. Compare immutable
  // references and scalar CC maps only, never stringify sample maps or banks.
  return current.length === previous.length && current.every((binding, index) => {
    const before = previous[index];
    if (before === binding) return true;
    const keys = new Set([...Object.keys(before), ...Object.keys(binding)] as (keyof Rack[number])[]);
    for (const key of keys) {
      if (key === "performanceControllerValues" || before[key] === binding[key]) continue;
      if (key !== "performanceControllerMidiCCs") return false;
      const a = before[key] ?? {}, b = binding[key] ?? {};
      if (Object.keys(a).length !== Object.keys(b).length || Object.keys(a).some(id => a[id] !== b[id])) return false;
    }
    return true;
  });
}
