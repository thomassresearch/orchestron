import { memo, useEffect } from "react";
import type { ControllerSequencerState, GateCell, GuiLanguage } from "../../types";
import { sequencerTransportSubunitsPerLocalStep } from "../../lib/sequencer";
import { sequencerStepBoundary } from "../../lib/sequencerTimingPresentation";
import { BeatGroupHeaders } from "./SequencerTimingControls";
import { RetainedScroll, usePerformanceEditorState } from "./PerformanceEditorState";

export const controllerModeCopy = {
  english: { noStartupReset: "No startup reset", gate: "Gate Mode", duration: "Gate duration", gateHint: "Click a blank cell for 127 or type 0–127. HOLD extends the previous pulse. The last cell returns to Reset Value after the selected percentage.", mode: "Controller mode", curve: "Curve Mode", step: "Step Mode", reset: "Reset Value", cell: "Step", empty: "Empty", hint: "0–127 · Blank sends nothing · Enter or leave the cell to apply · Escape cancels", resetHint: "Sent on start (unless disabled), stop and seek, on this CC and its selected channels." },
  german: { noStartupReset: "Kein Zurücksetzen beim Start", gate: "Gate-Modus", duration: "Gate-Dauer", gateHint: "Leere Zelle für 127 anklicken oder 0–127 eingeben. HOLD verlängert den Impuls. In der letzten Zelle gilt die Gate-Dauer bis zum Rücksetzwert.", mode: "Controller-Modus", curve: "Kurvenmodus", step: "Schrittmodus", reset: "Rücksetzwert", cell: "Schritt", empty: "Leer", hint: "0–127 · Leer sendet nichts · Enter oder Verlassen übernimmt · Escape verwirft", resetHint: "Wird bei Start (falls aktiviert), Stopp und Sprüngen für diesen CC auf den gewählten Kanälen gesendet." },
  french: { noStartupReset: "Pas de réinitialisation au démarrage", gate: "Mode Gate", duration: "Durée du gate", gateHint: "Cliquez sur une case vide pour 127 ou saisissez 0–127. HOLD prolonge l’impulsion. Le pourcentage du dernier pas détermine le retour à la valeur de réinitialisation.", mode: "Mode du contrôleur", curve: "Mode courbe", step: "Mode pas", reset: "Valeur de réinitialisation", cell: "Pas", empty: "Vide", hint: "0–127 · Vide n’envoie rien · Entrée ou quitter la cellule pour appliquer · Échap annule", resetHint: "Envoyée au démarrage (sauf si désactivée), à l’arrêt et lors des déplacements, pour ce CC sur les canaux sélectionnés." },
  spanish: { noStartupReset: "Sin reinicio al iniciar", gate: "Modo Gate", duration: "Duración de puerta", gateHint: "Pulsa una celda vacía para 127 o escribe 0–127. HOLD prolonga el pulso. El porcentaje del último paso determina el retorno al valor de reinicio.", mode: "Modo del controlador", curve: "Modo curva", step: "Modo pasos", reset: "Valor de reinicio", cell: "Paso", empty: "Vacío", hint: "0–127 · Vacío no envía nada · Enter o salir de la celda aplica · Escape cancela", resetHint: "Se envía al iniciar (si está activado), detener y saltar, para este CC en los canales seleccionados." }
};

