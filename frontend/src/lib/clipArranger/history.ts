import { singerHistory } from "../singer";
import type { SequencerInstrumentBinding, SequencerState } from "../../types";
import { alignInstrumentLaneChannels, applyLaneDevice, type LaneDeviceChange } from "./instrumentLanes";
import { applyDeletedDevices } from "./instrumentDeletion";
import { arrangementTimings, sourceKeys } from "./migration";
import { equalContent as equal } from "./comparison";
import { ClipError, validateArrangement, type ClipArrangement, type ClipHistory, type ClipHistoryChange, type ClipHistoryEntry, type LaneTiming } from "./model";

const clone = <T>(value: T): T => structuredClone(value);
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
export const emptyClipHistory = (): ClipHistory => ({ version: 2, cursor: 0, basis: null, entries: [] });

/** Diff inside fixed step arrays as well as definitions: changing one cell stores one cell's fields. */
function changesBetween(before: unknown, after: unknown, path: (string | number)[] = []): ClipHistoryChange[] {
  if (equal(before, after)) return [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const common = Math.min(before.length, after.length);
    const changes = before.slice(0, common).flatMap((value, index) => changesBetween(value, after[index], [...path, index]));
    if (before.length !== after.length) changes.push({ kind: "splice", path, index: common, before: clone(before.slice(common)), after: clone(after.slice(common)) });
    return changes;
  }
  if (object(before) && object(after)) return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .flatMap(key => changesBetween(before[key], after[key], [...path, key]));
  return [{ kind: "replace", path, ...(before !== undefined ? { before: clone(before) } : {}), ...(after !== undefined ? { after: clone(after) } : {}) }];
}

function conflict(): never { throw new ClipError("conflict", "The arrangement changed outside this history."); }
function child(value: unknown, key: string | number, allowMissing = false): unknown {
  if (Array.isArray(value)) {
    if (typeof key !== "number" || !Number.isInteger(key) || key < 0 || key >= value.length) conflict();
    return value[key];
  }
  if (!object(value) || typeof key !== "string" || ["__proto__", "constructor", "prototype"].includes(key)) conflict();
  if (!Object.prototype.hasOwnProperty.call(value, key) && !allowMissing) conflict();
  return value[key];
}

function applyEntry(model: ClipArrangement, entry: ClipHistoryEntry, forward: boolean): ClipArrangement {
  const next = clone(model);
  applyChanges(next, entry, forward);
  return next;
}

function applyChanges(next: ClipArrangement, entry: ClipHistoryEntry, forward: boolean) {
  for (const change of forward ? entry.changes : [...entry.changes].reverse()) {
    if (!Array.isArray(change.path) || !change.path.length || change.path.length > 64) conflict();
    const expected = forward ? change.before : change.after, replacement = forward ? change.after : change.before;
    if (change.kind === "splice") {
      const target = change.path.reduce<unknown>((value, key) => child(value, key), next);
      if (!Array.isArray(target) || !Array.isArray(expected) || !Array.isArray(replacement) || !Number.isInteger(change.index) ||
          change.index < 0 || target.length !== change.index + expected.length || !equal(target.slice(change.index), expected)) conflict();
      // Only the tail changes length; earlier elements have their own reversible changes.
      target.splice(change.index, expected.length);
      for (const value of replacement) target.push(clone(value));
    } else if (change.kind === "replace") {
      const parent = change.path.slice(0, -1).reduce<unknown>((value, key) => child(value, key), next);
      const key = change.path[change.path.length - 1];
      if (!equal(child(parent, key, true), expected) || expected === undefined && replacement === undefined) conflict();
      if (Array.isArray(parent)) {
        if (replacement === undefined) conflict();
        parent[key as number] = clone(replacement);
      } else {
        const target = parent as Record<string, unknown>;
        if (replacement === undefined) delete target[key];
        else target[key] = clone(replacement);
      }
    } else conflict();
  }
}

