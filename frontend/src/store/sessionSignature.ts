import type { SessionRendererRequest } from "../types";
import type { AppStore } from "./appStoreTypes";

type RendererState = Pick<AppStore, "parallelPlaybackEnabled" | "browserClockLatencySettings" | "parallelRenderBatchFrames">;
type SessionSignatureState = RendererState & Pick<AppStore, "audioGraph" | "patches" | "engineConfig" | "sequencerInstruments">;

export function sessionRendererRequest(state: RendererState): SessionRendererRequest | undefined {
  return state.parallelPlaybackEnabled ? {
    renderer_mode: "auto",
    browser_settings: state.browserClockLatencySettings,
    parallel_batch_frames: state.parallelRenderBatchFrames
  } : undefined;
}

// These store slices are immutable. Live controls replace the binding array, but do
// not change the topology, sample maps, DX7 banks, patch revisions or renderer.
const serialized = new WeakMap<object, string>();
function stable(value: object): string {
  let key = serialized.get(value);
  if (key === undefined) {
    key = JSON.stringify(value);
    serialized.set(value, key);
  }
  return key;
}

type Rack = AppStore["sequencerInstruments"];
type Catalog = AppStore["patches"];
const catalogs = new WeakMap<Catalog, Map<string, string>>();
const racks = new WeakMap<Catalog, { bindings: Rack; key: string }>();

function sameSetup(a: Rack, b: Rack): boolean {
  return a === b || a.length === b.length && a.every((item, i) => {
    const other = b[i];
    return item === other || item.id === other.id && item.patchId === other.patchId &&
      item.midiChannel === other.midiChannel && item.singer === other.singer && item.sampleMap === other.sampleMap && item.dx7Banks === other.dx7Banks;
  });
}

function rackKey({ patches, sequencerInstruments: bindings }: SessionSignatureState): string {
  const cached = racks.get(patches);
  if (cached && sameSetup(bindings, cached.bindings)) return cached.key;
  let revisions = catalogs.get(patches);
  if (!revisions) {
    revisions = new Map(patches.map(patch => [patch.id, patch.updated_at]));
    catalogs.set(patches, revisions);
  }
  const keys = bindings.filter(b => b.patchId).map(b => JSON.stringify([
    b.id, b.patchId, revisions.get(b.patchId), b.midiChannel,
    b.singer && stable(b.singer), b.dx7Banks && stable(b.dx7Banks), b.sampleMap && stable(b.sampleMap)
  ]));
  const key = keys.sort().join("\n");
  racks.set(patches, { bindings, key });
  return key;
}

export function sessionAudioSignature(state: SessionSignatureState): string {
  return [
    stable(state.audioGraph), stable(state.engineConfig),
    state.parallelPlaybackEnabled ? stable(state.browserClockLatencySettings) : "",
    state.parallelPlaybackEnabled ? state.parallelRenderBatchFrames : "",
    rackKey(state)
  ].join("\n");
}

export function sessionIsCurrent(state: AppStore): boolean {
  return state.activeSessionWorkspaceGeneration === state.performanceWorkspaceGeneration &&
    state.activeSessionAudioSignature === sessionAudioSignature(state);
}
