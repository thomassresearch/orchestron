import { useEffect, useRef, useState } from "react";
import { api, isApiError, type Dx7BankInfo } from "../api/client";
import { confirmDelete } from "../lib/confirmDelete";
import { dx7BankCopy } from "../lib/dx7BankCopy";
import { fm6Copy } from "../lib/fm6Copy";
import { dx7Name, dx7Voice } from "../lib/dx7";
import { bankName, cartridgeBlob, downloadSysex, emptyBank, encodeBank, exportVoice, factoryBank, initVoice,
  numberLabel, programName, readPrograms, validName, type Cartridge } from "../lib/dx7Files";
import type { GuiLanguage } from "../types";

const button = "rounded border border-slate-600 bg-slate-800 px-2.5 py-1.5 text-xs hover:bg-slate-700 disabled:opacity-40";
const field = "min-w-0 rounded border border-slate-600 bg-slate-950 px-2 py-1.5 text-sm";
const primary = "rounded bg-cyan-300 px-3 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-40";
type Draft = { name: string; voices: string[]; modified?: boolean; original?: Cartridge; saved?: Dx7BankInfo };

export function Dx7BankEditor({ language, current, initial, initialIndex, onEdit, onPreview, onDirty, onBusy,
  onLoad, locked, active }: {
  active: boolean;
  language: GuiLanguage; current: string; initial?: Draft; initialIndex: number;
  onEdit: (voice: string) => void; onPreview: (voice?: string) => void;
  onDirty: (dirty: boolean) => void; onBusy: (busy: boolean) => void;
  onLoad?: (bank: Cartridge, index: number) => void; locked?: boolean;
}) {
  const t = dx7BankCopy(language);
  const [library, setLibrary] = useState<Dx7BankInfo[]>([]);
  const [draft, setDraft] = useState<Draft>(() => initial ?? { name: "", voices: emptyBank() });
  const [index, setIndex] = useState(initialIndex);
  const [target, setTarget] = useState((initialIndex + 1) % 32);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState(false);
  useEffect(() => { if (!active) setPreview(false); }, [active]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const { name, voices, original, saved } = draft;
  const selected = voices[index];
  useEffect(() => {
    let alive = true;
    api.listDx7Banks().then(items => { if (alive) setLibrary(items); })
      .catch(() => { if (alive) setError(t.failed); });
    return () => { alive = false; };
  }, [t]);

  async function run(work: () => Promise<void>) {
    setBusy(true); onBusy(true); setError(""); setStatus("");
    try { await work(); }
    catch (err) {
      setError(isApiError(err) && err.status === 409 ? t.conflict :
        isApiError(err) && err.status === 422 ? t.invalid : t.failed);
    } finally { setBusy(false); onBusy(false); }
  }
  function change(next: Draft, changed = true) {
    setDraft(next); setDirty(changed); onDirty(changed); setError(""); setStatus("");
  }
  function finishPreview() {
    if (preview) onPreview();
    setPreview(false);
  }
  function open(next: Draft, changed = false) {
    finishPreview(); setIndex(0); setTarget(1); change(next, changed);
  }
  function discard(action: () => void) {
    if (dirty) confirmDelete(t.discard, undefined, action, t.unsaved + " · " + (name || t.newBank));
    else action();
  }
  function load(id: string) {
    if (!id) return;
    discard(() => void run(async () => {
      const bank = await api.getDx7Bank(id);
      open({ name: bank.name, saved: bank, original: bank, voices: await readPrograms(cartridgeBlob(bank.data)) });
    }));
  }
  function select(next: number) {
    setIndex(next);
    if (preview) onPreview(voices[next]);
  }
  function edit(next: string[], position = index) {
    change({ ...draft, voices: next, modified: true });
    setIndex(position);
    if (preview) onPreview(next[position]);
  }
  function replace(position: number, action: () => void) {
    if (voices[position] === initVoice) action();
    else confirmDelete(t.replaceSlot, undefined, action,
      t.replace + " " + numberLabel(position + 1) + " · " + programName(voices[position]));
  }
  function store(voice: string) {
    replace(index, () => edit(voices.map((item, i) => i === index ? voice : item)));
  }
  function transfer(kind: "copy" | "move" | "swap") {
    const next = [...voices];
    if (kind !== "copy") next[index] = kind === "swap" ? voices[target] : initVoice;
    next[target] = selected;
    const apply = () => { edit(next, target); setTarget(index); };
    if (kind === "swap") apply(); else replace(target, apply);
  }
  function read(file: File) {
    if (file.size !== 163 && file.size !== 4104) { setError(t.invalid); return; }
    const action = () => void run(async () => {
      const programs = await readPrograms(file);
      if (programs.length === 1) store(programs[0]);
      else {
        const data = btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
        open({ name: bankName(file.name), voices: programs, original: { name: file.name, data } }, true);
      }
    });
    if (file.size === 4104) discard(action); else action();
  }
  async function cartridge() {
    return { name: name.trim(), data: !draft.modified && original ? original.data : await encodeBank(voices, original) };
  }
  const save = () => void run(async () => {
    if (!validName(name)) { setError(t.invalidName); return; }
    const bank = await api.saveDx7Bank(name.trim(), (await cartridge()).data, saved);
    change({ name: bank.name, voices, original: bank, saved: bank }, false);
    setLibrary(items => [...items.filter(item => item.id !== bank.id), bank].sort((a, b) => a.name.localeCompare(b.name)));
    setStatus(t.saved);
  });
  const remove = () => saved && confirmDelete(t.remove, saved.name, () => void run(async () => {
    await api.deleteDx7Bank(saved);
    setLibrary(items => items.filter(item => item.id !== saved.id));
    open({ name: "", voices: emptyBank() });
  }));
  if (!active) return null;
  return <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm text-slate-100" aria-label={t.library}>
    <div className="flex flex-wrap items-end gap-2">
      <label className="grid min-w-44 flex-1 gap-1 text-xs text-cyan-200">{t.library}
        <select className={field} value={saved?.id ?? ""} onChange={event => load(event.target.value)}>
          <option value="" disabled>{t.choose}</option>
          {library.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <button className={button} onClick={() => discard(() => open({ name: "", voices: emptyBank() }))}>{t.newBank}</button>
      <button className={button} onClick={() => discard(() => open({ name: "", voices: factoryBank() }, true))}>{t.factory}</button>
      <button className={button} onClick={() => open({ name: name + " (2)", voices, original, modified: draft.modified }, true)}>{t.duplicate}</button>
      <button className={button} disabled={!saved} onClick={remove}>{t.remove}</button>
      <input type="file" ref={file} accept=".syx" hidden onChange={event => {
        const source = event.target.files?.[0]; event.target.value = ""; if (source) read(source);
      }} />
      <button className={button} onClick={() => file.current?.click()}>{t.importFile}</button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex min-w-44 flex-1 items-center gap-2 text-xs">{t.name}
        <input className={field + " flex-1"} value={name} placeholder={t.newBank} maxLength={251}
          onChange={event => change({ ...draft, name: event.target.value })} />
      </label>
      {dirty && <span className="text-xs text-amber-300">{t.unsaved}</span>}
      <button className={primary} onClick={save} disabled={!!saved && !dirty}>{t.save}</button>
      <button className={button} onClick={() => void run(async () => {
        downloadSysex(cartridgeBlob((await cartridge()).data), name || "DX7");
      })}>{t.exportBank}</button>
      {onLoad && <button className={button} disabled={locked} onClick={() => void run(async () => {
        const bank = await cartridge();
        if (!validName(bank.name)) { setError(t.invalidName); return; }
        onLoad({ ...bank, name: bankName(bank.name) + ".syx" }, index);
      })}>{t.load}</button>}
    </div>
    {error && <div role="alert" className="text-rose-300">{error}</div>}
    {status && <div role="status" className="text-cyan-200">{status}</div>}
    <div className="grid grid-cols-2 gap-1.5 md:grid-cols-4 md:grid-flow-col md:grid-rows-8">
      {voices.map((voice, i) => {
        const decoded = dx7Voice({ voice });
        const display = dx7Name(decoded).trim() || "—";
        const algorithm = decoded[134] + 1;
        return <button key={i} aria-pressed={index === i} onClick={() => select(i)}
          aria-label={numberLabel(i + 1) + " · " + display + " · " + fm6Copy(language).algorithm + " " + algorithm}
          onDoubleClick={() => { setPreview(false); onEdit(voice); }}
          className={"flex min-w-0 items-center gap-2 rounded border px-2 py-1.5 text-left font-mono text-sm " +
            (index === i ? "border-cyan-300 bg-cyan-950 text-cyan-100" : "border-slate-700 bg-slate-950 hover:border-slate-400")}>
          <span className="text-xs text-cyan-400">{numberLabel(i + 1)}</span>
          <span className={voice === initVoice ? "truncate text-slate-400" : "truncate"}>{display}</span>
          <span className="ml-auto text-xs text-slate-400">A{numberLabel(algorithm)}</span>
        </button>;
      })}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <strong className="mr-1 text-cyan-200">{numberLabel(index + 1)} · {programName(selected) || "—"}</strong>
      <button className={button} aria-pressed={preview} onClick={() => {
        if (preview) finishPreview(); else { setPreview(true); onPreview(selected); }
      }}>{preview ? t.restore : t.preview}</button>
      <button className={button} onClick={() => { setPreview(false); onEdit(selected); }}>{t.edit}</button>
      <button className={button} onClick={() => void run(() => exportVoice(selected))}>{t.exportVoice}</button>
      <button className={button} disabled={selected === initVoice} onClick={() => store(initVoice)}>{t.clear}</button>
      <label className="ml-auto flex items-center gap-1 text-xs">{t.to}
        <select className={field} value={target} onChange={e => setTarget(Number(e.target.value))}>
          {voices.map((_, i) => <option key={i} value={i}>{numberLabel(i + 1)}</option>)}
        </select>
      </label>
      {(["copy", "move", "swap"] as const).map(key =>
        <button className={button} disabled={index === target} key={key} onClick={() => transfer(key)}>{t[key]}</button>)}
    </div>
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-700 bg-slate-800/60 p-2">
      <span className="text-xs text-slate-300">{t.current} · <strong className="font-mono text-cyan-100">{programName(current) || "—"}</strong></span>
      <button className={button} onClick={() => store(current)}>{t.store} → {numberLabel(index + 1)}</button>
      {preview && <span className="text-xs text-amber-200">{t.auditioning} · {programName(selected)}</span>}
    </div>
  </fieldset>;
}