/** Visit only committed ancestors, without undoing a gesture or allocating a song per revision. */
export function* previousScoreVocals(history: ClipHistory | undefined, laneId: string, patternId: string) {
  if (!history?.basis) return;
  const model = clone(history.basis);
  for (let i = history.cursor - 1; i >= 0; i--) {
    applyChanges(model, history.entries[i], false);
    const pattern = model.lanes.find(l => l.id === laneId)?.definitions.find(d => d.id === patternId);
    if (pattern?.kind !== "pattern" || pattern.source !== "score") return;
    // The next reverse delta mutates this private copy. Never expose mutable history to the editor.
    if (pattern.payload.vocals) yield clone(pattern.payload.vocals);
  }
}

export function recordClipEdit(history: ClipHistory, before: ClipArrangement, after: ClipArrangement, label: string, timings: LaneTiming = {}, deviceChange?: LaneDeviceChange): ClipHistory {
  // Also handles a pre-upgrade history still held by a live development browser.
  const current = history.version === 2 ? history : readClipHistory(history, before, timings);
  const entries = current.entries.length && !equal(current.basis, before) ? [] : current.entries.slice(0, current.cursor);
  entries.push({ label, ...(deviceChange && { deviceChange: clone(deviceChange) }), changes: changesBetween(before, after) });
  return { version: 2, cursor: Math.min(entries.length, 25), basis: clone(after), entries: entries.slice(-25) };
}

/** Current in-memory histories are already validated; migrate old live state at either write boundary. */
export function clipHistoryForPersistence(value: ClipHistory | undefined, model: ClipArrangement, timings: LaneTiming): ClipHistory {
  return value?.version === 2 ? clone(value) : readClipHistory(value, model, timings);
}

export function replayClipEdit(history: ClipHistory, model: ClipArrangement, forward: boolean, timings: LaneTiming = {}): { model: ClipArrangement; history: ClipHistory } {
  if (history.version !== 2) history = readClipHistory(history, model, timings);
  const entry = history.entries[forward ? history.cursor : history.cursor - 1];
  if (!entry) return { model, history };
  if (!equal(model, history.basis)) conflict();
  const next = applyEntry(model, entry, forward);
  return { model: next, history: { ...history, basis: clone(next), cursor: history.cursor + (forward ? 1 : -1) } };
}

