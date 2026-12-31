import type { ScoreNoteState, ScorePadState, SequencerMode, SequencerScaleRoot } from "../types";

import { SEQUENCER_MODE_OPTIONS, SEQUENCER_SCALE_ROOTS } from "./sequencer";

export type Ratio = [number, number];
export type HarmonySegment = { id: string; start: Ratio; pitch?: number; generatedPitch?: number; locked?: true };
export type PartTarget = { kind: "part"; partId: string };
export type MemberTarget = { kind: "member"; partId: string; memberId: string };
export type HarmonyEdit<T extends PartTarget | MemberTarget = PartTarget> = {
  target: T;
  noteId: string;
  segments: HarmonySegment[];
};
export type HarmonyEdits = { version: 1; lineupId: string; edits: HarmonyEdit[] };
// A member owns either a sparse set of pitch overrides or a private timeline per note.
export type InheritedPitchEdit = {
  target: MemberTarget;
  noteId: string;
  overrides: { segmentId: string; pitch: number; locked?: true }[];
};
export type EditRecord = HarmonyEdit<PartTarget | MemberTarget> | InheritedPitchEdit;
export type MemberEdits = {
  version: 2;
  lineupId: string;
  edits: EditRecord[];
};
export type HarmonyPart = {
  partId?: string;
  memberIds?: string[];
  memberOrder?: string[];
  label?: string;
  color?: string;
  interval: number;
  levelDb: number;
  voiceDigest?: string;
};
export type SingerReference = {
  trackId: string;
  kind: "score" | "sequencer";
  interpretation: "bass" | "chords";
} & ({ patternId: string; padIndex?: never } | { padIndex: number; patternId?: never });
export type SingerHarmony = {
  voiceLeading?: "parallel" | "smooth" | "adaptive";
  reference?: SingerReference;
  version: 1 | 2;
  lineupId?: string;
  activationOrder?: string[];
  enabledPartIds?: string[];
  choirMode?: "doubled" | "hybrid" | "independent";
  method: "chromatic" | "diatonic";
  scale?: { root: SequencerScaleRoot; mode: SequencerMode };
  parts: HarmonyPart[];
};

type Voice = { bankId: string; version: string; digest: string; adapterRevision: string };
export type SingerConfig = {
  version: 1;
  voices: Voice[];
  count?: number;
  mode?: "solo" | "doubled" | "hybrid" | "independent";
  seed?: number;
  timingSpreadMs?: number;
  pitchSpreadCents?: number;
  levelSpreadDb?: number;
  harmony?: SingerHarmony;
};
export type SingerTakes = {
  version: 1;
  selections: {
    inputKey: string;
    digest: string;
    recipe: { version: 1; build: string; profiles: string[] };
    anchor: number;
    frames: number;
    format: "f32le-stereo-48000";
    size: number;
    credit: string;
  }[];
};
type Override = { alphabet: string; phones: string[]; onsetMs?: number; weights?: number[] };
type Syllable = {
  id: string;
  text: string;
  noteIds: string[];
  /** Attack on the first note, in ten-thousandths of its duration. */
  startPosition?: number;
  needsAttack?: boolean;
  overrides?: Override[];
};
type Word = {
  id: string;
  text: string;
  separator?: string;
  breakBefore?: boolean;
  takeRevision?: number;
  syllables: Syllable[];
};
const bounds = {
  pitchCents: [-200, 200],
  breathiness: [-1, 1],
  tension: [-1, 1],
  dynamicsDb: [-36, 12],
} as const;
export { bounds as expressionBounds };
type Expression = {
  noteId: string;
  splines?: (keyof typeof bounds)[];
  vibrato?: { delay: number; rateHz: number; depthCents: number };
} & Partial<Record<keyof typeof bounds, [number, number][]>>;
export type PhraseCurve = {
  noteIds: string[];
  control: keyof typeof bounds;
  points: [number, number][];
};
export type CurveOverride = {mode: "off"} | {
  mode: "override";
  points: PhraseCurve["points"];
  interpolation: "linear" | "spline";
};
export type VibratoOverride = {mode:"off"} | ({mode:"override"} & NonNullable<Expression["vibrato"]>);
export type ExpressionControls = Partial<Record<PhraseCurve["control"], CurveOverride>> & {vibrato?: VibratoOverride};
export type ExpressionLayer<T extends PartTarget | MemberTarget = PartTarget> = {
  target: T;
  notes?: {noteId:string; controls: ExpressionControls}[];
  phrases?: {noteIds:string[]; control:PhraseCurve["control"]; value:CurveOverride}[];
};
export type ExpressionOverrides = {version:1; lineupId:string; layers:ExpressionLayer[]};
// The public performance reader only accepts v1 until individual expression is enabled.
export type MemberExpressionOverrides = {version:2; lineupId:string; layers:ExpressionLayer<PartTarget|MemberTarget>[]};

