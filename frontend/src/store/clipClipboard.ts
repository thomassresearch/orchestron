import { create } from "zustand";
import type { captureClips } from "../lib/clipArranger/clipboard";
import { useAppStore } from "./useAppStore";

type ClipboardEntry = {
  content: ReturnType<typeof captureClips>;
  checkpoint?: string;
  generation: number;
  section: boolean;
};

export const useClipClipboard = create<{ entry: ClipboardEntry | null; linked: boolean; mapping: Map<string, string> }>(() => ({ entry: null, linked: true, mapping: new Map() }));

export function setClipClipboard(content: ClipboardEntry["content"], options: { checkpoint?: string; section?: boolean } = {}) {
  useClipClipboard.setState({ linked: true, mapping: new Map(), entry: { content, checkpoint: options.checkpoint, section: !!options.section,
    generation: useAppStore.getState().performanceWorkspaceGeneration } });
}

useAppStore.subscribe((state, previous) => {
  const entry = useClipClipboard.getState().entry;
  if (!entry) return;
  const replaced = state.performanceWorkspaceGeneration !== previous.performanceWorkspaceGeneration;
  const projectChanged = previous.currentPerformanceId !== state.currentPerformanceId;
  const leftProject = projectChanged && previous.currentPerformanceId !== null;
  const keepAcrossLoad = !entry.section && state.currentPerformanceId !== null && !projectChanged;
  if (leftProject || (replaced && !keepAcrossLoad)) {
    useClipClipboard.setState({ entry: null });
  }
});
