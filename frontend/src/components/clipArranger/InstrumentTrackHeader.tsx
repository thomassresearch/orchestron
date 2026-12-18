import { routingCopy } from "./TrackDestination";
import { WorkspaceDialog } from "../sequencer/WorkspaceDialog";
import { effectMidiCopy } from "../../lib/effectMidiCopy";
import { controllerChannel } from "../../lib/effectMidi";
import { ControllerLaneButton, type SourceClip } from "./ControllerLaneButton";
import { foldCopy } from "./InstrumentOverview";
import { useContext, useState } from "react";
import { channelLabel, MIDI_CHANNELS, midiChannelOptionLabel } from "../../lib/midiControllerChannels";
import { instrumentSources, type InstrumentSource } from "../../lib/clipArranger/instrumentLanes";
import { tracksUsingRackInstrument } from "../../lib/rackTrackUsage";
import { confirmDelete } from "../../lib/confirmDelete";
import { ArrangerContextMenu, type ArrangerMenuTarget } from "../sequencer/ArrangerContextMenu";
import { assignInstrumentGroup, deleteInstrumentGroup } from "../../store/clipActions";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage, SequencerInstrumentBinding } from "../../types";
import { addArrangeInstrument } from "../sequencer/ArrangeTrackRouting";
import { RackAddDialog } from "../sequencer/RackAddDialog";
import { WorkspacePanels } from "../sequencer/WorkspacePanels";
import { SEQUENCER_UI_COPY } from "../sequencer/sequencerUiCopy";
import { clipButtonClass } from "./buttonStyles";
import { clipCopy } from "./copy";

export const instrumentLaneCopy = {
  english: { add: "Add track", unassigned: "Unassigned instrument", assign: "Assign instrument", automation: "Automation", generate: "Generate for selected clip", curve: "Add four-beat curve" },
  german: { add: "Spur hinzufügen", unassigned: "Kein Instrument zugewiesen", assign: "Instrument zuweisen", automation: "Automation", generate: "Für gewählten Clip erzeugen", curve: "Kurve mit vier Schlägen hinzufügen" },
  french: { add: "Ajouter une piste", unassigned: "Instrument non assigné", assign: "Assigner un instrument", automation: "Automation", generate: "Générer pour le clip sélectionné", curve: "Ajouter une courbe de quatre temps" },
  spanish: { add: "Añadir pista", unassigned: "Instrumento sin asignar", assign: "Asignar instrumento", automation: "Automatización", generate: "Generar para el clip seleccionado", curve: "Añadir curva de cuatro pulsos" },
};

const deletion = {
  english: { label: "Delete instrument group", message: "Delete all tracks, clips and automation in this row? This also removes any assigned rack instance. You can undo this deletion.", shared: "Delete all tracks, clips and automation in this row? The instrument stays in the rack for other tracks and arpeggiators. You can undo this deletion." },
  german: { label: "Instrumentengruppe löschen", message: "Alle Spuren, Clips und Automationen dieser Zeile löschen? Dabei wird auch eine zugewiesene Rack-Instanz entfernt. Du kannst das Löschen rückgängig machen.", shared: "Alle Spuren, Clips und Automationen dieser Zeile löschen? Das Instrument bleibt für andere Spuren und Arpeggiatoren im Rack. Du kannst das Löschen rückgängig machen." },
  french: { label: "Supprimer le groupe d’instruments", message: "Supprimer toutes les pistes, tous les clips et toutes les automatisations de cette ligne ? Toute instance associée sera retirée du rack. Vous pouvez annuler cette suppression.", shared: "Supprimer les pistes, clips et automatisations de cette ligne ? L’instrument reste dans le rack pour les autres pistes et arpégiateurs. Vous pouvez annuler cette suppression." },
  spanish: { label: "Eliminar grupo de instrumentos", message: "¿Eliminar todas las pistas, clips y automatizaciones de esta fila? También se eliminará la instancia del rack si está asignada. Puedes deshacer esta acción.", shared: "¿Eliminar las pistas, clips y automatizaciones de esta fila? El instrumento seguirá en el rack para otras pistas y arpegiadores. Puedes deshacer esta acción." },
};