export type Vocals = {
  expressionOverrides?: ExpressionOverrides;
  harmonyEdits?: HarmonyEdits | MemberEdits;
  version: 1;
  language: "en" | "de";
  words: Word[];
  silentNoteIds?: string[];
  takeRevision?: number;
  expression?: Expression[];
  phraseExpression?: PhraseCurve[];
  compatibilityChoices?: {
    profileDigest: string;
    targetId: string;
    control: keyof typeof bounds | "phones" | "vibrato";
    valueDigest: string;
  }[];
};

function check(ok: unknown, code = "invalid_singer"): asserts ok {
  if (!ok) throw new Error(code);
}

export function pasteScoreNotes(
  pad: ScorePadState,
  copied: Pick<ScorePadState, "notes" | "vocals">,
  position: number,
  length: number,
) {
  const start = Math.min(...copied.notes.map((n) => n.startTicks));
  const mapping = new Map<string, string>();
  const added = copied.notes.flatMap((n) => {
    const startTicks = n.startTicks - start + position;
    if (startTicks >= length) return [];
    const id = crypto.randomUUID();
    mapping.set(n.id, id);
    return [{ ...n, id, startTicks }];
  });
  const result = { ...pad, notes: [...pad.notes, ...added] };
  const source = copied.vocals;
  if (!source || !added.length) return result;
  check(!pad.vocals || pad.vocals.language === source.language, "singer_language_mismatch");
  const v: Vocals = pad.vocals
    ? structuredClone(pad.vocals)
    : { version: 1, language: source.language, words: [] };
  const syllableIds = new Map<string, string>();
  for (const word of source.words) {
    const syllables = word.syllables.flatMap((s) => {
      const noteIds = s.noteIds.flatMap((n) => mapping.get(n) ?? []);
      if (!noteIds.length) return [];
      const id = crypto.randomUUID();
      syllableIds.set(s.id, id);
      const copy = structuredClone(s);
      if (!mapping.has(s.noteIds[0])) delete copy.startPosition;
      return [
        {
          ...copy,
          id,
          noteIds,
          ...(noteIds.length < s.noteIds.length ? { needsAttack: true } : {}),
        },
      ];
    });
    if (syllables.length) v.words.push({ ...word, id: crypto.randomUUID(), syllables });
  }
  const layers = source.harmonyEdits;
  if (layers) {
    const pending: EditRecord[] = [];
    const ids = new Map<string, string>();
    const key = (edit: EditRecord, id: string) => JSON.stringify([edit.target.partId, edit.noteId, id]);
    for (const edit of layers.edits)
      if (edit.target.kind === "part" && "segments" in edit)
        for (const s of edit.segments) ids.set(key(edit, s.id), crypto.randomUUID());
    for (const edit of layers.edits) {
      const noteId = mapping.get(edit.noteId);
      if (!noteId) continue;
      check(!v.harmonyEdits || v.harmonyEdits.lineupId === layers.lineupId, "different_singer_lineup");
      const copy = structuredClone(edit);
      copy.noteId = noteId;
      if ("segments" in copy)
        for (const s of copy.segments)
          s.id = edit.target.kind === "part" ? ids.get(key(edit, s.id))! : crypto.randomUUID();
      else for (const o of copy.overrides) o.segmentId = ids.get(key(edit, o.segmentId)) ?? "whole";
      pending.push(copy);
    }
    if (pending.length)
      v.harmonyEdits = packEdits(layers.lineupId, [...(v.harmonyEdits?.edits ?? []), ...pending]);
  }
  if (source.expressionOverrides) {
    const copied = mapExpressionNotes(source.expressionOverrides, mapping);
    if (copied) {
      check(!v.expressionOverrides || v.expressionOverrides.lineupId === copied.lineupId, "different_singer_lineup");
      const data = v.expressionOverrides ??= {version:1, lineupId:copied.lineupId, layers:[]};
      for (const layer of copied.layers) {
        const prior = data.layers.find(l => l.target.partId === layer.target.partId);
        if (!prior) data.layers.push(layer);
        else {
          if (layer.notes) (prior.notes ??= []).push(...layer.notes);
          if (layer.phrases) (prior.phrases ??= []).push(...layer.phrases);
        }
      }
    }
  }
  for (const e of source.expression ?? []) {
    const noteId = mapping.get(e.noteId);
    if (noteId) (v.expression ??= []).push({ ...structuredClone(e), noteId });
  }
  for (const curve of source.phraseExpression ?? []) {
    const noteIds = curve.noteIds.flatMap((id) => mapping.get(id) ?? []);
    if (noteIds.length) (v.phraseExpression ??= []).push({ ...structuredClone(curve), noteIds });
  }
  for (const id of source.silentNoteIds ?? [])
    if (mapping.has(id)) (v.silentNoteIds ??= []).push(mapping.get(id)!);
  for (const c of source.compatibilityChoices ?? []) {
    const targetId = (c.control === "phones" ? syllableIds : mapping).get(c.targetId);
    if (targetId) (v.compatibilityChoices ??= []).push({ ...c, targetId });
  }
  return { ...result, ...readVocals(v, result.notes) };
}
function shape(value: object, fields: string) {
  const keys = fields.split(" ");
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((k) => keys.includes(k)),
  );
}
function list<T>(value: T[], max: number, min = 0) {
  check(Array.isArray(value) && value.length >= min && value.length <= max, "singer_limit");
  return value;
}
function range(value: number, lo: number, hi: number, integer = false) {
  check(Number.isFinite(value) && lo <= value && value <= hi && (!integer || Number.isSafeInteger(value)));
}
const revision = (v = 0) => range(v, 0, 2147483647, true);
const digest = (v: string) => check(typeof v === "string" && /^[0-9a-f]{64}$/.test(v));
function bytes(s: string, max = 128) {
  check(typeof s === "string" && s && !s.includes("\0"));
  const length = new TextEncoder().encode(s).length;
  check(length <= max);
  return length;
}
function unique(set: Set<string>, key: string) {
  check(!set.has(key), "duplicate_singer_id");
  set.add(key);
}

