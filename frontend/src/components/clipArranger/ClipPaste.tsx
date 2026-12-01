import { useState } from "react";
import { pasteCapturedClips, TransferError } from "../../lib/clipArranger/clipboard";
import { sourceKeys } from "../../lib/clipArranger/migration";
import { QUARTER_TICKS, type ClipArrangement } from "../../lib/clipArranger/model";
import { stageClipWindowEdit } from "../../store/arrangementEdits";
import { useClipClipboard } from "../../store/clipClipboard";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage, SequencerState } from "../../types";
import { clipButtonClass } from "./buttonStyles";
import { clipboardCopy } from "./clipboardCopy";
import { clipCopy } from "./copy";

export function ClipPaste({ model, sequencer, language, tick, onClose }: {
  model: ClipArrangement; sequencer: SequencerState; language: GuiLanguage; tick: number; onClose: () => void;
}) {
  const { entry, linked, mapping } = useClipClipboard();
  const generation = useAppStore(s => s.performanceWorkspaceGeneration);
  const [error, setError] = useState("");
  const local = entry !== null && !entry.checkpoint && entry.generation === generation;
  const c = clipCopy(language), t = clipboardCopy[language];
  const targetId = (id: string) => mapping.get(id) ?? id;
  const missing = entry?.content.lanes.some(l => !model.lanes.some(d => d.id === targetId(l.id) && d.source === l.source));
  const paste = (mode: "place" | "insert" | "overwrite") => {
    if (!entry) return;
    try {
      stageClipWindowEdit(base => ({ model: pasteCapturedClips(base, sequencer, entry.content, tick, mode, local && linked, mapping) }));
      onClose();
    } catch (cause) {
      setError(cause instanceof TransferError ? `${cause.track} · ${t[cause.issue]}` : cause instanceof Error ? cause.message : String(cause));
    }
  };
  return <div className="mt-3 grid gap-2 border-t border-slate-700 pt-2">
    {entry && <div className="flex items-center justify-between gap-3">
      <strong>{entry.checkpoint ?? t.clipboard} · {Number((entry.content.length / QUARTER_TICKS).toFixed(4))} {c.beats}</strong>
      <button aria-label={t.clear} title={t.clear} className="px-1" onClick={() => {
        useClipClipboard.setState({ entry: null }); setError("");
      }}>×</button>
    </div>}
    <div className="flex flex-wrap gap-2">
      {entry && !entry.section && <button disabled={missing} className={clipButtonClass("add")} onClick={() => paste("place")}>{t.paste}</button>}
      <button disabled={!entry || missing} className={clipButtonClass("add")} onClick={() => paste("insert")}>{c.pasteInsert}</button>
      <button disabled={!entry || missing} className={clipButtonClass("edit")} onClick={() => paste("overwrite")}>{c.pasteOverwrite}</button>
    </div>
    {entry && <>
      {local ? <label><input type="checkbox" checked={linked} onChange={e => useClipClipboard.setState({ linked: e.target.checked })} /> {t.linked}</label> : <span>{t.independent}</span>}
      <details><summary>{t.target}{missing && " ⚠"}</summary>
        <div className="max-h-36 overflow-y-auto">{entry.content.lanes.map(lane => <label key={lane.id} className="flex items-center gap-2 py-1">
          {lane.context.name} <select className="min-w-0 rounded bg-slate-800" value={model.lanes.some(l => l.id === targetId(lane.id) && l.source === lane.source) ? targetId(lane.id) : ""}
            onChange={e => useClipClipboard.setState({ mapping: new Map(mapping).set(lane.id, e.target.value) })}>
            <option value="">{t.choose}</option>
            {model.lanes.filter(l => l.source === lane.source).map(l => <option key={l.id} value={l.id}>
              {sequencer[sourceKeys[l.source]].find(track => track.id === l.id)?.name ?? l.id}</option>)}
          </select></label>)}</div>
      </details>
    </>}
    {error && <p role="alert" className="text-rose-300">{error}</p>}
  </div>;
}
