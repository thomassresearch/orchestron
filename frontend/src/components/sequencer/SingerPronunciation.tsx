import { useEffect, useMemo, useRef, useState } from "react";
import { phoneExamples } from "../../lib/singerPhones";
import { PhonePicker } from "./PhonePicker";
import type { Vocals } from "../../lib/singer";
import { splitHeldWord, type Word, type Part } from "../../lib/singerLyrics";
import { singerRequest, type PhoneRow, type Profile } from "../../api/singer";
import type { VocalCopy } from "./vocalCopy";

export function SingerPronunciation({
  word,
  part,
  copy,
  voice,
  patch,
  alphabet,
  language,
  save,
}: {
  word: Word;
  part: Part;
  copy: VocalCopy;
  voice?: Profile;
  patch?: string;
  alphabet: string;
  language: Vocals["language"];
  save: (word: Word) => void;
}) {
  const [preview, setPreview] = useState<PhoneRow[]>([]);
  const [split, setSplit] = useState<Word>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const serial = useRef(0);
  const pristine = useRef(true);
  const examples = useMemo(() => phoneExamples(alphabet, voice?.inventory?.[language]), [alphabet, voice, language]);
  useEffect(
    () => () => {
      serial.current++;
    },
    [],
  );
  const manual = word.syllables.map((s) => s.overrides?.find((o) => o.alphabet === alphabet));
  const current = word.syllables.indexOf(part);
  const [phones, setPhones] = useState(manual.map((m) => m?.phones.join(" ") ?? ""));
  const [weights, setWeights] = useState(manual.map((m) => m?.weights?.join(" ") ?? ""));
  const [onset, setOnset] = useState(manual[0]?.onsetMs ?? 0);
  const [text, spell] = useState(part.text);
  function clean(s: Part) {
    return (s.overrides ?? []).filter((o) => o.alphabet !== alphabet);
  }
  function invalidate() {
    pristine.current = false;
    serial.current++;
    setBusy(false);
    setPreview([]);
    setSplit(undefined);
    setError("");
  }
  function spelling() {
    const syllables = word.syllables.map((s) => (s === part ? { ...s, text: text.trim() } : s));
    return { ...word, text: syllables.map((s) => s.text).join(""), syllables };
  }
  async function inspect(mode: "preview" | "spelling" | "phones") {
    const apply = mode === "phones";
    pristine.current = false;
    const revision = ++serial.current;
    setBusy(true);
    setError("");
    try {
      const next = spelling();
      const changes = phones.map((value, i) => {
        const tokens = value.trim().split(/\s+/u);
        const values = weights[i].trim() ? weights[i].trim().split(/\s+/u).map(Number) : tokens.map(() => 1);
        if (
          apply &&
          (!value.trim() || values.length !== tokens.length || values.some((x) => !(x >= 0.1 && x <= 10)))
        )
          throw new Error(copy("weights"));
        return { alphabet, phones: tokens, weights: values, ...(i === 0 ? { onsetMs: onset } : {}) };
      });
      if (voice) {
        const { syllables } = await singerRequest<{ syllables: PhoneRow[] }>("pronounce", {
          language,
          voice: voice.digest,
          lexicon: voice.lexicon,
          words: [next.text],
          overrides: apply
            ? [
                {
                  word: 0,
                  alphabet,
                  phones: changes.flatMap((c) => c.phones),
                  weights: changes.flatMap((c) => c.weights),
                  onsetMs: onset,
                },
              ]
            : [],
        });
        if (serial.current !== revision) return;
        if (!apply) {
          const fitted = splitHeldWord(next, syllables.length);
          if (mode === "spelling") {
            save(fitted ?? next);
            return;
          }
          setSplit(fitted);
          if (fitted) return;
        }
        setPreview(syllables);
        if (
          syllables.length !== word.syllables.length ||
          (apply && syllables.some((r, i) => r.phones.join(" ") !== changes[i].phones.join(" ")))
        )
          throw new Error(copy("syllables") + " · " + syllables.length);
        setPhones(syllables.map((row) => row.phones.join(" ")));
        setWeights(syllables.map((row) => row.weights.join(" ")));
        setOnset(syllables[0].onsetMs);
      }
      if (apply)
        save({
          ...next,
          syllables: next.syllables.map((s, i) => ({ ...s, overrides: [...clean(s), changes[i]] })),
        });
    } catch (e) {
      if (serial.current === revision) {
        // Spelling remains editable without a dictionary or for unknown words.
        if (mode === "spelling") save(spelling());
        else setError(String(e));
      }
    } finally {
      if (serial.current === revision) setBusy(false);
    }
  }
  return (
    <details
      className="singer-pronunciation"
      onToggle={(e) => {
        if (e.currentTarget.open && voice && !manual.some(Boolean) && pristine.current) void inspect("preview");
      }}
    >
      <summary>
        {copy("inspect")} · {word.text} · {alphabet} · {copy(manual[current] ? "manual" : "auto")}
      </summary>
      <div className="singer-row">
        <label>
          {copy("spelling")}{" "}
          <input
            value={text}
            onChange={(e) => {
              invalidate();
              spell(e.target.value);
            }}
          />
        </label>
        <button disabled={!text.trim()} onClick={() => {
          if (split) save(split);
          else if (voice && word.syllables.length === 1 && part.noteIds.length > 1 && !part.overrides?.length)
            void inspect("spelling");
          else save(spelling());
        }}>
          {copy("accept")}
        </button>
        {split && <span className="text-teal-200">{copy("syllables")} · {split.syllables.map(s => s.text).join("-")}</span>}
        <label>
          <input
            type="checkbox"
            checked={!!word.breakBefore}
            onChange={() => save({ ...word, breakBefore: !word.breakBefore })}
          />{" "}
          {copy("phrase")}
        </label>
        <button disabled={busy || !voice || !text.trim()} onClick={() => void inspect("preview")}>
          {copy("preview")}
        </button>
      </div>
      {!!examples.length && <p className="my-2 text-slate-300">{copy("phoneHint")}</p>}
      {word.syllables.map((s, i) => (
        <div key={s.id} className="singer-row">
          <strong>{s.text}</strong>
          <PhonePicker
            examples={examples}
            language={language}
            copy={copy}
            voice={voice}
            patch={patch}
            value={phones[i]}
            onChange={(index, token) => {
              const tokens = phones[i].trim().split(/\s+/u).filter(Boolean);
              const values = weights[i].trim().split(/\s+/u).filter(Boolean);
              if (token === undefined) {
                tokens.splice(index, 1);
                values.splice(index, 1);
              } else {
                if (index === tokens.length && values.length) values.push("1");
                tokens[index] = token;
              }
              invalidate();
              setPhones(phones.map((p, j) => (i === j ? tokens.join(" ") : p)));
              setWeights(weights.map((w, j) => (i === j ? values.join(" ") : w)));
            }}
          />
          <label>
            {copy("phones")}{" "}
            <input
              value={phones[i]}
              onChange={(e) => {
                invalidate();
                setPhones(phones.map((p, j) => (i === j ? e.target.value : p)));
                setWeights(weights.map((w, j) => (i === j ? "" : w)));
              }}
            />
          </label>
          <label>
            {copy("weights")}{" "}
            <input
              value={weights[i]}
              placeholder="1 … 1"
              onChange={(e) => {
                invalidate();
                setWeights(weights.map((w, j) => (i === j ? e.target.value : w)));
              }}
            />
          </label>
          {preview[i] && (
            <span className="text-teal-200">
              {copy("nucleus")} · {preview[i].phones[preview[i].nucleus]}
            </span>
          )}
        </div>
      ))}
      <div className="singer-row">
        <label>
          {copy("onset")}{" "}
          <input
            type="number"
            value={onset}
            min={-150}
            max={150}
            onChange={(e) => {
              invalidate();
              setOnset(Number(e.target.value));
            }}
          />
        </label>
        <button disabled={busy || !text.trim() || Math.abs(onset) > 150} onClick={() => void inspect("phones")}>
          {copy("accept")} · {copy("phones")}
        </button>
        <button
          onClick={() => {
            invalidate();
            setPhones(phones.map(() => ""));
            setWeights(weights.map(() => ""));
            setOnset(0);
            save({ ...word, syllables: word.syllables.map((s) => ({ ...s, overrides: clean(s) })) });
          }}
        >
          {copy("reset")}
        </button>
      </div>
      {error && (
        <button
          role="alert"
          className="text-amber-200"
          onClick={(e) => e.currentTarget.closest("details")?.querySelector("input")?.focus()}
        >
          {copy("problem")} · {error}
        </button>
      )}
    </details>
  );
}
