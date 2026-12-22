import type { MixerState, SequencerInstrumentBinding, SequencerState } from "../types";
import type { LaneDeviceChange } from "../lib/clipArranger/instrumentLanes";
import { singerHistory } from "../lib/singer";
import { usesEffectMidi } from "../lib/effectMidi";
import { hasMixerMidi } from "../lib/audioRouting";
import { hasSampleMaps } from "../lib/samplePlayer";

// Index by clip version, with slot zero reserved for an ordinary non-clip workspace.
const performanceVersions = [22, 23, 24, 25, 26, 28, 30, 31, 32, 33, 34, 35, 36, 41, 42, 43, 44] as const;
const recoveryVersions = [4, 5, 6, 7, 8, 10, 12, 13, 14, 15, 16, 17, 18, 23, 24, 25, 26] as const;

function gateTrack(track: SequencerState["controllerSequencers"][number]) {
  return track.controllerMode === "gate" || track.gatePercent !== undefined ||
    track.pads?.some(pad => pad.gateSteps !== undefined);
}

function hasExpression(obj: unknown): boolean {
  if (!obj || typeof obj !== "object") return false;
  if (Array.isArray(obj)) return obj.some(hasExpression);
  const row = obj as Record<string, unknown>;
  return "expressionOverrides" in row || (Array.isArray(row.path) && row.path.includes("expressionOverrides")) ||
    Object.entries(row).some(([k,v]) => !["steps","notes","keypoints","words","expression","singerTakes","patch"].includes(k) && hasExpression(v));
}

