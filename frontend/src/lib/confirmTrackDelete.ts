import { useAppStore } from "../store/useAppStore";
import { vocalCopy } from "../components/sequencer/vocalCopy";
import { confirmDelete } from "./confirmDelete";

// Retain the original identity on deletion so undo can restore the exact reference.
export function confirmTrackDelete(
  id: string,
  action: string,
  name: string | undefined,
  apply: () => void,
  message?: string,
) {
  const { sequencerInstruments, guiLanguage } = useAppStore.getState();
  if (sequencerInstruments.some((b) => b.singer?.harmony?.reference?.trackId === id)) {
    message = (message ?? (name || id) + " ·") + " " + vocalCopy(guiLanguage)("deleteGuide");
  }
  confirmDelete(action, name, apply, message);
}
