import { useState } from "react";
import type { GuiLanguage } from "../../types";
import { isNoteSource } from "../../lib/clipArranger/instrumentLanes";
import type { SourceKind } from "../../lib/clipArranger/model";
import { sourceKeys } from "../../lib/clipArranger/migration";
import type { TrackDestination } from "../../store/clipActions";
import { useAppStore } from "../../store/useAppStore";
import { RackAddDialog } from "../sequencer/RackAddDialog";
import { WorkspaceDialog } from "../sequencer/WorkspaceDialog";
import { arpeggiatorCopy } from "../sequencer/arpeggiatorCopy";
import { SEQUENCER_UI_COPY } from "../sequencer/sequencerUiCopy";
import { clipButton, clipButtonClass } from "./buttonStyles";
import { clipCopy } from "./copy";
import { routingCopy, useDestinations } from "./TrackDestination";

export function AddArrangeTrack({ language, add, running, selected }: {
  language: GuiLanguage; running: boolean; selected?: string; add: (kind: SourceKind, target?: TrackDestination) => void;
}) {
  const c = clipCopy(language), r = routingCopy[language];
  const [kind, setKind] = useState<SourceKind | null>(null);
  const [choice, setChoice] = useState("");
  const [browse, setBrowse] = useState(false);
  const [patch, setPatch] = useState("");
  const patchName = useAppStore(s => s.patches.find(p => p.id === patch)?.name);
  const options = useDestinations(kind ?? "sequencer");
  const defaultKey = options.find(o => o.key === "instrument:" + selected)?.key ??
    options.find(o => "instrumentId" in o.route)?.key ?? "";
  const key = choice || defaultKey;
  const target = key === "silent" ? { unassigned: true as const } : key === "new" ? { patchId: patch } : options.find(o => o.key === key)?.route;
  const close = () => { setKind(null); setChoice(""); setPatch(""); setBrowse(false); };
  const note = kind && isNoteSource(kind);
  const field = "mt-1 block w-full rounded border border-slate-600 bg-slate-900 p-2";
  return <>
    <button className={clipButtonClass("add")} aria-haspopup="dialog" onClick={() => setKind(running ? "controller" : "sequencer")}>＋ {c.newLane}…</button>
    {kind && <WorkspaceDialog title={c.newLane} onClose={close}>
      <label className="block">{r.type}
        <select className={field} value={kind} onChange={e => {
          const next = e.target.value as SourceKind;
          if (next === "drummer" && choice.startsWith("arp:")) setChoice("");
          setKind(next);
        }}>
          {(Object.keys(sourceKeys) as SourceKind[]).map(k => <option key={k} value={k} disabled={running && k !== "controller"}>{c[k === "sequencer" ? "melodic" : k]}</option>)}
        </select>
      </label>
      {note && <>
        <label className="mt-3 block">{arpeggiatorCopy(language).destination}
          <select className={field} value={key} onChange={e => setChoice(e.target.value)}>
            {!defaultKey && <option value="" disabled>{r.assign}</option>}
            {options.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
            {patch && <option value="new">＋ {patchName}</option>}
            <option value="silent">{r.silent}</option>
          </select>
        </label>
        <button className="mt-2 text-emerald-300" disabled={running} onClick={() => setBrowse(true)}>＋ {SEQUENCER_UI_COPY[language].addInstrument}…</button>
      </>}
      {running && <p className="mt-2 text-amber-200">{r.stop}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button className={clipButton} onClick={close}>{c.cancel}</button>
        <button className={clipButtonClass("add")} disabled={!!note && !target || running && kind !== "controller"}
          onClick={() => { close(); add(kind, note ? target : undefined); }}>{c.newLane}</button>
      </div>
      {browse && <RackAddDialog language={language} playableOnly onClose={() => setBrowse(false)} onAdd={id => { setPatch(id); setChoice("new"); }} />}
    </WorkspaceDialog>}
  </>;
}

export function LegacyAddTrack({ language, add }: { language: GuiLanguage; add: (kind: SourceKind) => void }) {
  const c = clipCopy(language);
  return <label className="text-xs text-slate-400">{c.newLane} <select className={clipButtonClass("add")} value="" onChange={e => add(e.target.value as SourceKind)}>
    <option value="">＋</option>{(Object.keys(sourceKeys) as SourceKind[]).map(kind => <option key={kind} value={kind}>{c[kind === "sequencer" ? "melodic" : kind]}</option>)}
  </select></label>;
}
