import { confirmDelete } from "../../lib/confirmDelete";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronRight, Search, Trash2, Upload } from "lucide-react";
import factory from "../../../../backend/app/data/dx7-presets.json";
import { api } from "../../api/client";
import { cartridgeNames } from "../../lib/dx7Banks";
import { dx7Name, dx7Voice } from "../../lib/dx7";
import { performanceControllerCopy } from "../../lib/performanceControllerCopy";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage, PerformanceControllerDefinition, SequencerInstrumentBinding } from "../../types";
import "./dx7BankRack.css";

const copy = {
  english: { bank: "Bank", preset: "Preset", factory: "Factory", editor: "Editor voice", manage: "Manage banks", slot: "Cartridge slot", load: "Import .syx", replace: "Replace .syx", remove: "Remove", invalid: "Choose a 32-voice DX7 cartridge.", stale: "The rack changed. Try again.", saved: "Performance saved.", display: "Selected preset" },
  german: { bank: "Bank", preset: "Preset", factory: "Werkspresets", editor: "Editorstimme", manage: "Bänke verwalten", slot: "Speicherplatz", load: ".syx importieren", replace: ".syx ersetzen", remove: "Entfernen", invalid: "Eine DX7-Bank mit 32 Stimmen auswählen.", stale: "Rack geändert. Erneut versuchen.", saved: "Performance gespeichert.", display: "Gewähltes Preset" },
  french: { bank: "Banque", preset: "Préréglage", factory: "Usine", editor: "Voix de l’éditeur", manage: "Gérer les banques", slot: "Emplacement", load: "Importer .syx", replace: "Remplacer .syx", remove: "Retirer", invalid: "Choisissez une banque DX7 de 32 voix.", stale: "Le rack a changé. Réessayez.", saved: "Performance enregistrée.", display: "Préréglage sélectionné" },
  spanish: { bank: "Banco", preset: "Preajuste", factory: "Fábrica", editor: "Voz del editor", manage: "Gestionar bancos", slot: "Ranura", load: "Importar .syx", replace: "Reemplazar .syx", remove: "Quitar", invalid: "Elige un banco DX7 de 32 voces.", stale: "El rack ha cambiado. Inténtalo de nuevo.", saved: "Performance guardada.", display: "Preajuste seleccionado" }
};
const stepLabels = {
  english: { previousBank: "Previous bank", nextBank: "Next bank", previousPreset: "Previous preset", nextPreset: "Next preset" },
  german: { previousBank: "Vorherige Bank", nextBank: "Nächste Bank", previousPreset: "Vorheriges Preset", nextPreset: "Nächstes Preset" },
  french: { previousBank: "Banque précédente", nextBank: "Banque suivante", previousPreset: "Préréglage précédent", nextPreset: "Préréglage suivant" },
  spanish: { previousBank: "Banco anterior", nextBank: "Banco siguiente", previousPreset: "Preajuste anterior", nextPreset: "Preajuste siguiente" }
};
const searchCopy = {
  english: { label: "Search banks and presets", hint: "Type at least 2 characters", empty: "No matching presets." },
  german: { label: "Bänke und Presets durchsuchen", hint: "Mindestens 2 Zeichen eingeben", empty: "Keine passenden Presets." },
  french: { label: "Rechercher des banques et des préréglages", hint: "Saisissez au moins 2 caractères", empty: "Aucun préréglage trouvé." },
  spanish: { label: "Buscar bancos y preajustes", hint: "Escribe al menos 2 caracteres", empty: "No se encontraron preajustes." }
};
const slots = Array.from({length: 16}, (_, i) => i + 1);
const digits = (value: number) => String(value).padStart(2, "0");

function Dx7Selector({ label, previous, next, options, value, onChange }: {
  label: string; previous: string; next: string; options: { number: number; name: string }[];
  value: number; onChange: (value: number) => void;
}) {
  const id = useId();
  const index = options.findIndex(option => option.number === value);
  return <>
    <label htmlFor={id}>{label}</label>
    <div className="dx7-stepper">
      <button type="button" aria-label={previous} title={previous} disabled={index <= 0}
        onClick={() => onChange(options[index - 1].number)}>◀</button>
      <select id={id} value={value} onChange={event => onChange(Number(event.target.value))}>
        {options.map(option => <option key={option.number} value={option.number}>{digits(option.number)} · {option.name}</option>)}
      </select>
      <button type="button" aria-label={next} title={next} disabled={index < 0 || index === options.length - 1}
        onClick={() => onChange(options[index + 1].number)}>▶</button>
    </div>
  </>;
}

