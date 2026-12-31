import { VersionClips } from "./VersionClips";
import { clipboardCopy } from "../clipArranger/clipboardCopy";
import { VersionDelete } from "./VersionDelete";
import { VocalTransfer, type VocalEstimate } from "../VocalTransfer";
import { useEffect, useState } from "react";
import { VersionLabelEditor } from "./VersionLabelEditor";
import { sanitizePerformanceFileBaseName } from "../../appOrchestration";
import { api } from "../../api/client";
import { useAppStore } from "../../store/useAppStore";
import type { PerformanceVersion } from "../../types";
import { GUI_LANGUAGE_OPTIONS } from "../../lib/guiLanguage";

const copy = {
  english: { archive: "Export with history", history: "History", label: "Version name", save: "Save Version", load: "Load", base: "Branch from here",
    working: "Load working copy", empty: "No versions yet.", retry: "Retry", loading: "Loading history…" },
  german: { archive: "Mit Versionsverlauf exportieren", history: "Versionsverlauf", label: "Versionsname", save: "Version speichern", load: "Laden", base: "Ausgangspunkt",
    working: "Arbeitskopie laden", empty: "Noch keine Versionen.", retry: "Erneut versuchen", loading: "Versionsverlauf wird geladen…" },
  french: { archive: "Exporter avec l’historique", history: "Historique", label: "Nom de la version", save: "Enregistrer la version", load: "Charger", base: "Point de départ",
    working: "Charger la copie de travail", empty: "Aucune version enregistrée.", retry: "Réessayer", loading: "Chargement de l’historique…" },
  spanish: { archive: "Exportar con historial", history: "Historial", label: "Nombre de la versión", save: "Guardar versión", load: "Cargar", base: "Punto de partida",
    working: "Cargar copia de trabajo", empty: "Todavía no hay versiones.", retry: "Reintentar", loading: "Cargando historial…" }
};

export function ProjectHistory({ projectId, running }: { projectId: string | null; running: boolean }) {
  const language = useAppStore(s => s.guiLanguage);
  const text = copy[language];
  const current = useAppStore(s => s.currentVersionId);
  const busy = useAppStore(s => s.loading || s.sampleUploads > 0);
  const named = useAppStore(s => !!s.performanceName.trim());
  const [browsing, setBrowsing] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [createError, setCreateError] = useState("");
  const [label, setLabel] = useState("");
  const savedName = useAppStore(s => s.performances.find(p => p.id === projectId)?.name ?? s.performanceName);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [estimate, setEstimate] = useState<VocalEstimate>();
  const [editable, setEditable] = useState(false);
  useEffect(() => { setEstimate(undefined); setEditable(false); }, [projectId]);
  async function exportArchive() {
    if (!projectId || exporting) return;
    setExporting(true);
    setExportError("");
    try {
      if (!estimate) {
        const info = await api.projectVocals(projectId);
        if (info.bytes || info.voices.length) {
          setEstimate(info);
          return;
        }
      }
      const { blob } = await api.exportProject(projectId, Boolean(estimate && editable));
      setEstimate(undefined);
      setEditable(false);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${sanitizePerformanceFileBaseName(savedName)}.orch.project.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (cause) { setExportError(String(cause)); }
    finally { setExporting(false); }
  }
  const [attempt, setAttempt] = useState(0);
  const [versions, setVersions] = useState<PerformanceVersion[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (projectId) {
      api.listVersions(projectId).then(rows => {
        if (!active) return;
        setVersions(rows);
        setError("");
        // Another editor may have removed the branch base stored in workspace recovery.
        const state = useAppStore.getState();
        if (current && state.currentVersionId === current && state.currentPerformanceId === projectId && !rows.some(v => v.id === current)) {
          useAppStore.setState({ currentVersionId: null });
        }
      }, cause => { if (active) setError(String(cause)); });
    }
    return () => { active = false; };
  }, [projectId, current, attempt]);

  const browsed = versions?.find(v => v.id === browsing && v.performance_id === projectId);
  const byParent = new Map<string | null, PerformanceVersion[]>();
  for (const version of versions ?? []) {
    const siblings = byParent.get(version.parent_id) ?? [];
    siblings.push(version);
    byParent.set(version.parent_id, siblings);
  }
  const parent = current ?? byParent.get(null)?.[0]?.id;
  const dateFormat = new Intl.DateTimeFormat(GUI_LANGUAGE_OPTIONS.find(item => item.value === language)?.lang,
    { dateStyle: "medium", timeStyle: "short" });
  const load = (versionId?: string) => {
    if (projectId) void useAppStore.getState().loadPerformance(projectId, undefined, versionId);
  };
  function branches(parentId: string | null) {
    const children = byParent.get(parentId);
    if (!children) return null;
    return <ul>{children.map(v => <li key={v.id}>
      <div className="version-row" data-base={v.id === parent || undefined}>
        <div className="version-details">
          <VersionLabelEditor version={v} language={language} editing={editing === v.id} disabled={busy}
            edit={() => setEditing(v.id)} finish={() => setEditing(id => id === v.id ? null : id)}
            onSaved={updated => {
              setVersions(rows => rows?.map(row => row.id === updated.id ? updated : row) ?? null);
              setAttempt(i => i + 1);
            }} />
          {v.id === parent && <span className="version-base">{text.base}</span>}
        </div>
        <time dateTime={v.created_at}>{dateFormat.format(new Date(v.created_at))}</time>
        <button type="button" disabled={busy || running} aria-label={`${text.load} · ${v.label}`} onClick={() => load(v.id)}>{text.load}</button>
        <button type="button" aria-label={`${clipboardCopy[language].browse} · ${v.label}`} aria-expanded={browsing === v.id} onClick={() => setBrowsing(browsing === v.id ? null : v.id)}>{clipboardCopy[language].browse}</button>
        <VersionDelete version={v} language={language} disabled={busy} byParent={byParent} refresh={() => setAttempt(i => i + 1)} />
      </div>
      {branches(v.id)}
    </li>)}</ul>;
  }
  return <section className="ws-version-history" aria-label={text.history} onClick={e => e.stopPropagation()}>
    <header><h3>{text.history}</h3>
      {projectId && <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || exporting} onClick={() => void exportArchive()}>{text.archive}</button>
        <button type="button" disabled={busy || running} onClick={() => load()}>{text.working}</button>
      </div>}
    </header>
    {estimate && <VocalTransfer estimate={estimate} language={language} editable={editable} change={setEditable} />}
    {exportError && <p role="alert">{exportError}</p>}
    {error ? <p role="alert">{error} <button type="button" onClick={() => setAttempt(i => i+1)}>{text.retry}</button></p>
      : versions?.length ? <div className="version-tree">{branches(null)}</div>
      : <p>{projectId && versions === null ? text.loading : text.empty}</p>}
    {browsed && <VersionClips key={browsed.id} version={browsed} language={language} loading={text.loading} close={() => setBrowsing(null)} />}
    <form onSubmit={async e => {
      e.preventDefault();
      setCreateError("");
      if (await useAppStore.getState().savePerformanceVersion(label)) setLabel("");
      else setCreateError(useAppStore.getState().error ?? "");
    }}>
      <label>{text.label}<input value={label} onChange={e => { setCreateError(""); setLabel(e.target.value); }} /></label>
      <button type="submit" disabled={busy || !named || !label.trim()}>{text.save}</button>
    </form>
    {createError && <p role="alert" className="version-name-error">{createError}</p>}
  </section>;
}