export function readSinger(raw: unknown) {
  if (raw === undefined) return {};
  const s = raw as SingerConfig;
  shape(s, "version voices count mode seed timingSpreadMs pitchSpreadCents levelSpreadDb harmony");
  check(s.version === 1, "unsupported_singer_version");
  const seen = new Set<string>();
  for (const v of list(s.voices, 4, 1)) {
    shape(v, "bankId version digest adapterRevision");
    bytes(v.bankId);
    bytes(v.version);
    bytes(v.adapterRevision);
    digest(v.digest);
    unique(seen, v.digest);
  }
  if (s.count !== undefined) range(s.count, 1, 32, true);
  if (s.mode !== undefined)
    check((s.count ?? 1) === 1 ? s.mode === "solo" : ["doubled", "hybrid", "independent"].includes(s.mode));
  revision(s.seed);
  if (s.timingSpreadMs !== undefined) range(s.timingSpreadMs, 0, 40);
  if (s.pitchSpreadCents !== undefined) range(s.pitchSpreadCents, 0, 25);
  if (s.levelSpreadDb !== undefined) range(s.levelSpreadDb, 0, 3);
  const h = s.harmony;
  if (h !== undefined) {
    const editable = h.version === 2;
    shape(
      h,
      "version method scale parts voiceLeading reference" +
        (editable ? " lineupId activationOrder enabledPartIds choirMode" : ""),
    );
    const ids = new Set<string>(),
      members = new Set<string>();
    if (h.voiceLeading !== undefined) check(["parallel", "smooth", "adaptive"].includes(h.voiceLeading));
    if (h.reference !== undefined) {
      const r = h.reference;
      shape(r, "trackId kind interpretation patternId padIndex");
      bytes(r.trackId, 256);
      check(r.kind === "score" || r.kind === "sequencer");
      check(r.interpretation === "bass" || r.interpretation === "chords");
      check((r.patternId !== undefined) !== (r.padIndex !== undefined));
      if (r.patternId !== undefined) bytes(r.patternId, 256);
      else range(r.padIndex, 0, 7, true);
    }
    check((editable || h.version === 1) && (h.method === "diatonic" || h.method === "chromatic"));
    if (h.scale !== undefined) {
      const scale = h.scale;
      shape(scale, "root mode");
      check(
        h.method === "diatonic" &&
          SEQUENCER_SCALE_ROOTS.some((r) => r.value === scale.root) &&
          SEQUENCER_MODE_OPTIONS.some((m) => m.value === scale.mode),
      );
    }
    const bound = h.method === "diatonic" ? 14 : 24;
    const offsets = new Set<number>();
    list(h.parts, editable ? 4 : Math.min(4, s.count ?? 1), editable ? 1 : 2).forEach((part, i) => {
      shape(
        part,
        "interval levelDb voiceDigest" + (editable ? " partId memberIds label color memberOrder" : ""),
      );
      if (editable) {
        bytes(part.partId!);
        unique(ids, part.partId!);
        for (const member of list(part.memberIds!, 32, 1)) {
          bytes(member);
          unique(members, member);
        }
        if (part.memberOrder !== undefined) {
          const order = list(part.memberOrder, 32, 1);
          check(
            new Set(order).size === order.length &&
              order.length === part.memberIds!.length &&
              order.every((m) => part.memberIds!.includes(m)),
          );
        }
        if (part.label !== undefined) bytes(part.label);
        if (part.color !== undefined)
          check(typeof part.color === "string" && /^#[0-9a-fA-F]{6}$/.test(part.color));
      }
      range(part.interval, -bound, bound, true);
      check((part.interval === 0) === (i === 0) && !offsets.has(part.interval));
      offsets.add(part.interval);
      range(part.levelDb, -36, 0);
      if (part.voiceDigest !== undefined) check(seen.has(part.voiceDigest), "missing_harmony_voice");
    });
    if (editable) {
      bytes(h.lineupId!, 256);
      if (h.choirMode !== undefined) check(["hybrid", "doubled", "independent"].includes(h.choirMode));
      for (const order of [h.enabledPartIds!, h.activationOrder!]) {
        check(
          list(order, 4, 1)[0] === h.parts[0].partId &&
            new Set(order).size === order.length &&
            order.every((id) => ids.has(id)),
        );
      }
      check(h.activationOrder!.length === ids.size);
      const count = s.count ?? 1;
      const active = activeParts(h, count);
      active.forEach((p, i) => check(p.memberIds!.length >= Math.ceil((count - i) / active.length)));
    }
  }
  return { singer: structuredClone(s) };
}

export function activeParts(h: SingerHarmony, count: number) {
  if (h.version === 1) return h.parts;
  const enabled = h.activationOrder!.filter((id) => h.enabledPartIds!.includes(id)).slice(0, count);
  return h.parts.filter((p) => enabled.includes(p.partId!));
}
export function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}
export function packEdits(lineupId: string, edits: EditRecord[]): HarmonyEdits | MemberEdits {
  return edits.every((e): e is HarmonyEdit => e.target.kind === "part")
    ? { version: 1, lineupId, edits }
    : { version: 2, lineupId, edits };
}