type SearchBank = { number: number; name: string; voices: string[] };

function Dx7PresetSearch({ language, banks, editorName, onSelect, onClose }: {
  language: GuiLanguage; banks: SearchBank[]; editorName: string;
  onSelect: (bank: number, preset: number) => void; onClose: () => void;
}) {
  const t = searchCopy[language];
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const term = input.trim().toLowerCase();
  useEffect(() => {
    const normalized = input.trim().toLowerCase();
    if (normalized.length < 2) return;
    const timer = window.setTimeout(() => setQuery(normalized), 250);
    return () => window.clearTimeout(timer);
  }, [input]);
  const ready = term.length >= 2 && term === query;
  const results = useMemo(() => ready ? banks.flatMap(bank => {
    const bankMatches = bank.name.toLowerCase().includes(query);
    return [editorName, ...bank.voices].flatMap((name, preset) =>
      bankMatches || name.toLowerCase().includes(query)
        ? [{ bank, preset, name: name || "—" }] : []);
  }) : [], [ready, banks, query, editorName]);
  return <div className="dx7-search" onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); }
  }}>
    <input autoFocus type="search" aria-label={t.label} placeholder={t.hint} value={input}
      onChange={event => { setInput(event.target.value); setQuery(""); }} />
    {ready && (results.length ? <ul>
      {results.map(({ bank, preset, name }) => <li key={bank.number + "/" + preset}>
        <button type="button" onClick={() => onSelect(bank.number, preset)}>
          <span>B{digits(bank.number)} · {bank.name}</span><span>P{digits(preset)} · {name}</span>
        </button>
      </li>)}
    </ul> : <p role="status">{t.empty}</p>)}
  </div>;
}

type Props = { binding: SequencerInstrumentBinding; language: GuiLanguage; running: boolean;
  definitions: PerformanceControllerDefinition[]; patchRevision?: string };

