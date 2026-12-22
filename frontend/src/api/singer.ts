import type { SingerConfig, SingerTakes, Vocals } from "../lib/singer";

export type Profile = SingerConfig["voices"][number] & {
  credit: string;
  languages: Partial<Record<Vocals["language"], string>>;
  inventory?: Partial<Record<Vocals["language"], Record<string, number>>>;
  controls: string[];
  lexicon: string;
};
export type Phrase = {
  members: number;
  neural: number;
  warnings: string[];
  selection: SingerTakes["selections"][number];
  alignment: [string, number, number][];
};
export type PhoneRow = {
  word: number;
  phones: string[];
  weights: number[];
  onsetMs: number;
  manual: boolean;
  nucleus: number;
};
// Keep older source builds enabled when Vite has no release switch.
export function singerAuthoring() {
  return (import.meta.env.VITE_SINGER_AUTHORING ?? "1") === "1";
}

export const singerBase = (import.meta.env.VITE_API_BASE ?? "/api") + "/singer";
export async function singerRequest<T>(endpoint: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(singerBase + "/" + endpoint, {
    signal,
    ...(body === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) {
    const d = result.detail;
    throw Object.assign(new Error(typeof d === "string" ? d : (d?.code ?? d?.[0]?.msg ?? String(response.status))), {
      note: d?.note,
      part: d?.part,
      target: d?.target,
    });
  }
  return result;
}