function StepCell({ gate, id, pad, step, value, language, current, onChange }: {
  gate: boolean; id: string; pad: number; step: number; value: number | null; language: GuiLanguage; current: boolean;
  onChange: (step: number, value: number | null) => void;
}) {
  const copy = controllerModeCopy[language];
  const [draft, setDraft] = usePerformanceEditorState<{ text: string; original: number | null } | null>(
    `device:${id}`, `controllerStepDraft:${gate}:${pad}:${step}`, null);
  useEffect(() => { if (draft && draft.original !== value) setDraft(null); }, [draft, value, setDraft]);
  const text = draft?.original === value ? draft.text : value === null ? "" : String(value);
  const commit = () => {
    if (!draft || draft.original !== value) return;
    if (text.trim() === "") onChange(step, null);
    else if (/^\d{1,3}$/.test(text.trim()) && Number(text) <= 127) onChange(step, Number(text));
    setDraft(null);
  };
  return <input type="text" inputMode="numeric" value={text} placeholder="—"
    aria-label={`${copy.cell} ${step + 1}`} aria-current={current ? "step" : undefined}
    title={`${copy.cell} ${step + 1}: ${value ?? copy.empty}. ${gate ? copy.gateHint : copy.hint}`}
    onClick={event => {
      if (gate && value === null && !draft) {
        onChange(step, 127);
        const input = event.currentTarget;
        requestAnimationFrame(() => { if (document.activeElement === input) input.select(); });
      }
    }}
    onChange={event => setDraft({ text: event.target.value, original: value })}
    onBlur={commit} onKeyDown={event => {
      if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
      if (event.key === "Escape") { event.preventDefault(); setDraft(null); }
    }}
    className={`h-10 min-w-0 rounded-md border text-center font-mono text-sm outline-none focus:ring-2 focus:ring-accent ${
      current ? "border-emerald-400 bg-emerald-400/15 text-emerald-100" : value !== null
        ? "border-cyan-500/60 bg-cyan-500/10 text-cyan-100" : "border-slate-700 bg-slate-950/70 text-slate-200"}`} />;
}

export const ControllerSequencerStepEditor = memo(function ControllerSequencerStepEditor({ track, language, transportSubunit, onChange }: {
  track: ControllerSequencerState; language: GuiLanguage; transportSubunit: number | null;
  onChange: (step: number, value: GateCell) => void;
}) {
  const gate = track.controllerMode === "gate";
  const pad = track.pads[track.activePad];
  const copy = controllerModeCopy[language];
  const stepDuration = sequencerTransportSubunitsPerLocalStep(track.timing);
  const offset = (transportSubunit ?? 0) - (track.runtimePadStartSubunit ?? 0);
  const current = transportSubunit === null ? -1 : ((Math.floor(offset / stepDuration) % track.stepCount) + track.stepCount) % track.stepCount;
  return <div className="ws-controller-steps space-y-2">
    <RetainedScroll owner={`device:${track.id}`} field="controllerStepGrid" className="overflow-x-auto pb-2">
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${track.stepCount}, minmax(44px, 1fr))`, minWidth: track.stepCount * 48 }}>
        <BeatGroupHeaders timing={track.timing} stepCount={track.stepCount} language={language} />
        {Array.from({ length: track.stepCount }, (_, step) => <div data-step-number key={`header-${step}`}
          className={`rounded border border-slate-700 py-1 text-center font-mono text-[10px] ${current === step ? "bg-emerald-400/15 text-emerald-200" : "text-slate-400"}`}
          style={{ borderLeftWidth: sequencerStepBoundary(track.timing, step).barStart ? 3 : sequencerStepBoundary(track.timing, step).beatStart ? 2 : 1 }}>
          {step + 1}
        </div>)}
        {Array.from({ length: track.stepCount }, (_, step) => {
          const value = (gate ? pad?.gateSteps : pad?.steps)?.[step] ?? null;
          return value === "hold" ? <button key={step} type="button" aria-label={`HOLD · ${copy.cell} ${step + 1}`}
            onClick={() => onChange(step, null)}
            className="h-10 rounded border border-cyan-500/60 bg-cyan-500/15 text-cyan-200">━━</button>
            : <StepCell key={`${gate}:${track.activePad}:${step}`} gate={gate}
              id={track.id} pad={track.activePad} step={step} language={language} current={current === step}
              value={value} onChange={onChange} />;
        })}
        {gate && Array.from({ length: track.stepCount }, (_, step) => {
          const held = pad?.gateSteps?.[step] === "hold";
          return <button key={`hold-${step}`} type="button" aria-pressed={held} aria-label={`HOLD ${step + 1}`}
            onClick={() => onChange(step, held ? null : "hold")}
            className={`rounded border py-1 text-[10px] font-semibold ${held ? "border-cyan-400 bg-cyan-500/25 text-cyan-100" : "border-slate-700 text-slate-400 hover:text-white"}`}>HOLD</button>;
        })}
      </div>
    </RetainedScroll>
    <p className="text-xs text-slate-400">{gate ? copy.gateHint : copy.hint}</p>
  </div>;
});
