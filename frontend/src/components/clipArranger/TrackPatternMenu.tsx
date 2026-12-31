import { useMemo, useRef, useState, type ReactNode } from "react";
import { Layers, LockKeyhole, X } from "lucide-react";
import { workingArrangement } from "../../lib/clipArranger/editSession";
import { arrangementTimings } from "../../lib/clipArranger/migration";
import type { ClipLane, PatternTiming } from "../../lib/clipArranger/model";
import { patternUsage, pendingPatternDependencies, removeUnusedPatterns } from "../../lib/clipArranger/patternLibrary";
import { useStructureDraft } from "../../lib/clipArranger/structureStore";
import { confirmDelete } from "../../lib/confirmDelete";
import { patternSlotsBusy, stageArrangement } from "../../store/arrangementEdits";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage } from "../../types";
import { ArrangerContextMenu, type ArrangerMenuTarget } from "../sequencer/ArrangerContextMenu";
import { WorkspaceDialog } from "../sequencer/WorkspaceDialog";
import { shellCopy } from "../sequencer/WorkspacePanels";
import { clipButton, clipButtonClass } from "./buttonStyles";
import { clipCopy } from "./copy";
import { patternLibraryCopy } from "../../lib/clipArranger/patternLibraryCopy";

type Props = { lane: ClipLane; timing?: PatternTiming; name: string; language: GuiLanguage };

export function TrackPatternMenu({ children, addClip, ...props }: Props & { children: ReactNode; addClip?: () => void }) {
  const [target, setTarget] = useState<ArrangerMenuTarget | null>(null);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const c = patternLibraryCopy[props.language];
  const title = c.menu + " · " + props.name;
  const show = () => {
    const anchor = trigger.current!;
    const box = anchor.getBoundingClientRect();
    setTarget({ anchor, x: box.left, y: box.bottom });
  };
  return <>
    <div className="flex min-w-0 items-center gap-1" onContextMenu={event => {
      if ((event.target as Element).closest("input")) return;
      event.preventDefault();
      event.stopPropagation();
      setTarget({ anchor: trigger.current!, x: event.clientX, y: event.clientY });
    }} onKeyDown={event => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      event.preventDefault();
      event.stopPropagation();
      show();
    }}>
      <div className="min-w-0 flex-1 truncate">{children}</div>
      <button type="button" ref={trigger} data-track-menu aria-label={title} title={c.menu} aria-haspopup="menu"
        aria-expanded={!!target} className="shrink-0 rounded px-1.5 text-base leading-5 text-slate-300 hover:bg-slate-700" onClick={show}>
        ⋮
      </button>
    </div>
    {target && <ArrangerContextMenu target={target} title={title} onClose={() => setTarget(null)}>
      <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded px-2 py-2 text-left hover:bg-slate-800"
        onClick={() => { setTarget(null); trigger.current?.focus(); setOpen(true); }}>
        <Layers size={15} aria-hidden />{c.title}
      </button>
      {addClip && <button type="button" role="menuitem" className="w-full rounded px-2 py-2 text-left text-emerald-300 hover:bg-slate-800"
        onClick={() => { setTarget(null); addClip(); }}>＋ {clipCopy(props.language).add}</button>}
    </ArrangerContextMenu>}
    {open && <PatternManager {...props} close={() => setOpen(false)} />}
  </>;
}

