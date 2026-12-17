import { useContext, useEffect, useRef, useState } from "react";
import { confirmDelete } from "../../lib/confirmDelete";
import { dx7BankCopy } from "../../lib/dx7BankCopy";
import { bankName, cartridgeBlob, emptyBank, encodeBank, numberLabel, programName, readPrograms, type Cartridge } from "../../lib/dx7Files";
import { previewDx7 } from "../../lib/dx7LivePreview";
import { sessionIsCurrent } from "../../store/sessionSignature";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage, NodeInstance, SequencerInstrumentBinding } from "../../types";
import { AuditionPlayer } from "../audition/AuditionPlayer";
import { Dx7VoiceEditor, type Dx7RackEditor } from "../Dx7VoiceEditor";
import { ScoreTransportContext } from "./ScoreTransportContext";

export type InstanceDraft = {
  node: NodeInstance; imported?: string; slot: number; program: number; bank?: Dx7RackEditor["bank"]; openBanks: boolean;
};

export function Dx7InstanceEditor({ binding, language, draft, onClose, onStored }: {
  binding: SequencerInstrumentBinding; language: GuiLanguage; draft: InstanceDraft;
  onClose: () => void; onStored: (slot: number, program: number) => void;
}) {
  const t = dx7BankCopy(language);
  const transport = useContext(ScoreTransportContext);
  const [slot, setSlot] = useState(draft.slot);
  const [program, setProgram] = useState(draft.program);
  const [voice, setVoice] = useState<string | null>(draft.imported ?? null);
  const [error, setError] = useState("");
  const [writing, setWriting] = useState(false);
  const alive = useRef(true);
  const generation = useRef(useAppStore.getState().performanceWorkspaceGeneration);
  const session = useAppStore(s => s.activeSessionState === "running" ? s.activeSessionId : null);
  const loading = useAppStore(s => s.loading);
  const sessionError = useAppStore(s => s.error);
  const locked = !!session || loading || writing;
  const destination = binding.dx7Banks?.[slot];
  const pending = useRef(Promise.resolve());
  const changed = useRef(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => () => {
    const running = useAppStore.getState();
    if (session && changed.current && running.activeSessionId === session && running.activeSessionState === "running") {
      void previewDx7(session, binding.id, null).catch(() => {
        const state = useAppStore.getState();
        if (state.activeSessionId === session && state.activeSessionState === "running") useAppStore.setState({ error: t.failed });
      });
    }
    changed.current = false;
  }, [session, binding.id, t]);
  useEffect(() => {
    if (!session || (voice === null && !changed.current)) {
      pending.current = Promise.resolve();
      return;
    }
    const state = useAppStore.getState();
    if (!sessionIsCurrent(state) || generation.current !== state.performanceWorkspaceGeneration) {
      setError(t.stale); return;
    }
    let current = true;
    changed.current = true;
    setError("");
    pending.current = previewDx7(session, binding.id, voice);
    void pending.current.then(() => {
      if (current && voice === null) changed.current = false;
    }).catch(() => { if (current) setError(t.failed); });
    return () => { current = false; };
  }, [session, voice, retry, binding.id, t]);

  function pressNote(note: number) {
    let released = false;
    let release: (() => void) | undefined;
    void pending.current.then(() => {
      if (!released && alive.current && session === useAppStore.getState().activeSessionId) {
        release = transport?.previewNote({ keyboardId: "dx7-" + binding.id, midiChannel: binding.midiChannel,
          pitch: note, scaleRoot: "C", scaleType: "major", mode: "ionian", velocity: 96 }, () => {});
      }
    }).catch(() => {});
    return () => { released = true; release?.(); };
  }

  function apply(bank: Cartridge, next: number) {
    if (!alive.current) return;
    const state = useAppStore.getState();
    if (!state.applyDx7Banks(binding, generation.current, { ...binding.dx7Banks, [slot]: bank })) {
      setError(t.stale); return;
    }
    onStored(slot, next);
  }
  function load(bank: Cartridge, index: number) {
    const commit = () => apply(bank, index + 1);
    if (destination) confirmDelete(t.load, undefined, commit, t.overwrite + " " + numberLabel(slot) + " · " + destination.name);
    else commit();
  }
  async function store(value: string) {
    setWriting(true); setError("");
    try {
      const programs = destination ? await readPrograms(cartridgeBlob(destination.data)) : emptyBank();
      const name = destination?.name ?? "DX7 " + numberLabel(slot) + ".syx";
      const previous = programs[program - 1];
      programs[program - 1] = value;
      const bank = { name, data: await encodeBank(programs, destination) };
      if (!alive.current) return;
      if (destination) confirmDelete(t.replaceSlot, undefined, () => apply(bank, program),
        t.replace + " " + name + " · " + numberLabel(program) + " · " + programName(previous));
      else apply(bank, program);
    } catch { if (alive.current) setError(t.failed); }
    finally { if (alive.current) setWriting(false); }
  }
  const field = "block max-w-48 rounded border border-slate-600 bg-slate-950 px-2 py-1 text-sm text-slate-100";
  const destinationControls = (banks: boolean) => <div className="flex flex-wrap items-end gap-2 text-xs text-slate-300">
    <label>{t.slot}<select className={field} value={slot} disabled={locked} onChange={e => setSlot(Number(e.target.value))}>
      {Array.from({ length: 16 }, (_, i) => <option key={i} value={i + 1}>
        {numberLabel(i + 1)} · {bankName(binding.dx7Banks?.[i + 1]?.name ?? t.newSlot)}
      </option>)}
    </select></label>
    {!banks && <label>{t.program}<select className={field} value={program} disabled={locked} onChange={e => setProgram(Number(e.target.value))}>
      {Array.from({ length: 32 }, (_, i) => <option key={i} value={i + 1}>{numberLabel(i + 1)}</option>)}
    </select></label>}
  </div>;
  const keyboard = <div className="flex flex-wrap items-center gap-4 text-xs text-slate-200">
    <button type="button" className="rounded border border-cyan-600 px-3 py-1.5 text-cyan-100 disabled:opacity-40"
      disabled={loading || writing || !transport} onClick={session ? transport?.stopInstruments : transport?.startInstruments}>
      {session ? t.stop : t.start}
    </button>
    {session && <div className="w-full max-w-lg sm:flex-1">
      <AuditionPlayer initialNote={60} disabled={!transport} pressNote={pressNote} language={language} />
    </div>}
    {(error || sessionError) && <span role="alert" className="text-rose-300">{error || sessionError}
      {session && error && <button onClick={() => setRetry(n => n + 1)} className="ml-2 underline">{t.retry}</button>}
    </span>}
  </div>;
  return <Dx7VoiceEditor node={draft.node} language={language} onChange={next => {
    // An unedited program 00 may use a different saved voice on each DX7 node.
    setVoice(typeof next === "string" ? next : draft.imported ?? null);
  }} onClose={onClose} rack={{ keyboard, destination: destinationControls, locked, running: !!session,
    index: draft.program - 1, bank: draft.bank, openBanks: draft.openBanks, store, load }} />;
}