export function Dx7BankRack({binding, language, running, definitions, patchRevision}: Props) {
  const t = copy[language];
  const step = stepLabels[language];
  const [slot, setSlot] = useState(1);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editorName, setEditorName] = useState("");
  const alive = useRef(true);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    let current = true;
    setEditorName("");
    void api.getPatch(binding.patchId).then(patch => {
      const names = patch.graph.nodes.filter(node => node.opcode === "fm_dx7").map(node => dx7Name(dx7Voice(node.params)).trim());
      if (current && names.length && names.every(name => name === names[0])) setEditorName(names[0]);
    }).catch(() => {});
    return () => { current = false; };
  }, [binding.patchId, patchRevision]);
  const preparing = useAppStore(s => s.loading);
  const uploadingSamples = useAppStore(s => s.sampleUploads > 0);
  const dirty = useAppStore(s => !!s.dx7BankEdits[binding.id]);
  const setValue = useAppStore(s => s.setPerformanceControllerValue);
  const bank = definitions.find(d => d.dx7_role === "bank");
  const program = definitions.find(d => d.dx7_role === "program");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const bankOptions = useMemo(() => [
    { number: 0, name: t.factory, voices: factory.presets.map(p => p.name) },
    ...slots.flatMap(number => {
      const cartridge = binding.dx7Banks?.[number];
      return cartridge ? [{ number, name: cartridge.name, voices: cartridgeNames(cartridge.data) }] : [];
    })
  ], [binding.dx7Banks, t.factory]);
  function closeSearch() {
    setSearchOpen(false);
    searchButton.current?.focus();
  }
  if (!bank || !program) return null;
  const banks = binding.dx7Banks ?? {};
  const values = binding.performanceControllerValues ?? {};
  const selectedBank = values[bank.node_id] ?? 0;
  const current = bankOptions.find(option => option.number === selectedBank) ?? bankOptions[0];
  const bankNumber = current.number;
  const names = current.voices;
  const selected = values[program.node_id] ?? 0;
  const presetOptions = [{ number: 0, name: t.editor }, ...names.map((voice, i) => ({ number: i + 1, name: voice || "—" }))];
  const name = selected === 0 ? editorName || t.editor : names[selected - 1] || t.preset;
  const locked = running || busy || preparing;

  async function importBank(source: File) {
    const state = useAppStore.getState();
    setError("");
    setSaved(false);
    if (source.size !== 4104) { setError(t.invalid); return; }
    setBusy(true);
    try {
      await api.dx7Voices(source);
      const data = btoa(String.fromCharCode(...new Uint8Array(await source.arrayBuffer())));
      if (!alive.current) return;
      if (!state.applyDx7Banks(binding, state.performanceWorkspaceGeneration, {...banks, [slot]: {name: source.name, data}})) setError(t.stale);
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : t.invalid); }
    finally { if (alive.current) setBusy(false); }
  }

  async function save() {
    setError("");
    const success = await useAppStore.getState().saveCurrentPerformance();
    if (!alive.current) return;
    setSaved(success);
    if (!success) setError(useAppStore.getState().error ?? "");
  }

  function remove() {
    if (!banks[slot]) return;
    confirmDelete(t.remove, banks[slot].name, () => {
      const next = {...banks};
      delete next[slot];
      const state = useAppStore.getState();
      setSaved(false);
      if (!state.applyDx7Banks(binding, state.performanceWorkspaceGeneration, next)) { setError(t.stale); return; }
      if (selectedBank === slot && bank) setValue(binding.id, bank.node_id, null);
      setError("");
    });
  }

  return <fieldset className="dx7-rack rounded border border-slate-500/70 px-2 pb-2 text-xs text-slate-300">
    <legend className="px-1">DX7</legend>
    <div className="dx7-panel">
      <div className="dx7-display-row">
        <output className="dx7-readout" aria-label={t.display} aria-live="polite">
          <span className="dx7-address">B{digits(bankNumber)} / P{digits(selected)}</span>
          <span className="dx7-voice-name">{name}</span>
        </output>
        <button type="button" ref={searchButton} aria-label={searchCopy[language].label} title={searchCopy[language].label}
          aria-expanded={searchOpen} onClick={() => setSearchOpen(open => !open)}><Search size={15} aria-hidden="true" /></button>
      </div>
      <div className="dx7-selectors">
        <Dx7Selector label={t.bank} previous={step.previousBank} next={step.nextBank} value={bankNumber} options={bankOptions}
          onChange={value => setValue(binding.id, bank.node_id, value)} />
        <Dx7Selector label={t.preset} previous={step.previousPreset} next={step.nextPreset} value={selected} options={presetOptions}
          onChange={value => setValue(binding.id, program.node_id, value)} />
      </div>
      <details className="dx7-cartridges">
        <summary><ChevronRight size={14} aria-hidden="true"/>{t.manage}</summary>
        <div className="dx7-bank-actions">
          <label>{t.slot}<select aria-label={t.slot} disabled={locked} value={slot} onChange={e => setSlot(Number(e.target.value))}>
            {slots.map(n => <option key={n} value={n}>{digits(n)} · {banks[n]?.name ?? "—"}</option>)}
          </select></label>
          <input hidden ref={file} type="file" accept=".syx" onChange={e => {
            const source = e.target.files?.[0]; e.target.value = ""; if (source) void importBank(source);
          }} />
          <button type="button" disabled={locked} onClick={() => file.current?.click()}><Upload size={13} aria-hidden="true"/>{banks[slot] ? t.replace : t.load}</button>
          {banks[slot] && <button type="button" disabled={locked} onClick={remove}><Trash2 size={13} aria-hidden="true"/>{t.remove}</button>}
          {dirty && <button type="button" className="dx7-save" disabled={busy || preparing || uploadingSamples} onClick={() => void save()}>{performanceControllerCopy(language).save}</button>}
        </div>
        {saved && !dirty && <p role="status">{t.saved}</p>}
        {error && <p role="alert">{error}</p>}
      </details>
    </div>
    {searchOpen && <Dx7PresetSearch language={language} banks={bankOptions} editorName={editorName || t.editor}
      onClose={closeSearch} onSelect={(bankId, preset) => {
        setValue(binding.id, bank.node_id, bankId);
        setValue(binding.id, program.node_id, preset);
        closeSearch();
      }} />}
  </fieldset>;
}
