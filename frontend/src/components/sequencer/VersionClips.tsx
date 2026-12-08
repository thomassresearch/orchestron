import { useEffect, useState } from "react";
import { SongMaterials, freezeCapture, type LibraryAction } from "../clipArranger/SongMaterials";
import { materialCopy } from "../clipArranger/materialCopy";
import { useAppStore } from "../../store/useAppStore";
import { normalizePersistedSequencerInstruments } from "../../store/appStoreModel";
import { emptyAudioGraph, emptyMixer } from "../../lib/audioRouting";
import { request, api } from "../../api/client";
import { captureClips, selectedClipSection } from "../../lib/clipArranger/clipboard";
import { migrateClipArrangement, sourceKeys } from "../../lib/clipArranger/migration";
import { clipWindows, QUARTER_TICKS, type ClipArrangement } from "../../lib/clipArranger/model";
import { clipDisplayName } from "../../lib/clipArranger/operations";
import { migrateSequencerTiming } from "../../lib/sequencerTimingMigration";
import { normalizeSequencerState } from "../../store/appStoreModel";
import { setClipClipboard } from "../../store/clipClipboard";
import type { GuiLanguage, PerformanceVersion, SequencerState, SequencerConfigSnapshot } from "../../types";
import { clipboardCopy } from "../clipArranger/clipboardCopy";
import { clipCopy } from "../clipArranger/copy";

export function VersionClips({ version, language, loading, close }: {
  version: PerformanceVersion; language: GuiLanguage; loading: string; close: () => void;
}) {
  const [action,setAction]=useState<LibraryAction>();
  const t = clipboardCopy[language];
  const [source, setSource] = useState<{ state: SequencerState; model: ClipArrangement | null }>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(new Set<string>());
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let active = true;
    api.versionClips(version.performance_id, version.id).then(raw => {
      if (!active) return;
      const snapshot = migrateSequencerTiming(raw) as Pick<SequencerConfigSnapshot, "sequencer">;
      const state = normalizeSequencerState(snapshot.sequencer);
      const model = state.clipArrangement ?? migrateClipArrangement(state).model;
      setSource({ state, model });
    }).catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [version.performance_id, version.id]);
  function toggleClips(ids: string[], checked: boolean) {
    setSelected(previous => {
      const next = new Set(previous);
      for (const id of ids) {
        if (checked) next.add(id); else next.delete(id);
      }
      return next;
    });
    setCopied(false);
  }
  const starts = new Map<string, number>();
  if (source?.model?.clipGroups?.length) {
    for (const lane of source.model.lanes) {
      for (const clip of lane.clips) starts.set(clip.id, clip.start);
    }
  }
  return <section className="version-clips" aria-label={t.browse}>
    <header><strong>{t.browse} · {version.label}</strong><button type="button" onClick={close}>{t.close}</button></header>
    {error && <p role="alert">{error}</p>}
    {!error && !source && <p role="status">{loading}</p>}
    {source && <>{!source.model?.lanes.some(l => l.clips.length) ? <p>{t.empty}</p> :
      <div className="version-clip-list">
        {!!source.model.clipGroups?.length && <fieldset>
          <legend>{t.groups}</legend>
          {source.model.clipGroups.map(group => {
            const count = group.memberIds.filter(id => selected.has(id)).length;
            const start = group.memberIds.reduce((min, id) => Math.min(min, starts.get(id)!), Infinity);
            return <label key={group.id}>
              <input type="checkbox" checked={count === group.memberIds.length}
                ref={el => { if (el) el.indeterminate = count > 0 && count < group.memberIds.length; }}
                onChange={e => toggleClips(group.memberIds, e.target.checked)} />
              {group.label} <small>{start / QUARTER_TICKS} · {clipCopy(language).beats}</small>
            </label>;
          })}
        </fieldset>}
        {source.model.lanes.filter(l => l.clips.length).map(lane => <fieldset key={lane.id}>
        <legend>{source.state[sourceKeys[lane.source]].find(track => track.id === lane.id)?.name}</legend>
        {clipWindows(lane).map(({ clip }) => <label key={clip.id}>
          <input type="checkbox" checked={selected.has(clip.id)} onChange={e => toggleClips([clip.id], e.target.checked)} />
          {clipDisplayName(lane, clip)} <small>{clip.start / QUARTER_TICKS} · {clipCopy(language).beats}</small>
        </label>)}
      </fieldset>)}</div>}
      <footer>
      {action&&<SongMaterials action={action} clear={()=>setAction(undefined)} language={language} position={0}/>}
      <button type="button" disabled={!selected.size} onClick={async()=>{
        try {
          const model=source.model!,content=captureClips(model,source.state,selectedClipSection(model,selected));
          const raw=await request<SequencerConfigSnapshot>(`/performances/${version.performance_id}/versions/${version.id}/clips?material=true`);
          const state={...useAppStore.getState(),sequencer:source.state,performanceName:version.label,
            sequencerInstruments:normalizePersistedSequencerInstruments(raw.instruments,[],null,raw.sampleAssets),
            audioGraph:raw.audioGraph??emptyAudioGraph(),mixer:raw.mixer??emptyMixer(),routingLayout:{},dx7BankEdits:{}};
          setAction({capture:freezeCapture(state,model,content,undefined,version.id)});
        }catch(e){setError(String(e))}
      }}>{materialCopy[language].add}</button>
      <button type="button" disabled={!selected.size} onClick={() => {
        try {
          const section = selectedClipSection(source.model!, selected);
          setClipClipboard(captureClips(source.model!, source.state, section), { checkpoint: version.label });
          setError(""); setCopied(true);
        } catch (cause) { setError(String(cause)); }
      }}>{t.copy} ({selected.size})</button>{copied && <span role="status">{t.copied}</span>}</footer>
    </>}
  </section>;
}