/** Validate both sides of the cursor, including every transition, before accepting optional metadata. */
export function readClipHistory(value: unknown, model: ClipArrangement, timings: LaneTiming, sequencer?: SequencerState,
  normalizeDevice?: (change: LaneDeviceChange) => LaneDeviceChange["device"],
  validateRack?: (rack: import("./instrumentDeletion").DeletedRack, ownerId: string) => void): ClipHistory {
  try {
    if (!object(value) || value.version !== 1 && value.version !== 2 || !Array.isArray(value.entries) || value.entries.length > 25 ||
        !Number.isInteger(value.cursor) || Number(value.cursor) < 0 || Number(value.cursor) > value.entries.length) {
      if (singerHistory(value)) conflict();
      return emptyClipHistory();
    }
    if (!value.entries.length) return emptyClipHistory();
    const validate = (snapshot: ClipArrangement, expected = model.lanes, deviceTimings = timings) => {
      validateArrangement(snapshot, deviceTimings);
      if (snapshot.lanes.length !== expected.length || snapshot.lanes.some(lane => !expected.some(current => current.id === lane.id && current.source === lane.source))) conflict();
    };
    const cursor = Number(value.cursor);
    let history: ClipHistory;
    if (value.version === 1) {
      const legacy = value.entries as { label: string; before: ClipArrangement; after: ClipArrangement }[];
      for (const [index, entry] of legacy.entries()) {
        validate(entry.before); validate(entry.after);
        if (index && !equal(legacy[index - 1].after, entry.before)) conflict();
      }
      if (!equal(model, cursor ? legacy[cursor - 1].after : legacy[0].before)) conflict();
      history = { version: 2, cursor, basis: clone(model), entries: legacy.map(entry => ({ label: entry.label, changes: changesBetween(entry.before, entry.after) })) };
    } else {
      history = clone(value) as unknown as ClipHistory;
      if (!equal(history.basis, model)) conflict();
    }
    for (const entry of history.entries) {
      if (entry.material) {
        const { racks, devices, presets } = entry.material;
        if (entry.instrumentDeletion || entry.deviceChange || !Array.isArray(racks) || racks.length > 64 ||
          !Array.isArray(devices) || devices.length > 128 || !Array.isArray(presets)) conflict();
        for (const rack of racks) validateRack?.(rack, rack.ownerId);
        for (const d of devices) {
          if (d.action !== "add") conflict();
          if (normalizeDevice) d.device = normalizeDevice(d);
        }
      }
      for (const route of [entry.previousChannel, entry.nextChannel]) {
        if (route !== undefined && (!route || typeof route.laneId !== "string" || !Number.isInteger(route.channel) ||
            route.channel < 1 || route.channel > 16)) conflict();
      }
      const group = entry.instrumentDeletion;
      if (group && (entry.deviceChange || typeof group.ownerId !== "string" || !group.ownerId ||
          !Array.isArray(group.devices) || group.devices.length > 72 || (!group.rack && !group.devices.length) ||
          new Set(group.devices.map(d => d.device.id)).size !== group.devices.length)) conflict();
      if (group?.rack) validateRack?.(group.rack, group.ownerId);
      for (const change of group?.devices ?? []) {
        if (normalizeDevice) {
          const device = normalizeDevice(change);
          if (device.id !== change.device.id) conflict();
          change.device = device;
        }
      }
      if (entry.deviceChange && normalizeDevice) {
        const device = normalizeDevice(entry.deviceChange);
        if (device.id !== entry.deviceChange.device.id) conflict();
        entry.deviceChange.device = device;
      }
      if (typeof entry.label !== "string" || entry.label.length > 256 || !Array.isArray(entry.changes)) conflict();
    }
    validate(model);
    for (const forward of [false, true]) {
      let snapshot = model, devices = sequencer;
      for (let i = forward ? cursor : cursor - 1; i >= 0 && i < history.entries.length; i += forward ? 1 : -1) {
        const entry = history.entries[i], next = applyEntry(snapshot, entry, forward);
        let expected = snapshot.lanes;
        if (entry.material) {
          if (!devices) conflict();
          devices = materialDevices(devices, entry.material, forward);
          for (const d of entry.material.devices) {
            const lane = (forward ? next : snapshot).lanes.find(l => l.id === d.device.id && l.source === d.source);
            if (!lane) conflict();
            expected = forward ? [...expected, lane] : expected.filter(l => l.id !== lane.id);
          }
        }
        if (entry.instrumentDeletion) {
          if (!devices) conflict();
          const { devices: changes } = entry.instrumentDeletion;
          devices = applyDeletedDevices(devices, changes, forward);
          for (const change of changes) {
            const lane = (forward ? snapshot : next).lanes.find(l => l.id === change.device.id && l.source === change.source);
            if (!lane || lane.instrumentId && lane.instrumentId !== entry.instrumentDeletion.ownerId) conflict();
            if (change.source === "controller" &&
                (change.device.automationTarget?.instrumentId ?? lane.instrumentId) !== entry.instrumentDeletion.ownerId) conflict();
            expected = forward ? expected.filter(l => l.id !== lane.id) : [...expected, lane];
          }
        }
        if (entry.deviceChange) {
          const change = entry.deviceChange;
          if (!devices) conflict();
          devices = applyLaneDevice(devices, change, forward);
          const adding = (change.action === "add") === forward;
          const owner = (adding ? next : snapshot).lanes.find(l => l.id === change.device.id && l.source === change.source);
          if (!owner || Math.max(snapshot.version, next.version) < (change.source === "arpeggiator" ? 11 : 7)) conflict();
          expected = adding ? [...expected, owner] : expected.filter(l => l.id !== owner.id);
        }
        validate(next, expected, devices ? arrangementTimings(devices) : timings);
        snapshot = next;
      }
    }
    return history;
  } catch (error) {
    if (singerHistory(value)) throw error;
    return emptyClipHistory();
  }
}

function materialDevices(state: SequencerState, edit: NonNullable<ClipHistoryEntry["material"]>, forward: boolean) {
  const ids = new Set(edit.devices.map(d => d.device.id));
  if (!forward && state.tracks.some(t => t.syncToTrackId && ids.has(t.syncToTrackId) && !ids.has(t.id))) conflict();
  for (const d of forward ? edit.devices : [...edit.devices].reverse()) {
    if (forward && d.source === "arpeggiator" && state.arpeggiators.some(a => a.inputChannel === d.device.inputChannel)) conflict();
    state = applyLaneDevice(state, d, forward);
  }
  const presets = new Set(edit.presets.map(p => p.id));
  return { ...state, arpeggiatorPresets: forward ? [...state.arpeggiatorPresets, ...clone(edit.presets)] :
    state.arpeggiatorPresets.filter(p => !presets.has(p.id)) };
}

