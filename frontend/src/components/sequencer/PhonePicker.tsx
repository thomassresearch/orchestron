import { useEffect, useRef, useState } from "react";
import { ChevronDown, LoaderCircle, Square, Volume2 } from "lucide-react";
import { singerBase, singerRequest, type Phrase, type Profile } from "../../api/singer";
import { exampleRequest, type PhoneExample } from "../../lib/singerPhones";
import type { Vocals } from "../../lib/singer";
import { ArrangerContextMenu, type ArrangerMenuTarget } from "./ArrangerContextMenu";
import type { VocalCopy } from "./vocalCopy";

type Props = {
  examples: PhoneExample[];
  language: Vocals["language"];
  copy: VocalCopy;
  voice?: Profile;
  patch?: string;
  value: string;
  onChange: (index: number, token?: string) => void;
};

function ExampleWord({ example, language }: { example?: PhoneExample; language: string }) {
  if (!example) return null;
  const letters = example.highlight;
  if (!letters) return <span className="text-slate-400">a · {example.token} · a</span>;
  return (
    <span lang={language}>
      {letters[0]}
      <strong className="text-teal-300 underline underline-offset-2">{letters[1]}</strong>
      {letters[2]}
    </span>
  );
}

function PhoneMenu({
  examples,
  language,
  voice,
  patch,
  copy,
  current,
  anchor,
  pick,
  close,
}: Omit<Props, "value" | "onChange"> & {
  anchor: ArrangerMenuTarget;
  current?: string;
  pick: (token?: string) => void;
  close: () => void;
}) {
  const [query, search] = useState("");
  const [playing, setPlaying] = useState<{ token: string; waiting: boolean }>();
  const [error, setError] = useState("");
  const preview = useRef<{ controller: AbortController; audio: HTMLAudioElement }>();
  function stop() {
    preview.current?.controller.abort();
    preview.current?.audio.pause();
    preview.current = undefined;
  }
  useEffect(() => stop, []);
  async function listen(example: PhoneExample) {
    stop();
    setPlaying(undefined);
    setError("");
    if (!voice || !patch || playing?.token === example.token) return;
    const body = exampleRequest(example, language, voice, patch);
    if (!body) return;
    const controller = new AbortController(),
      audio = new Audio();
    preview.current = { controller, audio };
    setPlaying({ token: example.token, waiting: true });
    try {
      const { phrases } = await singerRequest<{ phrases: Phrase[] }>("prepare", body, controller.signal);
      if (controller.signal.aborted) return;
      const { inputKey, digest } = phrases[0].selection;
      audio.src = singerBase + "/takes/" + inputKey + "/" + digest;
      audio.onended = () => {
        if (!controller.signal.aborted) setPlaying(undefined);
      };
      await audio.play();
      if (!controller.signal.aborted) setPlaying({ token: example.token, waiting: false });
    } catch {
      if (!controller.signal.aborted) {
        setError(copy("phoneAudioError"));
        setPlaying(undefined);
      }
    }
  }
  const filter = query.trim().toLowerCase();
  const matches = examples.filter((e) => e.token.includes(filter) || e.word.toLowerCase().includes(filter));
  const groups = ["vowels", "consonants", "otherPhones"] as const;
  const first = examples.find((e) => e.token === current)?.group;
  return (
    <ArrangerContextMenu target={anchor} title={copy("choosePhone")} onClose={close} dialog>
      <div className="singer-sounds">
        <input
          type="search"
          placeholder={copy("findPhone")}
          aria-label={copy("findPhone")}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className="my-1 flex items-center justify-between">
          <strong>
            {copy("choosePhone")}
            {current && " · " + current}
          </strong>
          {current && (
            <button className="singer-remove" onClick={() => pick()}>
              {copy("removePhone")}
            </button>
          )}
        </div>
        {error && (
          <div role="alert" className="text-amber-200">
            {error}
          </div>
        )}
        <div className="singer-choices">
          {!matches.length && <p className="p-2">{copy("noPhones")}</p>}
          {[...groups]
            .sort((a, b) => Number(b === first) - Number(a === first))
            .map((group) => {
              const rows = matches.filter((e) => e.group === group);
              if (!rows.length) return null;
              return (
                <div key={group} role="group" aria-label={copy(group)}>
                  <h4>{copy(group)}</h4>
                  {rows.map((e) => {
                    const active = playing?.token === e.token;
                    const title = [active ? copy("end") : copy("listenPhone"), e.token, e.word]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <div key={e.token} className="singer-choice" data-current={e.token === current}>
                        <button
                          aria-pressed={e.token === current}
                          aria-label={e.token + (e.word ? " · " + e.word : "")}
                          onClick={() => pick(e.token)}
                        >
                          <code>{e.token}</code>
                          <ExampleWord example={e} language={language} />
                        </button>
                        {voice?.languages[language] && patch && e.sounds && (
                          <button aria-label={title} title={title} onClick={() => void listen(e)}>
                            {active ? (
                              playing?.waiting ? (
                                <LoaderCircle size={15} className="animate-spin" />
                              ) : (
                                <Square size={14} />
                              )
                            ) : (
                              <Volume2 size={16} />
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
        </div>
      </div>
    </ArrangerContextMenu>
  );
}

export function PhonePicker(props: Props) {
  const { copy, examples, value, language, onChange } = props;
  const [target, setTarget] = useState<{ anchor: ArrangerMenuTarget; index: number }>();
  const tokens = value.trim().split(/\s+/u).filter(Boolean);
  if (!examples.length) return null;
  return (
    <div className="singer-phones">
      {[...tokens, ""].map((token, i) => {
        const example = examples.find((e) => e.token === token);
        return (
          <button
            type="button"
            key={i}
            aria-haspopup="dialog"
            aria-expanded={target?.index === i}
            aria-label={
              token
                ? [copy("choosePhone"), i + 1, token, example?.word].filter(Boolean).join(" · ")
                : copy("addPhone")
            }
            disabled={!token && tokens.length >= 32}
            onClick={(e) => {
              const anchor = e.currentTarget;
              const rect = anchor.getBoundingClientRect();
              const right = anchor.parentElement!.getBoundingClientRect().right + 6;
              const beside = right + 300 < window.innerWidth;
              const x = beside ? right : rect.left;
              const y = beside ? rect.top - Math.min(240, window.innerHeight * 0.25) : rect.bottom + 4;
              setTarget({ anchor: { anchor, x, y }, index: i });
            }}
          >
            {token ? (
              <>
                <code>{token}</code>
                <ExampleWord example={example} language={language} />
              </>
            ) : (
              "+ " + copy("addPhone")
            )}
            <ChevronDown size={12} />
          </button>
        );
      })}
      {target && (
        <PhoneMenu
          {...props}
          current={tokens[target.index]}
          anchor={target.anchor}
          close={() => setTarget(undefined)}
          pick={(token) => {
            if (token !== tokens[target.index]) onChange(target.index, token);
            setTarget(undefined);
          }}
        />
      )}
    </div>
  );
}