function PatternManager({ lane, name, language, timing, close }: Props & { close: () => void }) {
  const c = patternLibraryCopy[language], labels = clipCopy(language);
  const [onlyUnused, setOnlyUnused] = useState(false);
  const [selected, setSelected] = useState(new Set<string>());
  const [error, setError] = useState("");
  const structure = useStructureDraft(s => s.draft);
  const drafts = useAppStore(s => s.clipDrafts);
  const audition = useAppStore(s => s.clipAuditionDraft);
  const busy = useAppStore(s => patternSlotsBusy(s, lane.id));
  const rows = useMemo(() => patternUsage(lane, timing, pendingPatternDependencies(lane.id, structure, drafts, audition)),
    [lane, timing, structure, drafts, audition]);
  const unused = rows.filter(row => row.status === "unused");
  const visible = onlyUnused ? unused : rows;
  const chosen = unused.filter(row => selected.has(row.pattern.id));

  function remove(batch: typeof rows) {
    const ids = new Set(batch.map(row => row.pattern.id));
    const names = batch.slice(0, 5).map(row => row.pattern.name).join(", ") + (batch.length > 5 ? " …" : "");
    confirmDelete(c.confirm, name, () => {
      const state = useAppStore.getState();
      const model = workingArrangement(state.sequencer);
      if (!model || !model.lanes.includes(lane)) return setError(labels.stale);
      if (patternSlotsBusy(state, lane.id)) return setError(c.busy);
      try {
        const pending = pendingPatternDependencies(lane.id, useStructureDraft.getState().draft, state.clipDrafts, state.clipAuditionDraft);
        const next = removeUnusedPatterns(model, lane.id, ids, arrangementTimings(state.sequencer)[lane.id], pending);
        if (!next) return setError(labels.stale);
        stageArrangement(next);
        close();
      } catch (e) { setError(e instanceof Error ? e.message : labels.error); }
    }, name + " · " + batch.length + " (" + names + "). " + c.review);
  }

  return <WorkspaceDialog wide title={c.title + " · " + name} onClose={close}>
    <button type="button" className="absolute right-4 top-4 rounded p-1 text-slate-300 hover:bg-slate-700"
      aria-label={shellCopy[language].close} onClick={close}><X size={16} aria-hidden /></button>
    <p className="mb-4 text-xs leading-relaxed text-slate-300">{c.hint}</p>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="font-semibold text-emerald-300">{c.unused} · {unused.length} / {rows.length}</span>
      <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-cyan-400"
        checked={onlyUnused} onChange={event => setOnlyUnused(event.target.checked)} />{c.filter}</label>
    </div>
    <div className="max-h-[44dvh] overflow-auto rounded-lg border border-slate-700">
      <table className="w-full table-fixed text-left text-xs">
        <thead className="sticky top-0 bg-slate-800 text-slate-300"><tr>
          <th className="w-1/2 px-3 py-2">{labels.pattern}</th>
          <th className="w-1/6 break-words px-1 py-2 text-right">{c.uses}</th>
          <th className="break-words px-3 py-2">{c.status}</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-800">
          {visible.map(({ pattern, status, occurrences }) => {
            const checked = status === "unused" && selected.has(pattern.id);
            return <tr key={pattern.id} className={checked ? "bg-cyan-400/10" : "bg-slate-900/50"}>
              <td className="p-0"><label className={"flex items-center gap-2 px-3 py-3 " + (status === "unused" ? "cursor-pointer" : "")}>
                {status === "unused"
                  ? <input type="checkbox" className="shrink-0 accent-cyan-400" checked={checked}
                    onChange={() => {
                      const next = new Set(selected);
                      if (checked) next.delete(pattern.id); else next.add(pattern.id);
                      setSelected(next);
                    }} />
                  : <LockKeyhole size={13} className="shrink-0 text-slate-500" aria-hidden />}
                <span className="min-w-0 break-words font-medium">{pattern.name}</span>
              </label></td>
              <td className="break-words px-1 text-right tabular-nums">{occurrences}</td>
              <td className={"break-words px-3 py-2 " + (status === "unused" ? "text-emerald-300" : "text-slate-400")}>{c[status]}</td>
            </tr>;
          })}
        </tbody>
      </table>
      {!visible.length && <p className="p-5 text-center text-sm text-slate-400">{rows.length ? c.none : c.empty}</p>}
    </div>
    {(busy || error) && <p role="alert" className="mt-3 text-xs text-amber-200">{busy ? c.busy : error}</p>}
    <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
      <button type="button" className={clipButtonClass("remove") + " mr-auto"} disabled={busy || !unused.length}
        onClick={() => remove(unused)}>{c.all}</button>
      <button type="button" className={clipButton} onClick={close}>{labels.cancel}</button>
      <button type="button" className={clipButtonClass("remove")} disabled={busy || !chosen.length}
        onClick={() => remove(chosen)}>{c.selected} ({chosen.length})</button>
    </div>
  </WorkspaceDialog>;
}
