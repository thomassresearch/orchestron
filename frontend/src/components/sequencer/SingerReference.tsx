import {affectedPatterns} from "./lineupScope";
import { useMemo } from "react";
import { useAppStore } from "../../store/useAppStore";
import { useArrangementEdits, workingSequencer } from "../../lib/clipArranger/editSession";
import { guideChoices, selectedGuide } from "../../lib/singerReference";
import type { SingerHarmony, SingerReference } from "../../lib/singer";
import type { VocalCopy } from "./vocalCopy";

function slotKey(slot: { patternId: string } | { padIndex: number }) {
  return "patternId" in slot ? "pattern:" + slot.patternId : "pad:" + slot.padIndex;
}

export function ReferenceControls({
  owner,
  h,
  copy,
  commit,
}: {
  owner: string;
  h: SingerHarmony;
  copy: VocalCopy;
  commit: (next: SingerHarmony) => void;
}) {
  const seq = useAppStore((s) => s.sequencer);
  const bindings = useAppStore((s) => s.sequencerInstruments);
  const session = useArrangementEdits((s) => s.session);
  const choices = useMemo(
    () => guideChoices(workingSequencer(seq, session), bindings, owner),
    [seq, session, bindings, owner],
  );
  const ref = h.reference;
  const { track, pattern } = selectedGuide(choices, ref);
  function change(next?: SingerReference) {
    const result = { ...h };
    if (next) result.reference = next;
    else delete result.reference;
    commit(result);
  }
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <label>
          {copy("reference")}
          <select
            value={track ? track.kind + ":" + track.id : ref ? "lost" : ""}
            onChange={(e) => {
              if (e.target.value === "") return change();
              const c = choices.find((t) => t.kind + ":" + t.id === e.target.value);
              if (!c) return;
              // Only choose a default on an explicit track change. Clearing a pinned
              // pattern must keep the same identity through edits and Undo.
              const initial = c.patterns.find((p) => p.hasNotes) ?? c.patterns[0];
              change({
                trackId: c.id,
                kind: c.kind,
                interpretation: ref?.interpretation ?? "bass",
                ...initial.slot,
              });
            }}
          >
            <option value="">{copy("scaleOnly")}</option>
            {ref && !track && (
              <option value="lost" disabled>
                ⚠ {ref.trackId}
              </option>
            )}
            {choices.map((c) => (
              <option key={c.id} value={c.kind + ":" + c.id}>
                {c.name} · {copy(c.kind === "score" ? "scoreGuide" : "stepGuide")}
              </option>
            ))}
          </select>
        </label>
        {ref && track && (
          <label>
            {copy("referencePattern")}
            <select
              value={pattern ? slotKey(pattern.slot) : "lost"}
              onChange={(e) => {
                const next = track.patterns.find((p) => slotKey(p.slot) === e.target.value);
                if (!next) return;
                change({
                  trackId: track.id,
                  kind: track.kind,
                  interpretation: ref.interpretation,
                  ...next.slot,
                });
              }}
            >
              {!pattern && (
                <option value="lost" disabled>
                  ⚠ {ref.patternId ?? "#" + ((ref.padIndex ?? 0) + 1)}
                </option>
              )}
              {track.patterns.map((p) => (
                <option key={slotKey(p.slot)} value={slotKey(p.slot)}>
                  {p.hasNotes ? p.name : p.name + " · " + copy("noGuideNotes")}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {ref && !pattern && (
        <p className="text-amber-200" role="alert">
          {copy("missingGuide")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {ref && (
          <label>
            {copy("interpret")}
            <select
              value={ref.interpretation}
              onChange={(e) =>
                change({ ...ref, interpretation: e.target.value as SingerReference["interpretation"] })
              }
            >
              <option value="bass">{copy("bass")}</option>
              <option value="chords">{copy("chords")}</option>
            </select>
          </label>
        )}
        <label>
          {copy("leading")}
          <select
            value={h.voiceLeading ?? "parallel"}
            onChange={(e) => commit({ ...h, voiceLeading: e.target.value as SingerHarmony["voiceLeading"] })}
          >
            {(["parallel", "smooth", "adaptive"] as const).map((m) => (
              <option key={m} value={m}>
                {copy(m)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {ref&&<button type="button" onClick={()=>{
        const pending=affectedPatterns(owner);
        if(pending.length)return window.alert(copy("freezeOther")+"\n"+pending.join("\n"));
        if(window.confirm(copy("sharedRack")+" · "+copy("detachFrozen")+"?")) change();
      }}>{copy("detachFrozen")}</button>}
      {pattern && (pattern.hasNotes
        ? <p className="text-slate-300">{copy("guideHelp")}</p>
        : <p role="alert" className="text-amber-200">{copy("guideEmpty")}</p>)}
      {h.voiceLeading && h.voiceLeading !== "parallel" && (
        <p className="text-slate-300">{copy("leadingHelp")}</p>
      )}
    </>
  );
}