function validateHarmony(value: HarmonyEdits | MemberEdits, ids: Set<string>) {
  shape(value, "version lineupId edits");
  check(value.version === 1 || value.version === 2, "unsupported_singer_version");
  bytes(value.lineupId, 256);
  const seen = new Set<string>();
  let total = 0;
  const shared = new Map<string, Set<string>>();
  for (const edit of list<EditRecord>(value.edits, 30000)) {
    shape(edit, "overrides" in edit ? "target noteId overrides" : "target noteId segments");
    const member = edit.target.kind === "member" ? edit.target.memberId : undefined;
    shape(edit.target, edit.target.kind === "member" ? "kind partId memberId" : "kind partId");
    check(ids.has(edit.noteId));
    if (edit.target.kind === "member") {
      check(value.version === 2);
      bytes(edit.target.memberId);
    } else check(edit.target.kind === "part" && "segments" in edit);
    bytes(edit.target.partId);
    unique(seen, JSON.stringify([edit.target.partId, member, edit.noteId]));
    const local = new Set<string>();
    if ("overrides" in edit) {
      for (const o of list(edit.overrides, 32, 1)) {
        shape(o, "segmentId pitch locked");
        bytes(o.segmentId);
        unique(local, o.segmentId);
        range(o.pitch, 0, 127, true);
        if (o.locked !== undefined) check(o.locked === true);
        check(++total <= 100000, "singer_limit");
      }
      continue;
    }
    if (!member) shared.set(JSON.stringify([edit.target.partId, edit.noteId]), local);
    let a = -1,
      b = 1;
    list(edit.segments, 32, 1).forEach((s, i) => {
      shape(s, "id start pitch generatedPitch locked");
      if (s.generatedPitch !== undefined) {
        check(!member && s.pitch === undefined);
        range(s.generatedPitch, 0, 127, true);
      }
      bytes(s.id);
      unique(local, s.id);
      const [n, d] = list(s.start, 2, 2);
      range(d, 1, 1000000, true);
      range(n, 0, d - 1, true);
      check(gcd(n, d) === 1 && (n === 0) === (i === 0) && n * b > a * d);
      a = n;
      b = d;
      if (s.pitch !== undefined) range(s.pitch, 0, 127, true);
      if (s.locked !== undefined) check(s.locked === true && s.pitch !== undefined);
      check(++total <= 100000, "singer_limit");
    });
  }
  for (const edit of value.edits)
    if ("overrides" in edit) {
      const ids = shared.get(JSON.stringify([edit.target.partId, edit.noteId]));
      check(
        edit.overrides.every((o) => (ids ? ids.has(o.segmentId) : o.segmentId === "whole")),
        "missing_harmony_segment",
      );
    }
}

