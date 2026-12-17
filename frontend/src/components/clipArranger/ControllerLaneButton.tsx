import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { GuiLanguage, SequencerInstrumentBinding } from "../../types";
import { controllerChannel } from "../../lib/effectMidi";
import { effectMidiCopy } from "../../lib/effectMidiCopy";
import { mappedControlGroups } from "../../lib/clipArranger/automation";
import { useAppStore } from "../../store/useAppStore";
import { addControllerLanes, generateAutomation } from "../../store/automationActions";
import { automationCopy } from "./automationCopy";
import { clipButton, clipButtonClass } from "./buttonStyles";

const copy = {
  english: { title: "Add controller lanes", all: "Select all", none: "Select none", empty: "Empty lanes", match: "Match selected clip", four: "Four master beats from beat one", initial: "Initial MIDI value", existing: "Existing", rack: "Performance control", apply: "Apply" },
  german: { title: "Controller-Spuren hinzufügen", all: "Alle auswählen", none: "Auswahl aufheben", empty: "Leere Spuren", match: "An gewählten Clip anpassen", four: "Vier Master-Schläge ab Schlag eins", initial: "MIDI-Startwert", existing: "Vorhanden", rack: "Performance-Regler", apply: "Übernehmen" },
  french: { title: "Ajouter des pistes de contrôleur", all: "Tout sélectionner", none: "Tout désélectionner", empty: "Pistes vides", match: "Suivre le clip sélectionné", four: "Quatre temps dès le premier temps", initial: "Valeur MIDI initiale", existing: "Existante", rack: "Commande de performance", apply: "Appliquer" },
  spanish: { title: "Añadir pistas de controlador", all: "Seleccionar todo", none: "Deseleccionar todo", empty: "Pistas vacías", match: "Ajustar al clip seleccionado", four: "Cuatro pulsos desde el primer pulso", initial: "Valor MIDI inicial", existing: "Existente", rack: "Control de interpretación", apply: "Aplicar" },
};

export type SourceClip = { laneId: string; clipId: string };
type Props = { language: GuiLanguage; owner: SequencerInstrumentBinding; source?: SourceClip; reveal?: () => void };

export function ControllerLaneButton(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={clipButtonClass("add")} onClick={() => setOpen(true)}>＋ {copy[props.language].title}</button>
    {open && createPortal(<LaneDialog {...props} close={() => setOpen(false)} />, document.body)}
  </>;
}

function LaneDialog({ owner, language, source, reveal, close }: Props & { close: () => void }) {
  const patches = useAppStore(s => s.patches);
  const tracks = useAppStore(s => s.sequencer.controllerSequencers);
  const bindings = useAppStore(s => s.sequencerInstruments);
  const routing = { audioGraph: useAppStore(s => s.audioGraph), mixer: useAppStore(s => s.mixer) };
  const channel = controllerChannel(owner, bindings, routing);
  const shared = new Set(bindings.flatMap(b => b.id !== owner.id && controllerChannel(b, bindings, routing) === channel
    ? [...mappedControlGroups(b, patches).keys()] : []));
  const groups = [...mappedControlGroups(owner, patches)].sort(([a], [b]) => a - b);
  const existing = new Set(tracks.filter(t => t.automationTarget?.instrumentId === owner.id && !t.automationSuspended).map(t => t.controllerNumber));
  const c = copy[language], dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(source ? "match" : "empty");
  const [checked, setChecked] = useState<number[]>([]);
  const [values, setValues] = useState<Record<number, number>>({});
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  const available = groups.map(([cc]) => cc).filter(cc => mode !== "empty" || !existing.has(cc));
  const ccs = available.filter(cc => checked.includes(cc));
  function apply() {
    try {
      const selection = { ccs, initial: values };
      if (mode === "match" && source) generateAutomation(source.laneId, source.clipId, owner.id, selection);
      else addControllerLanes(owner.id, selection, mode === "empty");
      reveal?.();
      close();
    } catch (e) { setError(String(e)); }
  }
  return <dialog ref={dialog} aria-label={c.title} onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} onCancel={close}
    className="m-auto max-h-[90vh] w-[34rem] max-w-[94vw] rounded-xl border border-slate-600 bg-slate-950 p-5 text-sm text-slate-100 shadow-xl backdrop:bg-black/70">
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); apply(); }}>
      <h3 className="text-lg font-semibold">{c.title} · {patches.find(p => p.id === owner.patchId)?.name} · MIDI {channel}</h3>
      <div className="flex flex-wrap gap-3">
        {(["empty", "match", "four"] as const).map(key => (key !== "match" || source) &&
          <label key={key}><input type="radio" name="mode" checked={mode === key} onChange={() => setMode(key)} /> {c[key]}</label>)}
      </div>
      <div className="flex gap-2">
        <button className={clipButton} type="button" onClick={() => setChecked(available)}>{c.all}</button>
        <button className={clipButton} type="button" onClick={() => setChecked([])}>{c.none}</button>
      </div>
      <div className="max-h-[42vh] divide-y divide-slate-700 overflow-y-auto rounded-lg border border-slate-700">
        {groups.map(([cc, controls]) => <div key={cc} className="flex items-center gap-2 bg-slate-900 p-3">
          <label className="flex min-w-0 flex-1 items-center gap-3">
            <input type="checkbox" disabled={!available.includes(cc)} checked={ccs.includes(cc)}
              onChange={e => setChecked(e.target.checked ? [...checked, cc] : checked.filter(n => n !== cc))} />
            <span className="w-14 shrink-0 font-mono text-teal-300">CC {cc}</span>
            <span className="min-w-0 break-words">{controls.map(d => d.label).join(", ")}
              <small className="block text-slate-400">{[...new Set(controls.map(d => d.staticInput ? "midictrl" : c.rack))].join(" + ")}{existing.has(cc) && " · " + c.existing}</small>
              {shared.has(cc) && <small className="block text-amber-300">{effectMidiCopy[language].shared}</small>}
            </span>
          </label>
          {controls[0].staticInput && mode !== "empty" && ccs.includes(cc) &&
            <label className="text-xs text-slate-300">{c.initial} <input type="number" min={0} max={127} required defaultValue={values[cc] ?? 0}
              className="w-16 rounded border border-slate-600 bg-slate-950 p-1" onChange={e => setValues({ ...values, [cc]: e.target.valueAsNumber })} /></label>}
        </div>)}
      </div>
      {error && <div role="alert" className="text-rose-300">{error}</div>}
      <div className="flex justify-end gap-2">
        <button type="button" className={clipButton} onClick={close}>{automationCopy(language).cancel}</button>
        <button className={clipButtonClass("add")} disabled={!ccs.length}>{c.apply} ({ccs.length})</button>
      </div>
    </form>
  </dialog>;
}
