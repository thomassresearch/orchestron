import type { Profile } from "../api/singer";
import type { Vocals } from "./singer";
import { voicePin } from "./singerChoir";
import { SCORE_TICKS_PER_QUARTER } from "./scoreTiming";

// Brackets mark the relevant letters. Slash separates sung syllables.
// Pin the phones in auditions: dictionary defaults can use e.g. "d r" instead of "dr".
const examples: Record<string, Record<string, [string, string]>> = {
  "arpabet-1": {
    aa: ["h[o]t", "hh aa t"],
    ae: ["c[a]t", "k ae t"],
    ah: ["c[u]p", "k ah p"],
    ao: ["l[aw]", "l ao"],
    aw: ["n[ow]", "n aw"],
    ax: ["[a]bout", "ax/b aw t"],
    ay: ["m[y]", "m ay"],
    eh: ["b[e]d", "b eh d"],
    er: ["b[ir]d", "b er d"],
    ey: ["d[ay]", "d ey"],
    ih: ["s[i]t", "s ih t"],
    iy: ["s[ee]", "s iy"],
    ow: ["g[o]", "g ow"],
    oy: ["b[oy]", "b oy"],
    uh: ["b[oo]k", "b uh k"],
    uw: ["bl[ue]", "b l uw"],
    b: ["[b]at", "b ae t"],
    ch: ["[ch]air", "ch eh r"],
    d: ["[d]og", "d ao g"],
    dh: ["[th]is", "dh ih s"],
    dr: ["[dr]eam", "dr iy m"],
    dx: ["bu[tt]er", "b ah/dx er"],
    f: ["[f]ish", "f ih sh"],
    g: ["[g]o", "g ow"],
    hh: ["[h]at", "hh ae t"],
    jh: ["[j]am", "jh ae m"],
    k: ["[k]ey", "k iy"],
    l: ["[l]eaf", "l iy f"],
    m: ["[m]oon", "m uw n"],
    n: ["[n]o", "n ow"],
    ng: ["si[ng]", "s ih ng"],
    p: ["[p]en", "p eh n"],
    r: ["[r]ed", "r eh d"],
    s: ["[s]un", "s ah n"],
    sh: ["[sh]ip", "sh ih p"],
    t: ["[t]ea", "t iy"],
    th: ["[th]in", "th ih n"],
    tr: ["[tr]ee", "tr iy"],
    v: ["[v]an", "v ae n"],
    w: ["[w]e", "w iy"],
    y: ["[y]es", "y eh s"],
    z: ["[z]oo", "z uw"],
    zh: ["bei[ge]", "b ey zh"],
  },
  "marzipan-1": {
    a: ["B[a]ll", "b a l"],
    au: ["H[au]s", "h au s"],
    e: ["B[e]tt", "b e t"],
    eh: ["S[ee]", "z eh"],
    ei: ["[Ei]s", "q ei s"],
    er: ["Vat[er]", "f a/t er"],
    eu: ["n[eu]", "n eu"],
    ex: ["bitt[e]", "b i/t ex"],
    i: ["m[i]t", "m i t"],
    ih: ["L[ie]d", "l ih t"],
    o: ["v[o]ll", "f o l"],
    oe: ["zw[ö]lf", "ts v oe l f"],
    oeh: ["sch[ö]n", "sh oeh n"],
    oh: ["B[oo]t", "b oh t"],
    u: ["B[u]s", "b u s"],
    ue: ["f[ü]nf", "f ue n f"],
    ueh: ["gr[ü]n", "g r ueh n"],
    uh: ["H[u]t", "h uh t"],
    b: ["[B]all", "b a l"],
    ch: ["i[ch]", "i ch"],
    d: ["[d]u", "d uh"],
    dsh: ["[J]azz", "dsh eh s"],
    f: ["[F]isch", "f i sh"],
    g: ["[g]ut", "g uh t"],
    h: ["[H]aus", "h au s"],
    j: ["[j]a", "j a"],
    k: ["[K]ind", "k i n t"],
    l: ["[L]icht", "l i ch t"],
    m: ["[M]aus", "m au s"],
    n: ["[N]acht", "n a xh t"],
    ng: ["Ri[ng]", "r i ng"],
    p: ["[P]ost", "p o s t"],
    pf: ["[Pf]ad", "pf a t"],
    q: ["[ʼ]Eis", "q ei s"],
    r: ["[R]ad", "r a t"],
    s: ["Fu[ß]", "f uh s"],
    sh: ["[Sch]ach", "sh a xh"],
    t: ["[T]ag", "t a k"],
    ts: ["[Z]eit", "ts ei t"],
    tsh: ["[Tsch]üss", "tsh ue s"],
    v: ["[W]ein", "v ei n"],
    w: ["[W]ow", "w au"],
    xh: ["Ba[ch]", "b a xh"],
    z: ["[S]ee", "z eh"],
    zh: ["[G]enie", "zh eh/n ih"],
  },
};

export type PhoneExample = {
  token: string;
  group: "vowels" | "consonants" | "otherPhones";
  word: string;
  highlight?: string[];
  sounds?: string;
};

const owns = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

export function phoneExamples(alphabet: string, inventory?: Record<string, number>): PhoneExample[] {
  const table = owns(examples, alphabet) ? examples[alphabet] : {};
  return Object.keys(inventory ?? table)
    .sort()
    .map((token) => {
      const example = owns(table, token) ? table[token] : undefined;
      const highlight = example?.[0].split(/\[|\]/);
      const group = !example ? "otherPhones" : /^[aeiou]/.test(token) ? "vowels" : "consonants";
      const vowel = alphabet === "arpabet-1" ? "aa" : "a";
      // Some bank symbols have no normal word spelling. Demonstrate between vowels.
      const sounds =
        example?.[1] ?? (inventory && owns(inventory, vowel) ? vowel + "/" + token + " " + vowel : undefined);
      return {
        token,
        group,
        highlight,
        word: highlight?.join("") ?? "",
        sounds: inventory && sounds?.split(/[ /]/).some((p) => !owns(inventory, p)) ? undefined : sounds,
      };
    });
}

// A short solo example, independent of the edited Score and its selected takes.
export function exampleRequest(example: PhoneExample, language: Vocals["language"], voice: Profile, patch: string) {
  const alphabet = voice.languages[language];
  if (!example.sounds || !alphabet) return;
  const groups = example.sounds.split("/");
  const notes = groups.map((_, i) => ({
    id: String(i),
    pitch: 64,
    start_ticks: i * SCORE_TICKS_PER_QUARTER,
    duration_ticks: SCORE_TICKS_PER_QUARTER,
  }));
  const syllables = groups.map((phones, i) => ({
    id: String(i),
    text: example.word || "a",
    noteIds: [notes[i].id],
    overrides: [{ alphabet, phones: phones.split(" ") }],
  }));
  const vocals = { version: 1, language, words: [{ id: "word", text: example.word || "aa", syllables }] };
  return {
    patch,
    tempo: 90,
    singer: { version: 1, voices: [voicePin(voice)] },
    track: { track_id: "example", instrument_id: "solo", pads: [{ pad_index: 0, notes, vocals }] },
  };
}