export function readTakes(raw: unknown) {
  if (raw === undefined) return {};
  const manifest = raw as SingerTakes;
  shape(manifest, "version selections");
  check(manifest.version === 1, "unsupported_singer_version");
  const keys = new Set<string>();
  for (const t of list(manifest.selections, 4096)) {
    shape(t, "inputKey digest recipe anchor frames format size credit");
    digest(t.inputKey);
    unique(keys, t.inputKey);
    digest(t.digest);
    shape(t.recipe, "version build profiles");
    check(t.recipe.version === 1);
    bytes(t.recipe.build);
    list(t.recipe.profiles, 4, 1).forEach(digest);
    range(t.frames, 1, 1048576, true);
    range(t.anchor, 0, t.frames - 1, true);
    check(t.format === "f32le-stereo-48000" && t.size === t.frames * 8);
    bytes(t.credit, 1024);
  }
  return { singerTakes: structuredClone(manifest) };
}

export function readVocals(raw: unknown, notes: Pick<ScoreNoteState, "id">[]) {
  if (raw === undefined) return {};
  const value = raw as Vocals;
  shape(
    value,
    "version language words expression phraseExpression silentNoteIds takeRevision compatibilityChoices harmonyEdits expressionOverrides",
  );
  check(value.version === 1, "unsupported_singer_version");
  check(value.language === "en" || value.language === "de");
  revision(value.takeRevision);
  const ids = new Set<string>(),
    linked = new Map<string, number>(),
    words = new Set<string>(),
    syllables = new Set<string>(),
    expressed = new Set<string>();
  for (const note of list(notes, 10000)) {
    bytes(note.id);
    unique(ids, note.id);
  }
  if (value.harmonyEdits !== undefined) validateHarmony(value.harmonyEdits, ids);
  const link = (id: string, position: number) => {
    check(ids.has(id), "dangling_singer_note");
    check(position > (linked.get(id) ?? -1), "duplicate_singer_id");
    linked.set(id, position);
  };
  if (value.silentNoteIds !== undefined) list(value.silentNoteIds, 10000).forEach((id) => link(id, 10000));
  let length = 0,
    points = 0;
  for (const w of list(value.words, 10000)) {
    shape(w, "id text syllables separator breakBefore takeRevision");
    bytes(w.id);
    unique(words, w.id);
    revision(w.takeRevision);
    check(w.breakBefore === undefined || typeof w.breakBefore === "boolean");
    length += bytes(w.text, 65536);
    if (w.separator !== undefined && w.separator !== "") length += bytes(w.separator, 65536);
    for (const s of list(w.syllables, 10000, 1)) {
      shape(s, "id text noteIds needsAttack overrides startPosition");
      bytes(s.id);
      unique(syllables, s.id);
      length += bytes(s.text, 65536);
      check(length <= 65536 && syllables.size <= 10000, "singer_limit");
      check(s.needsAttack === undefined || typeof s.needsAttack === "boolean");
      if (s.startPosition !== undefined) range(s.startPosition, 0, 9999, true);
      list(s.noteIds, 10000, s.startPosition ? 1 : 0).forEach((id, i) =>
        link(id, i ? 0 : (s.startPosition ?? 0)),
      );
      const alphabets = new Set<string>();
      if (s.overrides !== undefined)
        for (const o of list(s.overrides, 8)) {
          shape(o, "alphabet phones onsetMs weights");
          bytes(o.alphabet);
          unique(alphabets, o.alphabet);
          list(o.phones, 32, 1).forEach((p) => bytes(p, 64));
          if (o.onsetMs !== undefined) range(o.onsetMs, -150, 150);
          if (o.weights !== undefined)
            list(o.weights, o.phones.length, o.phones.length).forEach((n) => range(n, 0.1, 10));
        }
    }
  }
  function validateCurve(curve: PhraseCurve["points"], key: PhraseCurve["control"]) {
    let prev = -1;
    for (const point of list(curve, 64, 1)) {
      list(point, 2, 2);
      range(point[0], prev + 1, 10000, true);
      prev = point[0];
      range(point[1], bounds[key][0], bounds[key][1]);
      check(++points <= 100000, "singer_limit");
    }
  }
  if (value.expression !== undefined)
    for (const e of list(value.expression, 10000)) {
      shape(e, "noteId splines vibrato pitchCents breathiness tension dynamicsDb");
      check(ids.has(e.noteId), "dangling_singer_note");
      unique(expressed, e.noteId);
      if (e.splines !== undefined) {
        const seen = new Set<string>();
        for (const key of list(e.splines, Object.keys(bounds).length, 1)) {
          check(Object.keys(bounds).includes(key) && e[key] !== undefined);
          unique(seen, key);
        }
      }
      if (e.vibrato !== undefined) {
        shape(e.vibrato, "delay rateHz depthCents");
        range(e.vibrato.delay, 0, 10000, true);
        range(e.vibrato.rateHz, 3, 9);
        range(e.vibrato.depthCents, 0, 100);
      }
      for (const key of Object.keys(bounds) as (keyof typeof bounds)[]) {
        const curve = e[key];
        if (curve !== undefined) validateCurve(curve, key);
      }
    }
  if (value.phraseExpression !== undefined) {
    const members = new Set<string>();
    for (const entry of list(value.phraseExpression, 10000 * Object.keys(bounds).length)) {
      shape(entry, "noteIds control points");
      check(Object.keys(bounds).includes(entry.control));
      for (const id of list(entry.noteIds, 10000, 1)) {
        check(ids.has(id), "dangling_singer_note");
        unique(members, JSON.stringify([id, entry.control]));
      }
      expressed.add(entry.noteIds[0]);
      validateCurve(entry.points, entry.control);
    }
  }
  if (value.expressionOverrides !== undefined) {
    const owners = value.expressionOverrides;
    shape(owners, "version lineupId layers");
    check(owners.version === 1, "unsupported_singer_version");
    bytes(owners.lineupId, 256);
    check(!value.harmonyEdits || owners.lineupId === value.harmonyEdits.lineupId, "different_singer_lineup");
    const seen = new Set<string>();
    let count = 0;
    function validateValue(key: keyof ExpressionControls, v: CurveOverride | VibratoOverride) {
      check(v && (v.mode === "off" || v.mode === "override"));
      if (v.mode === "off") return shape(v, "mode");
      if (key === "vibrato") {
        shape(v, "mode delay rateHz depthCents");
        check("delay" in v);
        if ("delay" in v) {
          range(v.delay, 0, 10000, true);
          range(v.rateHz, 3, 9);
          range(v.depthCents, 0, 100);
        }
      } else {
        shape(v, "mode points interpolation");
        check("points" in v && (v.interpolation === "linear" || v.interpolation === "spline"));
        if ("points" in v) validateCurve(v.points, key);
      }
    }
    for (const layer of list(owners.layers, 4, 1)) {
      shape(layer, "target notes phrases");
      shape(layer.target, "kind partId");
      check(layer.target.kind === "part" && !!(layer.notes || layer.phrases));
      bytes(layer.target.partId);
      unique(seen, layer.target.partId);
      const local = new Set<string>();
      if (layer.notes !== undefined) for (const row of list(layer.notes, 10000, 1)) {
        shape(row, "noteId controls");
        check(ids.has(row.noteId), "dangling_singer_note");
        unique(local, row.noteId);
        shape(row.controls, "vibrato dynamicsDb pitchCents breathiness tension");
        const keys = Object.keys(row.controls) as (keyof ExpressionControls)[];
        check(keys.length > 0);
        for (const k of keys) validateValue(k, row.controls[k]!);
        count += keys.length;
      }
      const ranges = new Set<string>();
      if (layer.phrases !== undefined) for (const row of list(layer.phrases, 40000, 1)) {
        shape(row, "control noteIds value");
        check(Object.keys(bounds).includes(row.control));
        for (const id of list(row.noteIds, 10000, 1)) {
          check(ids.has(id), "dangling_singer_note");
          unique(ranges, JSON.stringify([id, row.control]));
          count++;
        }
        validateValue(row.control, row.value);
      }
      check(count <= 100000, "singer_limit");
    }
  }
  const choices = new Set<string>();
  if (value.compatibilityChoices !== undefined)
    for (const c of list(value.compatibilityChoices, 10000)) {
      shape(c, "profileDigest targetId control valueDigest");
      digest(c.profileDigest);
      digest(c.valueDigest);
      bytes(c.targetId);
      check(
        c.control === "phones"
          ? syllables.has(c.targetId)
          : (c.control === "vibrato" || Object.keys(bounds).includes(c.control)) && expressed.has(c.targetId),
      );
      unique(choices, JSON.stringify([c.profileDigest, c.targetId, c.control]));
    }
  return { vocals: structuredClone(value) };
}

