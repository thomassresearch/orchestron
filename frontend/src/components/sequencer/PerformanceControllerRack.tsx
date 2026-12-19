import { controllerChannel } from "../../lib/effectMidi";
import { effectMidiCopy } from "../../lib/effectMidiCopy";
import { AutomationControl } from "../AutomationControl";
import { rackKey } from "../../lib/liveAutomation";
import { useMemo } from "react";
import { controllerGroupGrid, groupControllers, layoutControllerGroups, CONTROL_WIDTH, RACK_GAP } from "../../lib/rackLayout";
import { useRackGeometry } from "./useRackGeometry";
import { controllerTimingKey, performanceControllerCopy } from "../../lib/performanceControllerCopy";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage, PatchListItem, SequencerInstrumentBinding } from "../../types";
import { PerformanceControllerKnob } from "./PerformanceControllerKnob";
import { PerformanceControllerDiscrete } from "./PerformanceControllerDiscrete";
import { vocalCopy } from "./vocalCopy";
import { Dx7BankRack } from "./Dx7BankRack";

export function PerformanceControllerRack({ binding, patch, language, running = false }: {
  binding: SequencerInstrumentBinding; patch?: PatchListItem; language: GuiLanguage; running?: boolean;
}) {
  const midi = effectMidiCopy[language];
  const setChannel = useAppStore(s => s.setPerformanceControllerChannel);
  const automatic = useAppStore(s => controllerChannel({ ...binding, controllerMidiChannel: "auto" }, s.sequencerInstruments, s));
  const channel = useAppStore(s => controllerChannel(binding, s.sequencerInstruments, s));
  const setCC = useAppStore((state) => state.setPerformanceControllerMidiCC);
  const setValue = useAppStore((state) => state.setPerformanceControllerValue);
  const copy = performanceControllerCopy(language);
  const definitions = patch?.performance_controllers?.filter(d => !d.dx7_role).map(d =>
    patch.has_singer && /^__singer_width_*$/.test(d.node_id) && d.label === "Stereo width" ? { ...d, label: vocalCopy(language)("width") } : d) ?? [];
  const dx7Definitions = patch?.performance_controllers?.some(def => def.dx7_role === "bank") ? patch.performance_controllers : undefined;
  const contentKey = JSON.stringify([language, definitions, !!patch?.always_on, !!dx7Definitions]);
  const { ref, width, metrics } = useRackGeometry(contentKey);
  const groups = useMemo(() => groupControllers((JSON.parse(contentKey) as [string, typeof definitions])[1]), [contentKey]);
  const layout = useMemo(() => width ? layoutControllerGroups(groups, width, metrics) : null, [groups, width, metrics]);
  const grid = useMemo(() => layout ? controllerGroupGrid(layout) : null, [layout]);
  const controllers = definitions.length || binding.performanceControllerNotice ? <div className="mt-3 min-w-0 flex-[1_1_6rem] border-t border-slate-600/50 pt-2">
    {patch?.always_on && definitions.some(d => !d.error && d.update_mode === "live") &&
      <label className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-300" title={midi.help}>
        {midi.label}
        <select className="rounded border border-slate-600 bg-slate-950 px-2 py-1 text-cyan-100"
          aria-label={midi.label} value={binding.controllerMidiChannel ?? "auto"}
          onChange={e => setChannel(binding.id, e.target.value === "auto" || e.target.value === "off" ? e.target.value : Number(e.target.value))}>
          <option value="auto">{midi.auto} ({automatic})</option>
          {Array.from({ length: 16 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          <option value="off">{midi.off}</option>
        </select>
      </label>}
    <div ref={ref} className="grid min-w-0 max-w-full items-baseline" style={{ gridTemplateColumns: grid?.columns, rowGap: RACK_GAP }} aria-label={copy.title}>
      {groups.map((group, index) => {
        const Group = group.name ? "fieldset" : "div";
        return <Group key={group.name} data-controller-group={group.name} className={group.name ? "m-0 min-w-0 max-w-full shrink-0 rounded border border-slate-500/70 px-2 pb-2" : "min-w-0 max-w-full shrink-0"}
          style={{ width: layout?.items[index].width ?? "100%", ...grid?.items[index] }}>
          {group.name && <legend className="max-w-full break-words px-1 text-xs text-slate-300 [overflow-wrap:anywhere]">{group.name}</legend>}
          <div data-controller-grid className="grid items-stretch gap-x-2 gap-y-4" style={{ gridTemplateColumns: `repeat(${layout?.items[index].columns ?? 1}, ${metrics.controlWidth ?? CONTROL_WIDTH}px)` }}>
            {group.controllers.map((definition) => {
              const Control = definition.controller_type === "integer" || definition.controller_type === "bool" ? PerformanceControllerDiscrete : PerformanceControllerKnob;
              const cc = binding.performanceControllerMidiCCs?.[definition.node_id];
              const initial = binding.performanceControllerValues?.[definition.node_id] ?? definition.default;
              const disabled = !!definition.error || (binding.midiChannel === 0 && definition.update_mode !== "live");
              return <div key={definition.node_id} data-rack-controller-tile style={{ minHeight: metrics.controlHeight }} className="flex flex-none flex-col gap-2">
                <AutomationControl control={rackKey(binding.id, definition.node_id)} channel={channel}
                  cc={disabled || !channel ? undefined : cc} initial={initial} language={language}
                  format={v => definition.controller_type === "bool" ? (v ? copy.on : copy.off) :
                    definition.controller_type === "integer" ? String(v) : String(Number(v.toPrecision(5)))}
                  capture={v => setValue(binding.id, definition.node_id, v)}>
                  {({ value, title, menu }) => <>
                    <div data-performance-controller={definition.node_id}>
                      <Control definition={definition} editorOwner={`binding:${binding.id}`}
                        initial={cc != null ? initial : undefined} value={value} title={title} language={language}
                        onChange={(v) => setValue(binding.id, definition.node_id, v)} onReset={() => setValue(binding.id, definition.node_id, null)} />
                    </div>
                    <div data-rack-controller-footer className="mt-auto flex flex-col gap-1 text-[10px] text-slate-400" title={disabled ? (definition.error ? copy.invalid : midi.live) : copy.midiHelp}>
                      {!definition.error && <span title={definition.update_mode === "mixed" ? copy.mixedHelp : copy.continuous}
                        className={definition.update_mode === "live" ? "text-emerald-300" : "text-amber-200"}>
                        {copy[controllerTimingKey(definition.update_mode, !!patch?.always_on)]}
                      </span>}
                      <span className="flex h-5 items-center justify-between">{copy.midiCC}{menu}</span>
                      {disabled && <span>{definition.error ? copy.invalid : midi.live}</span>}
                      <select aria-label={`${definition.label} · ${copy.midiCC}`} disabled={disabled}
                        className="w-full rounded border border-slate-600 bg-slate-950 px-1 py-1 text-xs text-cyan-100 disabled:opacity-40"
                        value={binding.performanceControllerMidiCCs?.[definition.node_id] ?? ""}
                        onChange={event => setCC(binding.id, definition.node_id, event.target.value === "" ? null : Number(event.target.value))}>
                        <option value="">{copy.off}</option>
                        {Array.from({ length: 50 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
                      </select>
                    </div>
                  </>}
                </AutomationControl>
              </div>;
            })}
          </div>
        </Group>;
      })}
    </div>
    {definitions.some((definition) => definition.error) && <p role="alert" className="mt-2 text-xs text-rose-300">{copy.invalid}</p>}
    {binding.performanceControllerNotice && <p role="status" className="mt-2 text-xs text-amber-200">{copy.reconciled}</p>}
  </div> : null;
  if (!dx7Definitions) return controllers;
  return <div className="flex min-w-0 flex-wrap items-start gap-x-3">
    <Dx7BankRack key={binding.id + binding.patchId} binding={binding} language={language}
      definitions={dx7Definitions} patchRevision={patch?.updated_at} running={running} />
    {controllers}
  </div>;
}

export function PerformanceControllerSyncStatus({ language }: { language: GuiLanguage }) {
  const error = useAppStore((state) => state.performanceControllerSyncError);
  const flush = useAppStore((state) => state.flushPerformanceControllers);
  const copy = performanceControllerCopy(language);
  if (!error) return null;
  return <div role="alert" className="mt-2 text-xs text-rose-300">{copy.sync}: {error}
    <button type="button" className="ml-2 rounded border border-rose-400 px-2 py-1" onClick={() => void flush().catch(() => undefined)}>{copy.retry}</button>
  </div>;
}
