import { useState } from "react";
import { api } from "../../api/client";
import { librarySaveCopy } from "../../lib/librarySaveCopy";
import { canImportPerformance, confirmReplacement, matchesReplacement } from "../../lib/clipArranger/draftResolution";
import { useAppStore } from "../../store/useAppStore";
import { ModalFrame } from "../ModalFrame";

export interface ProjectArchivePreview {
  format: "orchestron.project";
  name: string;
  versionCount: number;
}

export function isProjectArchivePreview(value: unknown): value is ProjectArchivePreview {
  return !!value && typeof value === "object" && "format" in value && value.format === "orchestron.project"
    && "name" in value && typeof value.name === "string" && value.name.trim().length > 0 && "versionCount" in value && typeof value.versionCount === "number"
    && Number.isSafeInteger(value.versionCount) && value.versionCount >= 0;
}

export interface ProjectArchiveImport {
  preview: ProjectArchivePreview;
  file: File;
  token: string;
  folders: string[];
  initialFolder: string;
}

const copy = {
  english: { title: "Import project with history", summary: (n: number) => `Saved working copy and version history (${n})`, folder: "Destination folder", root: "Library root", confirm: "Import as new project", cancel: "Cancel" },
  german: { title: "Projekt mit Versionsverlauf importieren", summary: (n: number) => `Gespeicherte Arbeitskopie und Versionsverlauf (${n})`, folder: "Zielordner", root: "Bibliothek", confirm: "Als neues Projekt importieren", cancel: "Abbrechen" },
  french: { title: "Importer le projet avec son historique", summary: (n: number) => `Copie de travail enregistrée et historique des versions (${n})`, folder: "Dossier de destination", root: "Racine de la bibliothèque", confirm: "Importer comme nouveau projet", cancel: "Annuler" },
  spanish: { title: "Importar proyecto con historial", summary: (n: number) => `Copia de trabajo guardada e historial de versiones (${n})`, folder: "Carpeta de destino", root: "Raíz de la biblioteca", confirm: "Importar como proyecto nuevo", cancel: "Cancelar" }
};

export function ProjectArchiveImportDialog({ archive, close, report }: {
  archive: ProjectArchiveImport; close: () => void; report: (message: string | null) => void;
}) {
  const text = copy[useAppStore(s => s.guiLanguage)];
  const blocked = useAppStore(s => s.loading || s.activeSessionState === "running" || s.sampleUploads > 0);
  const [folder, setFolder] = useState(archive.initialFolder);
  const [token, setToken] = useState<string | undefined>(archive.token);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    if (busy || blocked) return;
    setBusy(true);
    setError("");
    try {
      const state = useAppStore.getState();
      const confirmed = await confirmReplacement(state);
      const current = () => canImportPerformance(useAppStore.getState(), state.performanceWorkspaceGeneration);
      if (!confirmed || !current() || !matchesReplacement(useAppStore.getState(), confirmed)) return;
      setToken(undefined); // A retry after a failed commit uses the original file.
      const saved = await api.importProject(archive.file, folder, token);
      close();
      try {
        await Promise.all([state.refreshPatches(), state.refreshPerformances()]);
      } catch {
        if (current()) report(librarySaveCopy(state.guiLanguage).refresh);
        return;
      }
      if (!current()) return;
      await state.loadPerformance(saved.id, confirmed);
      report(null);
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  }
  return <ModalFrame ariaLabel={text.title} title={text.title} maxWidthClassName="max-w-md"
    onClose={() => { if (!busy) close(); }} closeOnEscape footer={<>
      <button type="button" className="rounded border border-slate-600 px-3 py-1.5" disabled={busy} onClick={close}>{text.cancel}</button>
      <button type="button" className="rounded border border-mint/60 bg-mint/15 px-3 py-1.5 text-mint disabled:opacity-50"
        disabled={busy || blocked} onClick={() => void submit()}>{text.confirm}</button>
    </>}>
    <p className="font-semibold">{archive.preview.name}</p>
    <p className="mb-4 text-sm text-slate-300">{text.summary(archive.preview.versionCount)}</p>
    <label className="grid gap-1 text-sm">{text.folder}
      <select aria-label={text.folder} className="rounded border border-slate-600 bg-slate-950 px-2 py-1.5"
        value={folder} onChange={e => setFolder(e.target.value)} disabled={busy}>
        {archive.folders.map(path => <option key={path} value={path}>{path || text.root}</option>)}
      </select>
    </label>
    {error && <p role="alert" className="mt-3 text-sm text-rose-300">{error}</p>}
  </ModalFrame>;
}