// Delta histories can contain entire owners or a path into one.
export function singerHistory(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some(singerHistory);
  const row = node as Record<string, unknown>;
  return (
    ["vocals", "singer", "singerTakes"].some(
      (k) => k in row || (Array.isArray(row.path) && row.path.includes(k)),
    ) ||
    Object.entries(row).some(
      ([k, v]) =>
        ![
          "steps",
          "notes",
          "keypoints",
          "performanceControllerValues",
          "performanceControllerMidiCCs",
        ].includes(k) && singerHistory(v),
    )
  );
}

function mapExpressionNotes(source: ExpressionOverrides, ids: Map<string,string>) {
  const data = structuredClone(source);
  data.layers = data.layers.filter(layer => {
    if (layer.notes) {
      layer.notes = layer.notes.flatMap(row => ids.has(row.noteId) ? [{...row,noteId:ids.get(row.noteId)!}] : []);
      if (!layer.notes.length) delete layer.notes;
    }
    if (layer.phrases) {
      for (const row of layer.phrases) row.noteIds = row.noteIds.flatMap(id => ids.get(id) ?? []);
      layer.phrases = layer.phrases.filter(row => row.noteIds.length);
      if (!layer.phrases.length) delete layer.phrases;
    }
    return layer.notes || layer.phrases;
  });
  return data.layers.length ? data : undefined;
}

