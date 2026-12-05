import { useState } from "react";
import type { GuiLanguage } from "../types";
import { formulaArity } from "../lib/graphFormula";

const groups = {
  range: ["min", "max", "limit"],
  compare: ["<", "<=", ">", ">=", "==", "!="],
  logic: ["&&", "||", "!", "?:"],
  math: ["abs", "ceil", "floor", "round", "frac", "sqrt", "pow", "exp", "log"],
  trig: ["sin", "cos"],
  audio: ["ampdb", "dbamp", "sr"]
};
type Group = keyof typeof groups;

const labels = {
  english: {
    range: "Range", compare: "Compare", logic: "Logic", math: "Math", trig: "Trigonometry", audio: "Audio",
    bounds: "I/K bounds", condition: "I/K conditions · 0 is false", exponent: "I/K exponent", radians: "Radians"
  },
  german: {
    range: "Bereich", compare: "Vergleich", logic: "Logik", math: "Mathematik", trig: "Trigonometrie", audio: "Audio",
    bounds: "I/K-Grenzen", condition: "I/K-Bedingungen · 0 ist falsch", exponent: "I/K-Exponent", radians: "Bogenmaß"
  },
  french: {
    range: "Plage", compare: "Comparaison", logic: "Logique", math: "Maths", trig: "Trigonométrie", audio: "Audio",
    bounds: "Bornes I/K", condition: "Conditions I/K · 0 signifie faux", exponent: "Exposant I/K", radians: "Radians"
  },
  spanish: {
    range: "Rango", compare: "Comparación", logic: "Lógica", math: "Matemáticas", trig: "Trigonometría", audio: "Audio",
    bounds: "Límites I/K", condition: "Condiciones I/K · 0 es falso", exponent: "Exponente I/K", radians: "Radianes"
  }
};

export function FormulaPalette({ language, insert, title }: {
  language: GuiLanguage;
  insert: (name: string) => void;
  title: string;
}) {
  const [group, setGroup] = useState<Group>("range");
  const copy = labels[language];
  const hints = {
    range: "min(x, y, …) · max(x, y, …) · limit(x, lo, hi) · " + copy.bounds,
    compare: "x < y · I/K → 0, 1",
    logic: "x ? y : z · " + copy.condition,
    math: "f(x) · pow(x, y) · " + copy.exponent,
    trig: "sin(x) · cos(x) · " + copy.radians,
    audio: "ampdb(dB) · dbamp(x) · sr (Hz)"
  };
  function button(name: string) {
    return (
      <button type="button" key={name} onClick={() => insert(name)}
        className="rounded-md border border-slate-700 bg-slate-900 px-1 py-1 font-mono text-sm text-slate-200 transition hover:border-accent/70 hover:text-accent focus-visible:ring-1 focus-visible:ring-accent">
        {formulaArity.has(name) ? name + "()" : name}
      </button>
    );
  }
  return (
    <div className="min-w-0 space-y-2 rounded-xl border border-slate-700 bg-slate-950/60 p-3">
      <div className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{title}</div>
      <div className="grid grid-cols-4 gap-1.5">{["+", "-", "*", "/", "%", "(", ")", ","].map(button)}</div>
      <select aria-label={title} value={group} onChange={event => setGroup(event.target.value as Group)}
        className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-sm text-slate-100">
        {(Object.keys(groups) as Group[]).map(key => <option key={key} value={key}>{copy[key]}</option>)}
      </select>
      <div className="grid grid-cols-3 gap-1.5">{groups[group].map(button)}</div>
      <p className="text-xs leading-relaxed text-slate-400">{hints[group]}</p>
    </div>
  );
}
