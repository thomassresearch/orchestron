import { clipButton, clipButtonClass } from "../clipArranger/buttonStyles";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import type { GuiLanguage, PerformanceVersion } from "../../types";
import { api, isApiError } from "../../api/client";
import { useAppStore } from "../../store/useAppStore";

const copy = {
  english: ["Delete version", "Descendant versions", "Delete and keep branches", "Delete with all descendants", "Cancel", "History changed. Review the branches and try again."],
  german: ["Version löschen", "Nachfolgeversionen", "Löschen und Zweige behalten", "Mit allen Nachfolgeversionen löschen", "Abbrechen", "Der Verlauf wurde geändert. Prüfe die Zweige erneut."],
  french: ["Supprimer la version", "Versions descendantes", "Supprimer et conserver les branches", "Supprimer avec toutes les descendantes", "Annuler", "L’historique a changé. Vérifiez les branches."],
  spanish: ["Eliminar versión", "Versiones descendientes", "Eliminar y conservar ramas", "Eliminar con todos los descendientes", "Cancelar", "El historial ha cambiado. Revisa las ramas."]
};

export function VersionDelete({ version, language, disabled, byParent, refresh }: {
  version: PerformanceVersion; language: GuiLanguage; disabled: boolean;
  byParent: Map<string | null, PerformanceVersion[]>; refresh: () => void;
}) {
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [remove, descendants, keep, prune, cancel, changed] = copy[language];
  function preview() {
    const ids: string[] = [];
    const queue = [...(byParent.get(version.id) ?? [])];
    while (queue.length) {
      const child = queue.pop()!;
      ids.push(child.id);
      for (const next of byParent.get(child.id) ?? []) queue.push(next);
    }
    setError("");
    setConfirm(ids);
  }
  async function apply(mode: "reroot" | "subtree") {
    if (!confirm || pending) return;
    setPending(true);
    try {
      const result = await api.deleteVersion(version.performance_id, version.id, mode, confirm);
      const state = useAppStore.getState();
      if (state.currentPerformanceId === version.performance_id) {
        // Only follow the revision transition we actually witnessed. A stale
        // working copy still needs an explicit reload or a separate clone.
        const advance = state.currentPerformanceUpdatedAt && state.currentPerformanceUpdatedAt === result.previous_updated_at;
        const removed = state.currentVersionId && result.removed.includes(state.currentVersionId);
        if (advance || removed) useAppStore.setState({
          ...(advance ? { currentPerformanceUpdatedAt: result.updated_at } : {}),
          ...(removed ? { currentVersionId: result.parent } : {})
        });
      }
      setConfirm(null);
      refresh();
    } catch (cause) {
      if (isApiError(cause) && cause.status === 409) {
        setConfirm(null);
        setError(changed);
        refresh();
      } else setError(String(cause));
    } finally { setPending(false); }
  }
  return <>
    <button type="button" aria-label={remove + " · " + version.label} title={remove} disabled={disabled || pending} onClick={preview}><Trash2 size={14} /></button>
    {confirm && <WorkspaceDialog title={remove + " · " + version.label} onClose={() => { if (!pending) setConfirm(null); }}>
      {confirm.length > 0 && <p className="text-slate-300">{descendants} · {confirm.length}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-3 border-t border-slate-700 pt-3">
        <button type="button" autoFocus className={clipButton} disabled={pending} onClick={() => setConfirm(null)}>{cancel}</button>
        <button type="button" className={clipButtonClass("remove")} disabled={disabled || pending} onClick={() => void apply("reroot")}>{confirm.length ? keep : remove}</button>
        {confirm.length > 0 && <button type="button" className={clipButtonClass("remove")} disabled={disabled || pending} onClick={() => void apply("subtree")}>{prune}</button>}
      </div>
    </WorkspaceDialog>}
    {error && <span role="alert" className="version-name-error">{error}</span>}
  </>;
}