export function requiresStoppedEngine(entry?: ClipHistoryEntry) {
  if (!entry) return false;
  if (entry.material || entry.deviceChange || entry.instrumentDeletion || entry.changes.some(c => c.path[0] === "hiddenInstrumentIds")) return true;
  const lanes = entry.changes.filter(change => change.path[0] === "lanes");
  return lanes.length > 0 && lanes.some(change => change.path.length === 3 && ["instrumentId", "arpeggiatorId", "targetInstrumentId"].includes(String(change.path[2])));
}

/** Apply the arranger and its affected device in the same store update. */
export function replayArrangement(state: SequencerState, forward: boolean, running: boolean, bindings: SequencerInstrumentBinding[]) {
  const model = state.clipArrangement!, history = state.clipHistory ?? emptyClipHistory();
  const entry = history.entries[forward ? history.cursor : history.cursor - 1];
  const change = entry?.deviceChange;
  if (running && requiresStoppedEngine(entry)) throw Error("Stop the engine before changing instrument lanes.");
  const next = replayClipEdit(history, model, forward, arrangementTimings(state));
  if (next.model === model) return state;
  let devices = change ? applyLaneDevice(state, change, forward) : state;
  if (entry?.material) devices = materialDevices(devices, entry.material, forward);
  if (entry?.instrumentDeletion) devices = applyDeletedDevices(devices, entry.instrumentDeletion.devices, forward);
  const route = forward ? entry?.nextChannel : entry?.previousChannel;
  if (route) {
    const lane = next.model.lanes.find(l => l.id === route.laneId);
    if (lane && !lane.instrumentId && !lane.arpeggiatorId && (lane.source === "sequencer" || lane.source === "score" || lane.source === "drummer")) {
      const key = sourceKeys[lane.source];
      devices = { ...devices, [key]: devices[key].map(t => t.id === lane.id ? { ...t, midiChannel: route.channel } : t) };
    }
  }
  if (change?.source === "arpeggiator" && (change.action === "add") === forward &&
      (bindings.some(b => b.midiChannel === change.device.inputChannel) ||
        state.arpeggiators.some(a => a.inputChannel === change.device.inputChannel)))
    throw Error("The ARP input channel is already assigned.");
  if (change && (change.action === "add") !== forward) {
    // A device can be renamed or edited between setup and Undo. Keep the latest settings for Redo.
    const current = state[sourceKeys[change.source]].find(t => t.id === change.device.id)!;
    next.history.entries = next.history.entries.map(e => e === entry ? { ...e, deviceChange: {
      ...change, device: clone(current), syncIds: state.tracks.filter(t => t.syncToTrackId === current.id).map(t => t.id)
    } as LaneDeviceChange } : e);
  }
  validateArrangement(next.model, arrangementTimings(devices));
  return alignInstrumentLaneChannels({ ...devices, clipArrangement: next.model, clipHistory: next.history }, bindings);
}

/** Apply a routing migration to every historical snapshot without inserting a user gesture. */
export function mapClipHistory(history: ClipHistory | undefined, before: ClipArrangement, map: (model: ClipArrangement) => ClipArrangement) {
  if (!history?.entries.length || !equal(history.basis, before)) return emptyClipHistory();
  const snapshots: ClipArrangement[] = [];
  snapshots[history.cursor] = before;
  for (let i = history.cursor - 1; i >= 0; i--) snapshots[i] = applyEntry(snapshots[i + 1], history.entries[i], false);
  for (let i = history.cursor; i < history.entries.length; i++) snapshots[i + 1] = applyEntry(snapshots[i], history.entries[i], true);
  const mapped = snapshots.map(map);
  return { ...history, basis: mapped[history.cursor], entries: history.entries.map((entry, i) => ({
    ...entry, changes: changesBetween(mapped[i], mapped[i + 1])
  })) };
}
