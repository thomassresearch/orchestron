import type { GuiLanguage } from "../../types";
import { noteSources, type NoteSource } from "../../lib/clipArranger/instrumentLanes";
import { clipCopy } from "./copy";
import { clipButtonClass } from "./buttonStyles";

export const instrumentLaneCopy = {
  english: { add: "Add lane", unassigned: "Unassigned instrument" },
  german: { add: "Spur hinzufügen", unassigned: "Kein Instrument zugewiesen" },
  french: { add: "Ajouter une piste", unassigned: "Instrument non assigné" },
  spanish: { add: "Añadir pista", unassigned: "Instrumento sin asignar" },
};

export function InstrumentLaneMenu({ name, language, disabled, compact, add }: {
  name: string; language: GuiLanguage; disabled: boolean; compact: boolean; add: (source: NoteSource) => void;
}) {
  const c = clipCopy(language), label = instrumentLaneCopy[language].add;
  return <select className={clipButtonClass("add")} title={label} style={compact ? { width: "2.8rem", marginLeft: "auto" } : undefined} aria-label={label + " · " + name} disabled={disabled}
    value="" onChange={e => add(e.target.value as NoteSource)}>
    <option value="">{compact ? "＋" : "＋ " + label}</option>
    {noteSources.map(kind => <option key={kind} value={kind}>{c[kind === "sequencer" ? "melodic" : kind]}</option>)}
  </select>;
}
