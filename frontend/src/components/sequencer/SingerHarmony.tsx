import { ReferenceControls } from "./SingerReference";
import { useState } from "react";
import type { SingerConfig, SingerHarmony, HarmonyPart } from "../../lib/singer";
import { singerLayout, sizeChange } from "../../lib/singerChoir";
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
  const [raised, setRaised] = useState(0);
  const [customEditor, setCustomEditor] = useState(false);
  const preset = !h
    ? "unison"
    : customEditor
      ? "custom"
      : (names.find(
          (k) =>
            methodFor(k) === h.method && [0, ...presets[k]].join() === h.parts.map((p) => p.interval).join(),
        ) ?? "custom");
  const { rows, active } = singerLayout(sizeChange(config, count));
  function commit(next?: SingerHarmony) {
    const value = { ...config };
    if (next && next.parts.length > 1) value.harmony = next;
    else delete value.harmony;
    const n = config.count ?? 1;
    const minimum = value.harmony?.parts.length ?? 1;
    setRaised(n < minimum ? minimum : 0);
    save(sizeChange(value, Math.max(n, minimum)));
  }
  function selectPreset(key: string) {
    setCustomEditor(key === "custom");
    if (key === "unison") return commit();
    if (key === "custom" && h) return;
    const custom = key === "custom";
    const name = key as Preset;
    const offsets = custom ? [1] : presets[name];
    const method = custom ? "diatonic" : methodFor(name);
    commit({
      version: 1,
      ...(h?.reference && { reference: h.reference }),
      ...(h?.voiceLeading && { voiceLeading: h.voiceLeading }),
      method,
      ...(method === "diatonic" && h?.scale ? { scale: h.scale } : {}),
      parts: [0, ...offsets].map((interval, i) => ({ levelDb: i ? -3 : 0, ...h?.parts[i], interval })),
    });
  }
  function update(index: number, change: Partial<HarmonyPart>) {
    if (!h) return;
    const parts = h.parts.slice();
    parts[index] = { ...parts[index], ...change };
    if (!parts[index].voiceDigest) delete parts[index].voiceDigest;
    commit({ ...h, parts });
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
          {h.parts.map((p, i) => {
            const name = i ? copy("part") + " " + (i + 1) : copy("melody");
            return (
              <div className="harmony-row" key={i} role="group" aria-label={name}>
                <div className="flex items-center gap-2">
                  <strong className="text-teal-200">{name}</strong>
                  <span className="ml-auto text-slate-300">
                    {copy("count")} · {rows[i].length}
                  </span>
                  {i > 0 && (
                    <button
                      type="button"
                      aria-label={copy("removePart") + " " + (i + 1)}
                      onClick={() => commit({ ...h, parts: h.parts.filter((_, j) => i !== j) })}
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
