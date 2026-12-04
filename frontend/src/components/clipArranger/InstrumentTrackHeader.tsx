import { useContext, useState } from "react";
import { channelLabel, MIDI_CHANNELS, midiChannelOptionLabel } from "../../lib/midiControllerChannels";
import { noteSources, type NoteSource } from "../../lib/clipArranger/instrumentLanes";
import { assignInstrumentGroup } from "../../store/clipActions";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage, SequencerInstrumentBinding } from "../../types";
import { addArrangeInstrument } from "../sequencer/ArrangeTrackRouting";
import { RackAddDialog } from "../sequencer/RackAddDialog";
import { WorkspacePanels } from "../sequencer/WorkspacePanels";
import { SEQUENCER_UI_COPY } from "../sequencer/sequencerUiCopy";
import { clipButtonClass } from "./buttonStyles";
import { clipCopy } from "./copy";

export const instrumentLaneCopy = {
  english: { add: "Add lane", unassigned: "Unassigned instrument", assign: "Assign instrument", automation: "Automation", generate: "Generate for selected clip", curve: "Add four-beat curve" },
  german: { add: "Spur hinzufügen", unassigned: "Kein Instrument zugewiesen", assign: "Instrument zuweisen", automation: "Automation", generate: "Für gewählten Clip erzeugen", curve: "Kurve mit vier Schlägen hinzufügen" },
  french: { add: "Ajouter une piste", unassigned: "Instrument non assigné", assign: "Assigner un instrument", automation: "Automation", generate: "Générer pour le clip sélectionné", curve: "Ajouter une courbe de quatre temps" },
  spanish: { add: "Añadir pista", unassigned: "Instrumento sin asignar", assign: "Asignar instrumento", automation: "Automatización", generate: "Generar para el clip seleccionado", curve: "Añadir curva de cuatro pulsos" },
};

interface Props {
  ownerId: string; owner?: SequencerInstrumentBinding; name: string; language: GuiLanguage;
  hasAutomation: boolean; open: boolean; toggle: () => void; generate?: () => void;
  add: (kind: NoteSource) => void; error: (message: string) => void;
}

export function InstrumentTrackHeader({ ownerId, owner, name, language, hasAutomation, open, toggle, generate, add, error }: Props) {
  const shell = useContext(WorkspacePanels);
  const bindings = useAppStore(s => s.sequencerInstruments), patches = useAppStore(s => s.patches);
  const arps = useAppStore(s => s.sequencer.arpeggiators);
  const running = useAppStore(s => s.activeSessionState === "running");
  const [addingInstrument, setAddingInstrument] = useState(false);
  const assign = (id: string) => void assignInstrumentGroup(ownerId, id).catch(e => error(String(e)));
  const c = instrumentLaneCopy[language], kinds = clipCopy(language), ui = SEQUENCER_UI_COPY[language];
  return <div data-instrument-header={ownerId} role="group" aria-label={name} className="arranger-instrument-header">
    <div className="flex min-w-0 items-center gap-1">
      <strong className="min-w-0 flex-1 truncate" title={name}>{name}</strong>
      {owner && <label className="ws-channel-trigger" title={ui.midiChannel}>
        <span aria-hidden="true">{channelLabel(owner.midiChannel)} ▾</span>
        <select data-instrument-channel={owner.id} aria-label={ui.midiChannel + " · " + name} disabled={running}
          value={owner.midiChannel} onChange={e => useAppStore.getState().updateSequencerInstrumentChannel(owner.id, Number(e.target.value))}>
          {MIDI_CHANNELS.map(ch => (
            <option key={ch} value={ch} disabled={arps.some(a => a.inputChannel === ch) || bindings.some(b => b.id !== owner.id && b.midiChannel === ch)}>
              {midiChannelOptionLabel(ch, bindings, patches, arps)}
            </option>
          ))}
        </select>
      </label>}
    </div>
    <div className="arranger-instrument-actions">
      {owner ? <>
        <label className={clipButtonClass("add") + " arranger-select-action"} title={c.add}>
          <span aria-hidden="true">＋ {c.add}</span>
          <select aria-label={c.add + " · " + name} disabled={running} value="" onChange={e => add(e.target.value as NoteSource)}>
            <option value="" disabled>{c.add}</option>
            {noteSources.map(kind => <option key={kind} value={kind}>{kinds[kind === "sequencer" ? "melodic" : kind]}</option>)}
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
      {hasAutomation && open && generate && <button className={clipButtonClass("add")} onClick={generate}>{c.generate}</button>}
    </div>
    {addingInstrument && <RackAddDialog language={language} playableOnly onClose={() => setAddingInstrument(false)} onAdd={patchId => {
      const binding = addArrangeInstrument(patchId);
      if (binding) assign(binding.id);
    }} />}
  </div>;
}