interface Props {
  folded: boolean; changed: boolean; onFold: (only: boolean, target: HTMLElement) => void;
  laneIds: string[];
  ownerId: string; owner?: SequencerInstrumentBinding; name: string; language: GuiLanguage;
  hasAutomation: boolean; open: boolean; toggle: () => void; canAdd: boolean; reveal: () => void; sourceClip?: SourceClip;
  add: (kind: InstrumentSource) => void; error: (message: string) => void;
}

export function InstrumentTrackHeader({ folded, changed, onFold, laneIds, ownerId, owner, name, language, hasAutomation, open, toggle, canAdd, reveal, sourceClip, add, error }: Props) {
  const shell = useContext(WorkspacePanels);
  const bindings = useAppStore(s => s.sequencerInstruments), patches = useAppStore(s => s.patches);
  const arps = useAppStore(s => s.sequencer.arpeggiators);
  const running = useAppStore(s => s.activeSessionState === "running");
  const [addingInstrument, setAddingInstrument] = useState(false);
  const assign = (id: string) => void assignInstrumentGroup(ownerId, id).catch(e => error(String(e)));
  const c = instrumentLaneCopy[language], kinds = clipCopy(language), ui = SEQUENCER_UI_COPY[language];
  const [menu, setMenu] = useState<ArrangerMenuTarget | null>(null);
  const copy = deletion[language], r = routingCopy[language];
  const [channelOpen, setChannelOpen] = useState(false);
  const channel = useAppStore(s => owner && controllerChannel(owner, s.sequencerInstruments, s));
  const parent = useAppStore(s => s.audioGraph.insertOwners[ownerId]);
  if (owner?.midiChannel === 0) {
    const midi = effectMidiCopy[language];
    return <div data-instrument-header={ownerId} role="group" aria-label={name} className="arranger-instrument-header">
      <div className="flex min-w-0 items-center gap-1">
        <button type="button" data-instrument-toggle aria-expanded={!folded} aria-label={name}
          className="flex min-w-0 flex-1 items-center gap-1 text-left hover:text-cyan-200"
          onClick={event => onFold(event.altKey, event.currentTarget)}>
          <span aria-hidden="true">{folded ? "▸" : "▾"} {parent && "↳"}</span>
          <strong className="truncate">{name}</strong>
          {folded && changed && <span className="text-amber-300" title={kinds.unsaved}>✎</span>}
        </button>
        <span title={midi.label} className="font-mono text-xs text-cyan-200">FX · {channel ? channelLabel(channel) : midi.off}</span>
      </div>
      {!folded && <div className="arranger-instrument-actions">
        {shell?.laneControllers(owner.id, "instrument")}
        {hasAutomation && <button className="ws-lane-controllers" type="button" aria-expanded={open} onClick={toggle}>
          <span aria-hidden="true">{open ? "▾" : "▸"}</span> {c.automation}
        </button>}
        {canAdd && <ControllerLaneButton owner={owner} language={language} source={sourceClip} reveal={reveal} />}
      </div>}
    </div>;
  }
  const remove = () => {
    setMenu(null);
    const apply = () => {
      try { deleteInstrumentGroup(ownerId, laneIds); } catch (e) { error(e instanceof Error ? e.message : String(e)); }
    };
    if (!laneIds.length) return apply();
    const state = useAppStore.getState();
    const shared = owner && tracksUsingRackInstrument(state.sequencer, state.sequencerInstruments, state.audioGraph.insertOwners, ownerId).length;
    confirmDelete(copy.label, name, apply, name + " · " + (shared ? copy.shared : copy.message));
  };
  return <div tabIndex={0} aria-haspopup="menu" onContextMenu={e => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ anchor: e.currentTarget, x: e.clientX, y: e.clientY });
  }} onKeyDown={e => {
    if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setMenu({ anchor: e.currentTarget, x: rect.left, y: rect.bottom });
  }} data-instrument-header={ownerId} role="group" aria-label={name} className="arranger-instrument-header">
    <div className="flex min-w-0 items-center gap-1">
      <button type="button" data-instrument-toggle aria-expanded={!folded} aria-label={name} title={name + " · " + foldCopy[language].hint}
        className="flex min-w-0 flex-1 items-center gap-1 text-left hover:text-cyan-200"
        onClick={event => onFold(event.altKey, event.currentTarget)}>
        <span aria-hidden="true">{folded ? "▸" : "▾"}</span><strong className="truncate">{name}</strong>
        {folded && changed && <span className="text-amber-300" title={kinds.unsaved}>✎</span>}
      </button>
      {owner && <span data-instrument-channel={owner.id} title={r.input} className="font-mono text-xs text-cyan-200">{channelLabel(owner.midiChannel)}</span>}
      <button type="button" aria-label={r.group + " · " + name} aria-haspopup="menu" aria-expanded={!!menu}
        className="rounded px-1.5 text-base text-slate-200 hover:bg-slate-700" onClick={e => {
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({ anchor: e.currentTarget, x: rect.left, y: rect.bottom });
        }}>⋮</button>
    </div>
    {!folded && <div className="arranger-instrument-actions">
      {owner ? <>
        <label className={clipButtonClass("add") + " arranger-select-action"} title={running ? r.stop : c.add}>
          <span aria-hidden="true">＋ {c.add}</span>
          <select aria-label={c.add + " · " + name} disabled={running} value="" onChange={e => add(e.target.value as InstrumentSource)}>
            <option value="" disabled>{c.add}</option>
            {instrumentSources.map(kind => <option key={kind} value={kind}>{kinds[kind === "sequencer" ? "melodic" : kind]}</option>)}
          </select>
        </label>
        {shell?.laneControllers(owner.id, "instrument")}
      </> : <label className={clipButtonClass("edit") + " arranger-select-action"}>
        <span aria-hidden="true">{c.assign}</span>
        <select value="" aria-label={c.assign} disabled={running} onChange={e => e.target.value === "__add_instrument__" ? setAddingInstrument(true) : assign(e.target.value)}>
          <option value="" disabled>{c.assign}</option>
          {bindings.filter(b => b.midiChannel > 0).map(b => <option value={b.id} key={b.id}>{patches.find(p => p.id === b.patchId)?.name ?? b.patchId} · {channelLabel(b.midiChannel)}</option>)}
          <option value="__add_instrument__">＋ {ui.addInstrument}…</option>
        </select>
      </label>}
      {hasAutomation && <button className="ws-lane-controllers" type="button" aria-expanded={open} onClick={toggle}>
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> {c.automation}
      </button>}
      {canAdd && owner && <ControllerLaneButton owner={owner} language={language} source={sourceClip} reveal={reveal} />}
    </div>}
    {menu && <ArrangerContextMenu target={menu} title={name} onClose={() => setMenu(null)}>
      {owner && <button type="button" role="menuitem" disabled={running} title={running ? r.stop : undefined}
        className="w-full rounded px-2 py-2 text-left hover:bg-slate-800 disabled:opacity-50"
        onClick={() => { setMenu(null); setChannelOpen(true); }}>{r.channel}</button>}
      <button type="button" role="menuitem" disabled={running} onClick={remove}
        className="w-full rounded px-2 py-2 text-left text-rose-200 hover:bg-slate-800 disabled:opacity-50">{copy.label}</button>
    </ArrangerContextMenu>}
    {channelOpen && owner && <WorkspaceDialog title={r.channel + " · " + name} onClose={() => setChannelOpen(false)}>
      <label>{r.input}
        <select className="ml-2 rounded bg-slate-800 p-2" disabled={running} value={owner.midiChannel}
          onChange={e => {
            useAppStore.getState().updateSequencerInstrumentChannel(owner.id, Number(e.target.value));
            setChannelOpen(false);
          }}>
          {MIDI_CHANNELS.map(ch => <option key={ch} value={ch} disabled={arps.some(a => a.inputChannel === ch) || bindings.some(b => b.id !== owner.id && b.midiChannel === ch)}>
            {midiChannelOptionLabel(ch, bindings, patches, arps)}
          </option>)}
        </select>
      </label>
      <div className="mt-4 text-right"><button className={clipButtonClass("neutral")} onClick={() => setChannelOpen(false)}>{kinds.cancel}</button></div>
    </WorkspaceDialog>}
    {addingInstrument && <RackAddDialog language={language} playableOnly onClose={() => setAddingInstrument(false)} onAdd={patchId => {
      const binding = addArrangeInstrument(patchId);
      if (binding) assign(binding.id);
    }} />}
  </div>;
}
