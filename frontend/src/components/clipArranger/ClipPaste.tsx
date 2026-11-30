import { useState } from "react";
import { pasteCapturedClips, TransferError } from "../../lib/clipArranger/clipboard";
import { sourceKeys } from "../../lib/clipArranger/migration";
import { QUARTER_TICKS, type ClipArrangement } from "../../lib/clipArranger/model";
import { stageClipWindowEdit } from "../../store/arrangementEdits";
import { useClipClipboard } from "../../store/clipClipboard";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage, SequencerState } from "../../types";
import { usePerformanceEditorState } from "../sequencer/PerformanceEditorState";
import { clipButtonClass } from "./buttonStyles";
import { clipboardCopy } from "./clipboardCopy";
import { clipCopy } from "./copy";

export function ClipPaste({ model, sequencer, language }: { model: ClipArrangement; sequencer: SequencerState; language: GuiLanguage }) {
  const entry = useClipClipboard(s => s.entry);
  const generation = useAppStore(s => s.performanceWorkspaceGeneration);
  const [at, setAt] = usePerformanceEditorState("arranger", "sectionPasteAt", 0);
  const [linked, setLinked] = useState(true);
  const [mapping, setMapping] = useState(new Map<string, string>());
  const [error, setError] = useState("");
  const [previous, setPrevious] = useState(entry);
  if (entry !== previous) {
    setPrevious(entry); setMapping(new Map()); setLinked(true); setError("");
  }
  if (!entry) return null;
  const local = !entry.checkpoint && entry.generation === generation;
  const c = clipCopy(language), t = clipboardCopy[language];
  const targetId = (id: string) => mapping.get(id) ?? id;
  const missing = entry.content.lanes.some(l => !model.lanes.some(d => d.id === targetId(l.id) && d.source === l.source));
  const paste = (mode: "place" | "insert" | "overwrite") => {
    try {
      stageClipWindowEdit(base => ({ model: pasteCapturedClips(base, sequencer, entry.content, at * QUARTER_TICKS, mode, local && linked, mapping) }));
      setError("");
    } catch (cause) {
      setError(cause instanceof TransferError ? `${cause.track} · ${t[cause.issue]}` : cause instanceof Error ? cause.message : String(cause));
    }
  };
  return <div className="clip-paste mt-2 flex flex-wrap items-center gap-2 border-t border-slate-700 pt-2 text-xs text-slate-300">
    <strong>{entry.checkpoint ?? (entry.section ? c.copySection : t.copy)}</strong>
    <label>{c.pasteAt} <input className="w-20 rounded border border-slate-600 bg-slate-950 px-2 py-1" type="number" min={0} step={.25} value={at}
      onChange={e => setAt(Number(e.target.value))} /></label>
    {!entry.section && <button className={clipButtonClass("add")} onClick={() => paste("place")}>{t.paste}</button>}
    <button className={clipButtonClass("add")} onClick={() => paste("insert")}>{c.pasteInsert}</button>
    <button className={clipButtonClass("edit")} onClick={() => paste("overwrite")}>{c.pasteOverwrite}</button>
    {local ? <label><input type="checkbox" checked={linked} onChange={e => setLinked(e.target.checked)} /> {t.linked}</label> : <span>{t.independent}</span>}
    <details className="relative"><summary>{t.target}{missing && " ⚠"}</summary>
      <div className="max-h-36 overflow-y-auto">{entry.content.lanes.map(lane => <label key={lane.id} className="flex items-center gap-2 py-1">
        {lane.context.name} <select className="bg-slate-900" value={model.lanes.some(l => l.id === targetId(lane.id) && l.source === lane.source) ? targetId(lane.id) : ""}
          onChange={e => setMapping(new Map(mapping).set(lane.id, e.target.value))}>
          <option value="">{t.choose}</option>
          {model.lanes.filter(l => l.source === lane.source).map(l => <option key={l.id} value={l.id}>
            {sequencer[sourceKeys[l.source]].find(track => track.id === l.id)?.name ?? l.id}</option>)}
        </select></label>)}</div>
    </details>
    <button aria-label={t.close} className="px-1" onClick={() => useClipClipboard.setState({ entry: null })}>×</button>
    {error && <p role="alert" className="w-full text-rose-300">{error}</p>}
  </div>;
}
