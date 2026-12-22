import { affectedPatterns } from "./lineupScope";
import { ReferenceControls } from "./SingerReference";
import { useState } from "react";
import type { SingerConfig, SingerHarmony, HarmonyPart } from "../../lib/singer";
import { lineup, partKey, singerLayout, sizeChange } from "../../lib/singerChoir";
import { SEQUENCER_MODE_OPTIONS, SEQUENCER_SCALE_ROOTS } from "../../lib/sequencer";
import type { VocalCopy } from "./vocalCopy";

const presets = {
  thirdUp: [2],
  thirdDown: [-2],
  fifthUp: [4],
  fifthDown: [-4],
  octaveUp: [12],
  octaveDown: [-12],
  octaves: [12, -12],
  threePart: [2, -2],
  triad: [2, 4],
  fourPart: [2, 4, -7],
};
type Preset = keyof typeof presets;
const names = Object.keys(presets) as Preset[];
const methodFor = (key: Preset) => (key.startsWith("octave") ? "chromatic" : "diatonic");

export function HarmonyControls({
  owner,
  config,
  count,
  copy,
  save,
}: {
  owner: string;
  config: SingerConfig;
  count: number;
  copy: VocalCopy;
  save: (value: SingerConfig) => void;
}) {
  const h = config.harmony;
  const roster = lineup(config, owner);
  const [raised, setRaised] = useState(0);
  const [customEditor, setCustomEditor] = useState(false);
  const enabled = h?.parts.filter((p) => !h.enabledPartIds || h.enabledPartIds.includes(p.partId!)) ?? [];
  const preset =
    !h || enabled.length === 1
      ? "unison"
      : customEditor
        ? "custom"
        : (names.find(
            (k) =>
              methodFor(k) === h.method &&
              [0, ...presets[k]].join() === enabled.map((p) => p.interval).join(),
          ) ?? "custom");
  const projected = sizeChange(config, count, owner);
  const { rows, active } = singerLayout(projected);
  const live = projected.harmony;
  const liveIds = live?.activationOrder?.filter((id) => live.enabledPartIds!.includes(id)).slice(0, count);
  function enable(index: number, action: "off" | "on" | "priority") {
    const next = lineup(config, owner);
    const id = next.parts[index].partId!;
    const first = next.parts[0].partId!;
    next.enabledPartIds = next.enabledPartIds!.filter((k) => k !== id);
    if (action !== "off") next.enabledPartIds.push(id);
    if (action === "priority")
      next.activationOrder = [first, id, ...next.activationOrder!.filter((k) => k !== first && k !== id)];
    const n = action === "on" ? Math.max(count, next.enabledPartIds.length) : count;
    if (n > count && !window.confirm(copy("restoreCount") + " " + n + "?")) return;
    save(sizeChange({ ...config, harmony: next }, n, owner));
  }
  function retire(index: number, name: string) {
    const next = lineup(config, owner);
    const id = next.parts[index].partId!;
    const patterns = affectedPatterns(owner, id);
    if (patterns.length) return window.alert(copy("resetBeforeRemoval") + "\n" + patterns.join("\n"));
    if (!window.confirm(copy("sharedRack") + "\n" + copy("removeSlot") + " · " + name + "?")) return;
    next.parts.splice(index, 1);
    next.activationOrder = next.activationOrder!.filter((k) => k !== id);
    next.enabledPartIds = next.enabledPartIds!.filter((k) => k !== id);
    commit(next);
  }
  function commit(next?: SingerHarmony) {
    const value = { ...config };
    if (!next && h) {
      next = lineup(config, owner);
      next.enabledPartIds = [next.parts[0].partId!];
    }
    if (!next) return;
    const adding = h && next.parts.length > h.parts.length;
    if (adding && next.version === 1) {
      const updated = lineup(config, owner);
      next = { ...updated, parts: [...updated.parts, next.parts[next.parts.length - 1]] };
    }
    if (adding && next.version === 2 && !next.parts[next.parts.length - 1]?.partId) {
      const id = crypto.randomUUID();
      next.parts[next.parts.length - 1] = {
        ...next.parts[next.parts.length - 1]!,
        partId: id,
        memberIds: [crypto.randomUUID()],
      };
      next.enabledPartIds = [...next.enabledPartIds!, id];
      next.activationOrder = [...next.activationOrder!, id];
    }
    value.harmony = next;
    const n = config.count ?? 1;
    const minimum = adding || !h ? (next.enabledPartIds?.length ?? next.parts.length) : 1;
    setRaised(n < minimum ? minimum : 0);
    save(sizeChange(value, Math.max(n, minimum), owner));
  }
  function selectPreset(key: string) {
    setCustomEditor(key === "custom");
    if (key === "unison") return commit();
    if (key === "custom" && h) return;
    const custom = key === "custom";
    const name = key as Preset;
    const offsets = custom ? [1] : presets[name];
    const method = custom ? "diatonic" : methodFor(name);
    if (h) {
      const next = lineup(config, owner);
      const roles = [0, ...offsets];
      const pool = next.parts.slice();
      const matches = roles.map((offset) => {
        const match = pool.findIndex((p) => p.interval === offset);
        return match < 0 ? undefined : pool.splice(match, 1)[0];
      });
      const chosen = roles.map((interval, i) => {
        const keep = matches[i] ?? pool.shift();
        return keep
          ? { ...keep, interval }
          : { interval, levelDb: -3, partId: crypto.randomUUID(), memberIds: [crypto.randomUUID()] };
      });
      if (method === "diatonic" && pool.some((p) => Math.abs(p.interval) > 14))
        return window.alert(copy("inactivePart") + " · " + copy("interval") + " ±14");
      const summary = chosen.map((p) => (p.label ?? p.partId) + " → " + p.interval).join("\n");
      if (
        (pool.length ||
          chosen.some((p) =>
            h.parts.some((q, i) => partKey(q, i) === p.partId && q.interval !== p.interval),
          )) &&
        !window.confirm(copy("sharedRack") + "\n" + copy("partMap") + "\n" + summary)
      )
        return;
      next.parts = [...chosen, ...pool];
      next.enabledPartIds = chosen.map((p) => p.partId!);
      next.activationOrder = next.parts.map((p) => p.partId!);
      next.method = method;
      if (method !== "diatonic") delete next.scale;
      return save(sizeChange({ ...config, harmony: next }, Math.max(count, chosen.length), owner));
    }
    commit({
      version: 1,

      method,

      parts: [0, ...offsets].map((interval, i) => ({ levelDb: i ? -3 : 0, interval })),
    });
  }
  function update(index: number, change: Partial<HarmonyPart>) {
    if (!h) return;
    const next = change.label !== undefined || change.color ? lineup(config, owner) : h;
    const parts = next.parts.slice();
    parts[index] = { ...parts[index], ...change };
    if (!parts[index].voiceDigest) delete parts[index].voiceDigest;
    if (!parts[index].label) delete parts[index].label;
    commit({ ...next, parts });
  }
  const limit = h?.method === "diatonic" ? 14 : 24;
  const intervals = Array.from({ length: limit * 2 + 1 }, (_, i) => i - limit).filter((n) => n !== 0);
  const free = (n: number) => !h?.parts.some((p) => p.interval === n);
  const addOffset = [2, -2, 4, -4, 7, -7].find(free)!;
  const scale = h?.scale;
  return (
    <div className="singer-harmony">
      <label>
        {copy("harmony")}
        <select
          value={preset}
          disabled={!config.voices.length}
          onChange={(e) => selectPreset(e.target.value)}
        >
          <option value="unison">{copy("unison")}</option>
          {names.map((k) => (
            <option key={k} value={k}>
              {copy(k)}
            </option>
          ))}
          <option value="custom">{copy("custom")}</option>
        </select>
      </label>
      {roster.parts.some((p) => p.memberIds!.length > 1) && (
        <details className="text-xs">
          <summary>{copy("rank")}</summary>
          <small>{copy("sharedRack")}</small>
          {roster.parts.map((p, i) => {
            const order = p.memberOrder ?? p.memberIds!;
            if (order.length < 2) return null;
            const live = projected.harmony
              ? (rows[roster.parts.filter((x) => !liveIds || liveIds.includes(x.partId!)).indexOf(p)]
                  ?.length ?? 0)
              : count;
            return (
              <div key={p.partId}>
                <b>{p.label || (i ? copy("part") + " " + (i + 1) : copy("melody"))}</b>
                {order.map((id, j) => (
                  <div key={id} className="flex justify-between gap-1">
                    <span>
                      {copy("individual")} {p.memberIds!.indexOf(id) + 1}{" "}
                      {j >= live ? " · " + copy("inactivePart") : ""}
                    </span>
                    <button
                      type="button"
                      disabled={!j}
                      onClick={() => {
                        const next = lineup(config, owner);
                        next.parts[i].memberOrder = [id, ...order.filter((x) => x !== id)];
                        save(sizeChange({ ...config, harmony: next }, count, owner));
                      }}
                    >
                      {copy("priority")}
                    </button>
                  </div>
                ))}
              </div>
            );
          })}
        </details>
      )}
      {h && (
        <>
          {raised === config.count && (
            <p role="status" className="text-amber-200">
              {copy("raised")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <label>
              {copy("method")}
              <select
                value={h.method}
                onChange={(e) => {
                  const method = e.target.value as SingerHarmony["method"];
                  const parts = h.parts.map((p) => ({ ...p }));
                  if (method === "diatonic") {
                    const occupied = new Set(parts.map((p) => p.interval));
                    for (const p of parts)
                      if (Math.abs(p.interval) > 14) {
                        p.interval = Array.from(
                          { length: 14 },
                          (_, i) => (14 - i) * Math.sign(p.interval),
                        ).find((n) => !occupied.has(n))!;
                        occupied.add(p.interval);
                      }
                  }
                  const next = { ...h, method, parts };
                  delete next.scale;
                  commit(next);
                }}
              >
                <option value="diatonic">{copy("diatonic")}</option>
                <option value="chromatic">{copy("chromatic")}</option>
              </select>
            </label>
            {h.method === "diatonic" && (
              <label>
                {copy("scale")}
                <select
                  value={scale ? "custom" : "follow"}
                  onChange={(e) => {
                    const next = { ...h };
                    if (e.target.value === "custom") next.scale = { root: "C", mode: "ionian" };
                    else delete next.scale;
                    commit(next);
                  }}
                >
                  <option value="follow">{copy("follow")}</option>
                  <option value="custom">{copy("custom")}</option>
                </select>
              </label>
            )}
          </div>
          {scale && (
            <div className="flex gap-2">
              <label>
                {copy("root")}
                <select
                  value={scale.root}
                  onChange={(e) =>
                    commit({ ...h, scale: { ...scale, root: e.target.value as typeof scale.root } })
                  }
                >
                  {SEQUENCER_SCALE_ROOTS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {copy("scaleMode")}
                <select
                  value={scale.mode}
                  onChange={(e) =>
                    commit({ ...h, scale: { ...scale, mode: e.target.value as typeof scale.mode } })
                  }
                >
                  {SEQUENCER_MODE_OPTIONS.map((m, i) => (
                    <option value={m.value} key={m.value}>
                      {copy("modes").split(",")[i]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <ReferenceControls owner={owner} h={h} copy={copy} commit={commit} />
          <small>{copy("sharedRack")}</small>
          {h.parts.map((p, i) => {
            const id = partKey(p, i);
            const audible = !liveIds || liveIds.includes(id);
            const index = liveIds ? h.parts.filter((q, j) => liveIds.includes(partKey(q, j))).indexOf(p) : i;
            const name = i ? copy("part") + " " + (i + 1) : copy("melody");
            return (
              <div className="harmony-row" key={id} role="group" aria-label={name}>
                <div className="flex items-center gap-2">
                  <strong className="text-teal-200">{name}</strong>
                  <span className="ml-auto text-slate-300">
                    {audible ? copy("count") + " · " + rows[index]?.length : copy("inactivePart")}
                  </span>
                  {i > 0 && !audible && h.parts.length > 2 && (
                    <button type="button" onClick={() => retire(i, p.label ?? name)}>
                      {copy("removeSlot")}
                    </button>
                  )}
                  {i > 0 && !audible && (
                    <button type="button" onClick={() => enable(i, "on")}>
                      {copy("reactivate")}
                    </button>
                  )}
                  {i > 0 && count > 1 && enabled.length > count && enabled.includes(p) && (
                    <button type="button" onClick={() => enable(i, "priority")}>
                      {copy("priority")}
                    </button>
                  )}
                  {i > 0 && enabled.includes(p) && (
                    <button
                      type="button"
                      aria-label={copy("removePart") + " " + (i + 1)}
                      onClick={() => enable(i, "off")}
                    >
                      ×
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {i > 0 && (
                    <label>
                      {copy("interval")}
                      <select
                        value={p.interval}
                        onChange={(e) => update(i, { interval: Number(e.target.value) })}
                      >
                        {intervals
                          .filter((n) => free(n) || p.interval === n)
                          .map((n) => (
                            <option key={n} value={n}>
                              {h.method === "chromatic"
                                ? (n > 0 ? "+" : "") + n
                                : (n > 0 ? "↑ " : "↓ ") + copy("degrees").split(",")[Math.abs(n)]}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <label>
                    {copy("bank")}
                    <select
                      value={p.voiceDigest ?? ""}
                      onChange={(e) => update(i, { voiceDigest: e.target.value })}
                    >
                      <option value="">{copy("mixed")}</option>
                      {config.voices.map((v) => (
                        <option value={v.digest} key={v.digest}>
                          {v.bankId} {v.version}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="flex gap-1">
                  <input
                    key={p.label ?? ""}
                    aria-label={name + " · " + copy("custom")}
                    className="min-w-0 flex-1"
                    defaultValue={p.label}
                    placeholder={name}
                    maxLength={32}
                    onBlur={(e) => {
                      if (e.target.value !== (p.label ?? "")) update(i, { label: e.target.value });
                    }}
                  />
                  <input
                    key={p.color ?? "rgb"}
                    aria-label={name + " · RGB"}
                    type="color"
                    defaultValue={p.color ?? ["#67e8f9", "#5eead4", "#fbbf24", "#c4b5fd"][i]}
                    onBlur={(e) => {
                      if (e.target.value !== e.target.defaultValue) update(i, { color: e.target.value });
                    }}
                  />
                </div>
                <PartLevel
                  value={p.levelDb}
                  label={copy("level")}
                  save={(levelDb) => update(i, { levelDb })}
                />
              </div>
            );
          })}
          {h.parts.length < 4 && (
            <button
              type="button"
              onClick={() => commit({ ...h, parts: [...h.parts, { interval: addOffset, levelDb: -3 }] })}
            >
              + {copy("addPart")}
            </button>
          )}
          <p className="text-slate-300">
            {copy("parts")} · {h.parts.length} &nbsp; {copy("activeVoices")} · {active.length}
          </p>
        </>
      )}
    </div>
  );
}

function PartLevel({ value, label, save }: { value: number; label: string; save: (n: number) => void }) {
  const [draft, setDraft] = useState<number>();
  const commit = () => {
    if (draft !== undefined && draft !== value) save(draft);
    setDraft(undefined);
  };
  return (
    <label className="flex items-center gap-2">
      {label}
      <input
        type="range"
        className="min-w-0 flex-1"
        min={-36}
        max={0}
        step={0.5}
        value={draft ?? value}
        aria-label={label}
        onChange={(e) => setDraft(e.target.valueAsNumber)}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        onPointerCancel={() => setDraft(undefined)}
      />
      <span className="w-14 text-right tabular-nums">{(draft ?? value).toFixed(1)} dB</span>
    </label>
  );
}