function hasMembers(obj:unknown):boolean{
  if(!obj || typeof obj!=="object")return false;
  if(Array.isArray(obj))return obj.some(hasMembers);
  const row=obj as Record<string,unknown>;
  return ("lineupId" in row && (("edits" in row && row.version===2) || (Array.isArray(row.parts)&&row.parts.length===1))) ||
    "memberOrder" in row || (row.kind==="member" && "memberId" in row) ||
    (Array.isArray(row.path)&&row.path.includes("harmonyEdits")&&row.path.includes("version")) ||
    Object.entries(row).some(([k,v])=>!["steps","notes","keypoints","words","expression","singerTakes","patch"].includes(k)&&hasMembers(v));
}
function hasEdits(obj:unknown):boolean{
  if(!obj || typeof obj!=="object") return false;
  if(Array.isArray(obj))return obj.some(hasEdits);
  const row=obj as Record<string,unknown>;
  return "harmonyEdits" in row || ("lineupId" in row && "parts" in row) ||
    (Array.isArray(row.path) && row.path.includes("harmonyEdits")) ||
    Object.entries(row).some(([k,v])=>!["steps","notes","keypoints","words","expression","singerTakes"].includes(k)&&hasEdits(v));
}
export function authoredFormatVersions(sequencer: SequencerState, instruments: Partial<SequencerInstrumentBinding>[], mixer?: MixerState, history?: unknown) {
  const mixerMidi = { performance: 38, recovery: 20 } as const;
  let editable=hasEdits(history);
  let members=hasMembers(history);
  let expression=hasExpression(history);
  let singer = singerHistory(history) || sequencer.singerTakes !== undefined || instruments.some(b => b.singer !== undefined) ||
    sequencer.scoreTracks?.some(t => t.pads.some(p => p.vocals !== undefined));
  let effects = instruments.some(usesEffectMidi);
  let mapped = hasMixerMidi(mixer);
  let skipReset = sequencer.controllerSequencers.some(track => track.noStartupReset);
  let gate = sequencer.controllerSequencers.some(gateTrack);
  let clip: number = sequencer.clipArrangement?.version ?? 0;
  for (const entry of sequencer.clipHistory?.entries ?? []) {
    expression ||= hasExpression(entry.deviceChange)||hasExpression(entry.instrumentDeletion)||hasExpression(entry.material);
    members ||= hasMembers(entry.deviceChange)||hasMembers(entry.instrumentDeletion)||hasMembers(entry.material);
    editable ||= hasEdits(entry.deviceChange)||hasEdits(entry.instrumentDeletion)||hasEdits(entry.material);
    singer ||= singerHistory(entry.deviceChange) || singerHistory(entry.instrumentDeletion) || singerHistory(entry.material);
    effects ||= !!entry.instrumentDeletion?.rack?.bindings?.some(item => usesEffectMidi(item.binding)) ||
      !!entry.material?.racks.some(rack => rack.bindings?.some(item => usesEffectMidi(item.binding)));
    mapped ||= hasMixerMidi(entry.instrumentDeletion?.rack?.mixer) ||
      !!entry.material?.racks.some(rack => hasMixerMidi(rack.mixer));
    const inspect = (change?: LaneDeviceChange) => {
      if (change?.source !== "controller") return;
      gate ||= gateTrack(change.device);
      skipReset ||= !!change.device.noStartupReset;
    };
    inspect(entry.deviceChange);
    entry.instrumentDeletion?.devices.forEach(inspect);
    entry.material?.devices.forEach(inspect);
    if (entry.deviceChange || entry.material) clip = Math.max(clip, 7);
    // Older in-memory v1 histories contain whole snapshots until first save.
    const changes = entry.changes;
    if (!changes) {
      const legacy = entry as { before?: { version: number }; after?: { version: number } };
      expression ||= hasExpression(legacy.before)||hasExpression(legacy.after);
      members ||= hasMembers(legacy.before)||hasMembers(legacy.after);
      editable ||= hasEdits(legacy.before)||hasEdits(legacy.after);
      singer ||= singerHistory(legacy.before) || singerHistory(legacy.after);
      clip = Math.max(clip, legacy.before?.version ?? 0, legacy.after?.version ?? 0);
      continue;
    }
    for (const change of changes) {
      expression ||= hasExpression(change);
      members ||= hasMembers(change);
      editable ||= hasEdits(change);
      singer ||= singerHistory(change);
      if (change.path[0] === "clipGroups") clip = Math.max(clip, 8);
      if (change.path.length !== 1 || change.path[0] !== "version") continue;
      for (const value of [change.before, change.after]) {
        if (typeof value === "number" && Number.isInteger(value) && value > clip &&
            value < performanceVersions.length) clip = value;
      }
    }
  }
  if (clip>=16 || expression || sequencer.scoreTracks?.some(t=>t.pads.some(p=>p.vocals?.expressionOverrides)))
    return {performance:44,recovery:26} as const;
  if(clip>=15 || members ||
    instruments.some(b=>hasMembers(b.singer?.harmony)) ||
    sequencer.scoreTracks?.some(t=>t.pads.some(p=>p.vocals?.harmonyEdits?.version===2))) return {performance:43,recovery:25} as const;
  if(clip>=14 || instruments.some(b=>b.singer?.harmony?.version===2) ||
    sequencer.scoreTracks?.some(t=>t.pads.some(p=>p.vocals?.harmonyEdits)) ||
    editable) return {performance:42,recovery:24} as const;
  if (singer || clip === 13)
    return { performance: 41, recovery: 23 } as const;
  if (effects) return { performance: 40, recovery: 22 } as const;
  if (skipReset) return { performance: 39, recovery: 21 } as const;
  if (mapped) return mixerMidi;
  if (gate) return { performance: 37, recovery: 19 } as const;
  if (clip < 6 && instruments.some(b => b.dx7Banks)) return { performance: 29, recovery: 11 } as const;
  if (clip < 5 && hasSampleMaps(instruments)) return { performance: 27, recovery: 9 } as const;
  return { performance: performanceVersions[clip], recovery: recoveryVersions[clip] };
}

const features: Record<number, string> = {
  31: "Instrument lanes", 32: "Clip groups", 33: "Overlapping clip groups", 34: "Finite placements",
  35: "ARP routing", 36: "Content mute", 37: "Gate Mode", 38: "Mixer MIDI", 39: "No startup reset", 40: "Effect MIDI", 41: "Singer",42:"Editable Singer harmony",43:"Individual singers",44:"Singer part expression"
};

export function checkAuthoredVersion(kind: "performance" | "recovery", version: number,
  sequencer: SequencerState, mixer?: MixerState, instruments: Partial<SequencerInstrumentBinding>[] = [], history?: unknown) {
  const required = authoredFormatVersions(sequencer, instruments, mixer, history);
  const feature = features[required.performance];
  if (feature && version < required[kind]) {
    throw new Error(`${feature} requires ${kind} version ${required[kind]}.`);
  }
}

export function checkClipVersion(version: number, clip?: number) {
  if (clip && version < performanceVersions[clip]) throw new Error("This clip arrangement requires a newer performance format.");
}
