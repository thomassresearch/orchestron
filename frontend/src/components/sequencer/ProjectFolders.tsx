import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { performanceSaveFolder } from "../../lib/patchCatalog";
import { useAppStore } from "../../store/useAppStore";

const copy = {
  english: { save: "Save folder", browse: "Load folder", root: "Library root", newFolder: "New folder", path: "Folder path", create: "Create", empty: "No performances in this folder", move: "Save Performance will move this project and its history here." },
  german: { save: "Speicherordner", browse: "Ladeordner", root: "Bibliothek", newFolder: "Neuer Ordner", path: "Ordnerpfad", create: "Erstellen", empty: "Keine Performances in diesem Ordner", move: "Performance speichern verschiebt das Projekt mit allen Versionen hierher." },
  french: { save: "Dossier de sauvegarde", browse: "Dossier à parcourir", root: "Racine de la bibliothèque", newFolder: "Nouveau dossier", path: "Chemin du dossier", create: "Créer", empty: "Aucune performance dans ce dossier", move: "Enregistrer performance déplacera le projet et son historique dans ce dossier." },
  spanish: { save: "Carpeta de guardado", browse: "Carpeta de carga", root: "Raíz de la biblioteca", newFolder: "Nueva carpeta", path: "Ruta de la carpeta", create: "Crear", empty: "No hay interpretaciones en esta carpeta", move: "Guardar performance moverá el proyecto y su historial a esta carpeta." }
};

export function ProjectFolders({ loadLabel, currentLabel, running, load }: {
  loadLabel: string; currentLabel: string; running: boolean; load: (id: string) => void;
}) {
  const language = useAppStore(s => s.guiLanguage);
  const catalog = useAppStore(s => s.performances);
  const busy = useAppStore(s => s.loading);
  const id = useAppStore(s => s.currentPerformanceId);
  const savedFolder = catalog.find(p => p.id === id)?.folder ?? "";
  const destination = useAppStore(performanceSaveFolder);
  const [browse, setBrowse] = useState<string | null>(null);
  const [folders, setFolders] = useState<string[]>([]);
  const [path, setPath] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const text = copy[language];
  const loadFolder = browse ?? savedFolder;
  const matches = catalog.filter(p => (p.folder ?? "") === loadFolder);
  const options = [...new Set(["", ...folders, ...catalog.map(p => p.folder ?? ""), destination])].sort()
    .map(folder => <option key={folder} value={folder}>{folder || text.root}</option>);
  useEffect(() => {
    let active = true;
    api.listProjectFolders().then(result => { if (active) setFolders(result); },
      cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, []);
  const setDestination = (folder: string) => useAppStore.setState({ pendingPerformanceFolder: folder });
  return <div className="project-folders">
    <div className="folder-destination" onClick={e => e.stopPropagation()} onChange={e => e.stopPropagation()}>
      <label>{text.save}<select aria-label={text.save} value={destination} disabled={busy || creating}
        onChange={e => setDestination(e.target.value)}>{options}</select></label>
      <button type="button" aria-expanded={path !== null} disabled={busy || creating}
        onClick={() => setPath(path === null ? (destination ? destination + "/" : "") : null)}>{text.newFolder}</button>
    </div>
    <label>{text.browse}<select aria-label={text.browse} value={loadFolder} onChange={e => { e.stopPropagation(); setBrowse(e.target.value); }}>{options}</select></label>
    <label>{loadLabel}<select aria-label={loadLabel} value={matches.find(p => p.id === id)?.id ?? ""} disabled={busy || running || !matches.length}
      onChange={e => { if (e.target.value) load(e.target.value); }}>
      <option value="">{matches.length ? currentLabel : text.empty}</option>
      {matches.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    {path !== null && <form onClick={e => e.stopPropagation()} onSubmit={async e => {
      e.preventDefault();
      if (creating || !path.trim()) return;
      const generation = useAppStore.getState().performanceWorkspaceGeneration;
      setCreating(true);
      try {
        const name = path.trim().normalize("NFC");
        setFolders(await api.createProjectFolder(name));
        if (useAppStore.getState().performanceWorkspaceGeneration === generation &&
            useAppStore.getState().currentPerformanceId === id) setDestination(name);
        setPath(null);
        setError("");
      } catch (cause) { setError(String(cause)); }
      finally { setCreating(false); }
    }}>
      <label>{text.path}<input autoFocus value={path} placeholder="Live/November" maxLength={512}
        disabled={creating} onChange={e => setPath(e.target.value)} /></label>
      <button disabled={creating || !path.trim()}>{text.create}</button>
    </form>}
    {id && destination !== savedFolder && <p>{text.move}</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
