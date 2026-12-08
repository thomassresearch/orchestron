import { useState, useMemo } from "react";
import { capture, maxStates, recall, type Bank, type Banks } from "../../lib/markovPresets";
import type { Chain } from "../../lib/markov";
import type { MarkovCopy } from "../../lib/markovCopy";
import { useAppStore } from "../../store/useAppStore";

export function MarkovBank({
  levels,
  bank,
  keys,
  chain,
  off,
  copy: c,
  load,
}: {
  levels?: Record<string, number>;
  bank: Bank;
  keys: string[];
  chain: Chain;
  off: string[];
  copy: MarkovCopy;
  load: (rows: number[][], off: string[], levels: Record<string, number>) => void;
}) {
  const banks = useAppStore((s) => s.markovPresets);
  const [slot, setSlot] = useState(0),
    [name, setName] = useState<string>(),
    [pending, ask] = useState(""),
    [status, report] = useState("");
  const current = banks?.[bank][slot],
    rows = useMemo(() => current && recall(current, keys), [current, keys]);
  const title = bank === "melody" ? c.pitch : c.rhythm;
  function write(clear: boolean) {
    const next: Banks = banks
      ? { ...banks }
      : { melody: Array(10).fill(null), duration: Array(10).fill(null) };
    next[bank] = next[bank].slice();
    next[bank][slot] = clear
      ? null
      : capture(
          (name ?? current?.name)?.trim() || title + " " + (slot + 1),
          keys,
          off,
          chain,
          keys.map((k) => levels?.[k] ?? 100),
        );
    useAppStore.setState({
      markovPresets: next.melody.some(Boolean) || next.duration.some(Boolean) ? next : undefined,
    });
    ask("");
    setName(undefined);
    report(clear ? c.empty : c.stored);
  }
  return (
    <div className="mk-bank" title={c.bankHelp}>
      <div className="mk-slots" aria-label={c.presets}>
        {Array.from({ length: 10 }, (_, i) => {
          const p = banks?.[bank][i],
            ok = p && p.keys.length === keys.length && p.keys.every((k) => keys.includes(k));
          return (
            <button
              key={i}
              type="button"
              aria-pressed={i === slot}
              title={p?.name ?? c.empty}
              aria-label={
                title + " " + (i + 1) + " · " + (p?.name ?? c.empty) + (p && !ok ? " · " + c.mismatch : "")
              }
              onClick={() => {
                setSlot(i);
                setName(undefined);
                ask("");
                report("");
              }}
            >
              {i + 1}
              <span style={{ color: ok ? "#73dec2" : "#ecc782" }}>{p ? (ok ? " ●" : " △") : ""}</span>
            </button>
          );
        })}
      </div>
      <div className="mk-tools">
        <input
          aria-label={title + " · " + c.presets}
          maxLength={64}
          placeholder={c.presets}
          value={name ?? current?.name ?? ""}
          onChange={(e) => {
            setName(e.target.value);
            report("");
            ask("");
          }}
        />
        <button
          type="button"
          disabled={!rows}
          onClick={() => {
            if (current && rows) {
              load(
                rows,
                current.off,
                Object.fromEntries(current.keys.map((k, i) => [k, current.activity?.[i] ?? 100])),
              );
              report(c.recalled);
              ask("");
              setName(undefined);
            }
          }}
        >
          {c.recall}
        </button>
        <button
          type="button"
          disabled={!keys.length || keys.length > maxStates || keys.some((k) => k.length > 2048)}
          onClick={() => (current ? ask(c.replace) : write(false))}
        >
          {current ? c.replace : c.store}
        </button>
        {current && (
          <button type="button" onClick={() => ask(c.clear)}>
            {c.clear}
          </button>
        )}
        {pending ? (
          <div className="mk-tools">
            {pending} “{current?.name}”?{" "}
            <button type="button" onClick={() => write(pending === c.clear)}>
              {c.apply}
            </button>
            <button type="button" onClick={() => ask("")}>
              {c.cancel}
            </button>
          </div>
        ) : (
          <small role="status">
            {keys.length > maxStates
              ? c.limit
              : current && !rows
                ? c.mismatch
                : status || (current ? current.name : c.empty)}
          </small>
        )}
      </div>
    </div>
  );
}