export function retainLyrics(pad: ScorePadState): ScorePadState {
  if (!pad.vocals) return pad;
  const ids = new Set(pad.notes.map((n) => n.id));
  const v = structuredClone(pad.vocals);
  for (const w of v.words)
    for (const s of w.syllables) {
      const attack = s.noteIds[0];
      s.noteIds = s.noteIds.filter((id) => ids.has(id));
      if (s.noteIds[0] !== attack) delete s.startPosition;
      if (s.noteIds.length && s.noteIds[0] !== attack) s.needsAttack = true;
    }
  if (v.harmonyEdits) {
    v.harmonyEdits = packEdits(
      v.harmonyEdits.lineupId,
      v.harmonyEdits.edits.filter((e) => ids.has(e.noteId)),
    );
    if (!v.harmonyEdits.edits.length) delete v.harmonyEdits;
  }
  if (v.expressionOverrides) {
    v.expressionOverrides = mapExpressionNotes(v.expressionOverrides, new Map(Array.from(ids, id => [id,id])));
    if (!v.expressionOverrides) delete v.expressionOverrides;
  }
  if (v.expression) v.expression = v.expression.filter((e) => ids.has(e.noteId));
  if (v.phraseExpression) {
    for (const curve of v.phraseExpression) curve.noteIds = curve.noteIds.filter((id) => ids.has(id));
    v.phraseExpression = v.phraseExpression.filter((curve) => curve.noteIds.length);
  }
  if (v.silentNoteIds) v.silentNoteIds = v.silentNoteIds.filter((id) => ids.has(id));
  if (v.compatibilityChoices)
    v.compatibilityChoices = v.compatibilityChoices.filter(
      (c) => c.control === "phones" || ids.has(c.targetId),
    );
  return { ...pad, vocals: v };
}
