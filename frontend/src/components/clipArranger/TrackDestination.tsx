import { ArrowRightLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { MIDI_CHANNELS, channelLabel } from "../../lib/midiControllerChannels";
import { isDetached } from "../../lib/clipArranger/instrumentLanes";
import type { ClipLane, SourceKind } from "../../lib/clipArranger/model";
import { assignNoteDestination, type TrackDestination } from "../../store/clipActions";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage } from "../../types";
import { ArrangerContextMenu, type ArrangerMenuTarget } from "../sequencer/ArrangerContextMenu";
import { RackAddDialog } from "../sequencer/RackAddDialog";
import { SEQUENCER_UI_COPY } from "../sequencer/sequencerUiCopy";

export const routingCopy = {
  english: { move: "Move to…", assign: "Assign instrument…", detach: "Unassign instrument", silent: "Unassigned (silent)", type: "Track type", group: "Instrument group", channel: "Change MIDI channel…", input: "MIDI input channel", stop: "Stop the engine to change routing." },
  german: { move: "Verschieben nach…", assign: "Instrument zuweisen…", detach: "Instrumentenzuweisung aufheben", silent: "Nicht zugewiesen (stumm)", type: "Spurtyp", group: "Instrumentengruppe", channel: "MIDI-Kanal ändern…", input: "MIDI-Eingangskanal", stop: "Audio-Engine stoppen, um die Zuweisung zu ändern." },
  french: { move: "Déplacer vers…", assign: "Assigner un instrument…", detach: "Dissocier l’instrument", silent: "Sans instrument (silencieux)", type: "Type de piste", group: "Groupe d’instruments", channel: "Changer le canal MIDI…", input: "Canal d’entrée MIDI", stop: "Arrêtez le moteur pour modifier le routage." },
  spanish: { move: "Mover a…", assign: "Asignar instrumento…", detach: "Desasignar instrumento", silent: "Sin asignar (silencio)", type: "Tipo de pista", group: "Grupo de instrumentos", channel: "Cambiar canal MIDI…", input: "Canal de entrada MIDI", stop: "Detén el motor para cambiar el enrutamiento." },
};

export function useDestinations(source: SourceKind) {
  const bindings = useAppStore(s => s.sequencerInstruments);
  const patches = useAppStore(s => s.patches);
  const arps = useAppStore(s => s.sequencer.arpeggiators);
  const acceptsArp = source === "score" || source === "sequencer";
  return useMemo(() => {
    const instruments = bindings.filter(b => b.midiChannel > 0).map(b => ({
      key: "instrument:" + b.id, route: { instrumentId: b.id },
      label: (patches.find(p => p.id === b.patchId)?.name ?? b.patchId) + " · " + channelLabel(b.midiChannel)
    }));
    const inputs = acceptsArp ? arps.map(a => ({
      key: "arp:" + a.id, route: { arpeggiatorId: a.id }, label: "ARP · " + a.name + " · " + channelLabel(a.inputChannel)
    })) : [];
    return [...instruments, ...inputs];
  }, [bindings, patches, arps, acceptsArp]);
}

export function TrackMove({ lane, name, current, language, moved, error }: {
  lane: ClipLane; name: string; current?: string; language: GuiLanguage;
  moved: (lane: ClipLane) => void; error: (message: string) => void;
}) {
  const [menu, setMenu] = useState<ArrangerMenuTarget | null>(null);
  const [adding, setAdding] = useState(false);
  const running = useAppStore(s => s.activeSessionState === "running");

  const c = routingCopy[language];
  const detached = isDetached(lane);
  const title = (detached ? c.assign : c.move) + " · " + name;
  const move = (route: TrackDestination) => {
    setMenu(null);
    try {
      const next = assignNoteDestination(lane.id, route);
      if (next) moved(next);
    } catch (e) { error(String(e)); }
  };
  return <div data-track-routing title={running ? c.stop : title}>
    <button type="button" aria-label={title} aria-haspopup="menu" aria-expanded={!!menu} disabled={running}
      data-track-channel={lane.id} className="flex items-center gap-1 rounded border border-slate-600 bg-slate-900 px-1.5 py-1 text-xs text-cyan-200 hover:border-cyan-400 disabled:opacity-50"
      onClick={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        setMenu({ anchor: e.currentTarget, x: rect.left, y: rect.bottom });
      }}>
      <ArrowRightLeft size={14} aria-hidden />{detached && c.assign}
    </button>
    {menu && !running && <DestinationMenu target={menu} title={title} lane={lane} language={language}
      current={current} move={move} close={() => setMenu(null)} add={() => { setMenu(null); setAdding(true); }} />}
    {adding && <RackAddDialog language={language} playableOnly onClose={() => setAdding(false)} onAdd={patchId => move({ patchId })} />}
  </div>;
}

// Build the destination list only for the open menu, even in a large arrangement.
function DestinationMenu({ target, title, lane, language, current, move, close, add }: {
  target: ArrangerMenuTarget; title: string; lane: ClipLane; language: GuiLanguage; current?: string;
  move: (route: TrackDestination) => void; close: () => void; add: () => void;
}) {
  const [channels, setChannels] = useState(false);
  const options = useDestinations(lane.source);
  const bindings = useAppStore(s => s.sequencerInstruments);
  const arps = useAppStore(s => s.sequencer.arpeggiators);
  const detached = isDetached(lane);
  const c = routingCopy[language], ui = SEQUENCER_UI_COPY[language];
  const item = "block w-full rounded px-2 py-2 text-left hover:bg-slate-800 focus:bg-slate-800";
  return <ArrangerContextMenu target={target} title={channels ? ui.midiChannel : title} onClose={close}>
    <div className="px-2 py-1 font-semibold text-cyan-200">{title}</div>
    {options.filter(o => o.key !== current).map(o =>
      <button key={o.key} role="menuitem" className={item} onClick={() => move(o.route)}>{o.label}</button>)}
    <hr className="my-1 border-slate-700" />
    <button role="menuitem" className={item + " text-emerald-300"} onClick={add}>
      ＋ {ui.addInstrument}…
    </button>
    {detached && <button role="menuitem" className={item} aria-expanded={channels} onClick={() => setChannels(!channels)}>
      {ui.midiChannel} {channels ? "▴" : "▾"}
    </button>}
    {channels && <div className="grid grid-cols-4">
      {MIDI_CHANNELS.map(ch => <button role="menuitem" key={ch} className={item + " disabled:opacity-40"}
        disabled={bindings.some(b => b.midiChannel === ch) || arps.some(a => a.inputChannel === ch)}
        onClick={() => move({ channel: ch })}>{channelLabel(ch)}</button>)}
    </div>}
    {!detached && <button role="menuitem" className={item} onClick={() => move({ unassigned: true })}>{c.detach}</button>}
  </ArrangerContextMenu>;
}
