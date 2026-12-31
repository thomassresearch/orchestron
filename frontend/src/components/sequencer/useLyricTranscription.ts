import { useEffect, useMemo, useState } from "react";
import { singerRequest, type PhoneRow, type Profile } from "../../api/singer";
import type { Vocals } from "../../lib/singer";

// Keep predictions out of saved lyrics. Applying a manual correction is the
// only way a lexicon result should become a fixed phone override.
export function useLyricTranscription(
  line: string,
  language: Vocals["language"],
  voice?: Profile,
): { pending?: boolean; counts?: Map<string, number>; error?: string } {
  const request = useMemo(() => {
    if (!voice?.languages[language]) return;
    const tokens = Array.from(line.matchAll(/\/[^/\n]*\/|\S+/gu), (m) => m[0]);
    const words = [
      ...new Set(
        tokens
          .filter((w) => !/[+\-/]/.test(w))
          .map((w) => w.replace(/[,.!?]+$/u, ""))
          .filter(Boolean),
      ),
    ];
    if (words.length) return { language, voice: voice.digest, lexicon: voice.lexicon, words };
  }, [line, language, voice]);
  const [result, setResult] = useState<{ request: typeof request; counts?: Map<string, number>; error?: string }>();
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    async function transcribe(body: NonNullable<typeof request>) {
      const counts = new Map<string, number>();
      try {
        // Limit each lookup to the renderer's phone budget, even for long lines.
        for (let i = 0; i < body.words.length; i += 32) {
          const words = body.words.slice(i, i + 32);
          const { syllables } = await singerRequest<{ syllables: PhoneRow[] }>(
            "pronounce",
            { ...body, words, overrides: [] },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          for (const row of syllables) {
            const word = words[row.word];
            counts.set(word, (counts.get(word) ?? 0) + 1);
          }
        }
        setResult({ request: body, counts });
      } catch (e) {
        if (!controller.signal.aborted) setResult({ request: body, error: String(e) });
      }
    }
    const timer = window.setTimeout(() => void transcribe(request), 280);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request]);
  return request && result?.request === request ? result : { pending: !!request };
}
