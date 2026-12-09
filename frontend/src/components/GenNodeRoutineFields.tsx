import { confirmDelete } from "../lib/confirmDelete";
import type { Dispatch, JSX, SetStateAction } from "react";
import { createContext, useContext, useEffect, useState } from "react";

import { AssetUploadCard } from "./AssetUploadCard";
import {
  MAX_GEN_ARGUMENT_COUNT,
  MAX_GEN19_PARTIAL_COUNT,
  MAX_GEN_RAW_ARGS_TEXT_LENGTH,
  type GenNodeConfig,
  type GenRoutineEditorKind
} from "../lib/genNodeConfig";

export type GenRoutineFieldsCopy = {
  routineParameters: string;
  add: string;
  deleteShort: string;
  keepAtLeastOneEntry: string;
  removeRow: string;
  harmonicAmplitudes: string;
  valueList: string;
  startValue: string;
  segmentsLengthValue: string;
  nh: string;
  lh: string;
  rMultiplier: string;
  gen17Hint: string;
  partialNumber: string;
  partialStrength: string;
  partialPhase: string;
  partialOffset: string;
  gen19Hint: string;
  xyPairs: string;
  windowType: string;
  max: string;
  opt: string;
  gen20NoOpt: string;
  uploadAudioFile: string;
  uploading: string;
  clearAsset: string;
  persistedAsset: string;
  skipTime: string;
  format: string;
  channel: string;
  rawArguments: string;
  rawArgsHelpBeforeExpr: string;
  rawArgsHelpExprPrefix: string;
  rawArgsHelpAfterExpr: string;
  customWindowOption: (value: number) => string;
};

const SelectedRow = createContext(-1);
function Row({ index, children, className }: { index: number; children: React.ReactNode; className: string }) {
  const active = useContext(SelectedRow) === index;
  return (
    <div className={className} data-active={active} data-gen-row={index}>
      {children}
    </div>
  );
}

type GenNodeRoutineFieldsProps = {
  selectedRow: number;
  copy: GenRoutineFieldsCopy;
  routineKind: GenRoutineEditorKind;
  draft: GenNodeConfig;
  setDraft: Dispatch<SetStateAction<GenNodeConfig>>;
  gen20WindowOptions: Array<{ value: number; label: string }>;
  uploading: boolean;
  uploadError: string | null;
  onClearSampleAsset: () => void;
  onUploadSampleFile: (file: File) => Promise<void>;
};

type NumericPairRow = {
  first: number;
  second: number;
};

function parseNumericInput(value: string, fallback: number): number {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return fallback;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseIntegerInput(value: string, fallback: number): number {
  return Math.round(parseNumericInput(value, fallback));
}

function NumberListEditor({
  label,
  values,
  onChange,
  addLabel,
  deleteLabel,
  keepOneTitle,
  removeRowTitle
}: {
  label: string;
  values: number[];
  onChange: (values: number[]) => void;
  addLabel: string;
  deleteLabel: string;
  keepOneTitle: string;
  removeRowTitle: string;
}): JSX.Element {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-400">{label}</div>
        <button
          type="button"
          onClick={() => onChange([...values, 0].slice(0, MAX_GEN_ARGUMENT_COUNT))}
          disabled={values.length >= MAX_GEN_ARGUMENT_COUNT}
          className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-cyan-400/70 hover:text-cyan-200"
        >
          {addLabel}
        </button>
      </div>
      <div className="space-y-2">
        {values.map((entry, index) => (
          <Row index={index} key={`${label}-${index}`} className="flex items-center gap-2">
            <div className="w-8 shrink-0 text-right font-mono text-[11px] text-slate-400">{index + 1}</div>
            <GenNumberInput
              label={`${label} ${index + 1}`}
              value={entry}
              positive={false}
              onChange={(value) => {
                const next = [...values];
                next[index] = value;
                onChange(next);
              }}
            />
            <button
              type="button"
              onClick={() =>
                confirmDelete(removeRowTitle, index + 1, () =>
                  onChange(values.filter((_, rowIndex) => rowIndex !== index))
                )
              }
              className="rounded-md border border-rose-500/50 bg-rose-950/30 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-900/30"
              disabled={values.length <= 1}
              title={values.length <= 1 ? keepOneTitle : removeRowTitle}
            >
              {deleteLabel}
            </button>
          </Row>
        ))}
      </div>
    </div>
  );
}

function NumericPairListEditor({
  maxRows,
  label,
  rows,
  onAddRow,
  onChangeRow,
  onDeleteRow,
  addLabel,
  deleteLabel,
  keepOneTitle,
  removeRowTitle,
  firstPlaceholder,
  secondPlaceholder
}: {
  label: string;
  maxRows: number;
  rows: NumericPairRow[];
  onAddRow: () => void;
  onChangeRow: (index: number, row: NumericPairRow) => void;
  onDeleteRow: (index: number) => void;
  addLabel: string;
  deleteLabel: string;
  keepOneTitle: string;
  removeRowTitle: string;
  firstPlaceholder: string;
  secondPlaceholder: string;
}): JSX.Element {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">{label}</div>
        <button
          type="button"
          onClick={onAddRow}
          disabled={rows.length >= maxRows}
          className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-cyan-400/70 hover:text-cyan-200"
        >
          {addLabel}
        </button>
      </div>
      {rows.map((row, index) => (
        <Row index={index} key={`${label}-${index}`} className="grid grid-cols-[1fr_1fr_auto] gap-2">
          <GenNumberInput
            label={`${firstPlaceholder} ${index + 1} · 1`}
            value={row.first}
            positive={false}
            onChange={(first) => onChangeRow(index, { ...row, first })}
          />
          <GenNumberInput
            label={`${secondPlaceholder} ${index + 1} · 2`}
            value={row.second}
            positive={false}
            onChange={(second) => onChangeRow(index, { ...row, second })}
          />
          <button
            type="button"
            disabled={rows.length <= 1}
            onClick={() => confirmDelete(removeRowTitle, index + 1, () => onDeleteRow(index))}
            title={rows.length <= 1 ? keepOneTitle : removeRowTitle}
            className="rounded-md border border-rose-500/50 bg-rose-950/30 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-900/30 disabled:opacity-40"
          >
            {deleteLabel}
          </button>
        </Row>
      ))}
    </div>
  );
}

function Gen11RoutineFields({
  copy,
  draft,
  setDraft
}: {
  copy: GenRoutineFieldsCopy;
  draft: GenNodeConfig;
  setDraft: Dispatch<SetStateAction<GenNodeConfig>>;
}): JSX.Element {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="flex flex-col gap-1">
        <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.nh}</span>
        <input
          type="text"
          value={String(draft.gen11HarmonicCount)}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              gen11HarmonicCount: Math.max(1, parseIntegerInput(event.target.value, current.gen11HarmonicCount))
            }))
          }
          className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100 outline-none ring-cyan-400/30 transition focus:ring"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.lh}</span>
        <input
          type="text"
          value={String(draft.gen11LowestHarmonic)}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              gen11LowestHarmonic: Math.max(1, parseIntegerInput(event.target.value, current.gen11LowestHarmonic))
            }))
          }
          className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100 outline-none ring-cyan-400/30 transition focus:ring"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.rMultiplier}</span>
        <GenNumberInput
          label={copy.rMultiplier}
          value={draft.gen11Multiplier}
          positive={false}
          onChange={(value) => setDraft((current) => ({ ...current, gen11Multiplier: value }))}
        />
      </label>
    </div>
  );
}

function Gen7RoutineFields({
  copy,
  draft,
  setDraft
}: {
  copy: GenRoutineFieldsCopy;
  draft: GenNodeConfig;
  setDraft: Dispatch<SetStateAction<GenNodeConfig>>;
}): JSX.Element {
  const rows = draft.segments.map((segment) => ({ first: segment.length, second: segment.value }));

  return (
    <div className="space-y-3">
      <label className="flex flex-col gap-1">
        <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.startValue}</span>
        <GenNumberInput
          label={copy.startValue}
          value={draft.segmentStartValue}
          positive={false}
          onChange={(value) => setDraft((current) => ({ ...current, segmentStartValue: value }))}
        />
      </label>

      <NumericPairListEditor
        maxRows={255}
        label={copy.segmentsLengthValue}
        rows={rows}
        onAddRow={() =>
          setDraft((current) => ({
            ...current,
            segments:
              current.segments.length >= 255
                ? current.segments
                : [...current.segments, { length: Math.max(1, current.tableSize), value: 0 }]
          }))
        }
        onChangeRow={(index, row) =>
          setDraft((current) => ({
            ...current,
            segments: current.segments.map((segment, rowIndex) =>
              rowIndex === index ? { length: row.first, value: row.second } : segment
            )
          }))
        }
        onDeleteRow={(index) =>
          setDraft((current) => ({
            ...current,
            segments: current.segments.filter((_, rowIndex) => rowIndex !== index)
          }))
        }
        addLabel={copy.add}
        deleteLabel={copy.deleteShort}
        keepOneTitle={copy.keepAtLeastOneEntry}
        removeRowTitle={copy.removeRow}
        firstPlaceholder={copy.segmentsLengthValue}
        secondPlaceholder={copy.segmentsLengthValue}
      />
    </div>
  );
}

function Gen17RoutineFields({
  copy,
  draft,
  setDraft
}: {
  copy: GenRoutineFieldsCopy;
  draft: GenNodeConfig;
  setDraft: Dispatch<SetStateAction<GenNodeConfig>>;
}): JSX.Element {
  const rows = draft.gen17Pairs.map((pair) => ({ first: pair.x, second: pair.y }));

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-400">{copy.gen17Hint}</p>
      <NumericPairListEditor
        maxRows={256}
        label={copy.xyPairs}
        rows={rows}
        onAddRow={() =>
          setDraft((current) => ({
            ...current,
            gen17Pairs:
              current.gen17Pairs.length >= 256
                ? current.gen17Pairs
                : [...current.gen17Pairs, { x: (current.gen17Pairs[current.gen17Pairs.length - 1]?.x ?? -1) + 1, y: 0 }]
          }))
        }
        onChangeRow={(index, row) =>
          setDraft((current) => ({
            ...current,
            gen17Pairs: current.gen17Pairs.map((pair, rowIndex) =>
              rowIndex === index ? { x: row.first, y: row.second } : pair
            )
          }))
        }
        onDeleteRow={(index) =>
          setDraft((current) => ({
            ...current,
            gen17Pairs: current.gen17Pairs.filter((_, rowIndex) => rowIndex !== index)
          }))
        }
        addLabel={copy.add}
        deleteLabel={copy.deleteShort}
        keepOneTitle={copy.keepAtLeastOneEntry}
        removeRowTitle={copy.removeRow}
        firstPlaceholder="x"
        secondPlaceholder="y"
      />
    </div>
  );
}

function GenNumberInput({
  value,
  label,
  positive,
  onChange
}: {
  value: number;
  label: string;
  positive: boolean;
  onChange: (value: number) => void;
}): JSX.Element {
  const [text, setText] = useState(String(value));
  useEffect(
    () => setText((current) => (current.trim() && Number(current) === value ? current : String(value))),
    [value]
  );
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      value={text}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        const parsed = Number(next);
        if (next.trim() && Number.isFinite(parsed) && (!positive || parsed > 0)) onChange(parsed);
      }}
      onBlur={() => setText(String(value))}
      className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100 outline-none focus:ring focus:ring-cyan-400/30"
    />
  );
}

function Gen19RoutineFields({
  copy,
  draft,
  setDraft
}: {
  copy: GenRoutineFieldsCopy;
  draft: GenNodeConfig;
  setDraft: Dispatch<SetStateAction<GenNodeConfig>>;
}): JSX.Element {
  const rows = draft.gen19Partials;
  if (rows === null) {
    return <RawArgumentsRoutineFields copy={copy} draft={draft} setDraft={setDraft} />;
  }
  const columns = [
    ["partial", copy.partialNumber],
    ["strength", copy.partialStrength],
    ["phase", copy.partialPhase],
    ["offset", copy.partialOffset]
  ] as const;
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-400">{copy.gen19Hint}</p>
      {rows.map((row, index) => (
        <Row index={index} key={index} className="grid grid-cols-2 items-end gap-2 sm:flex">
          {columns.map(([field, label]) => (
            <label key={field} className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[11px] text-slate-400">{label}</span>
              <GenNumberInput
                label={`${label} ${index + 1}`}
                value={row[field]}
                positive={field === "partial"}
                onChange={(value) => {
                  setDraft((current) => ({
                    ...current,
                    gen19Partials:
                      current.gen19Partials?.map((partial, rowIndex) =>
                        rowIndex === index ? { ...partial, [field]: value } : partial
                      ) ?? null
                  }));
                }}
              />
            </label>
          ))}
          <button
            type="button"
            disabled={rows.length <= 1}
            title={rows.length <= 1 ? copy.keepAtLeastOneEntry : copy.removeRow}
            aria-label={`${copy.removeRow} ${index + 1}`}
            onClick={() => {
              confirmDelete(copy.removeRow, index + 1, () =>
                setDraft((current) => ({
                  ...current,
                  gen19Partials: current.gen19Partials?.filter((_, rowIndex) => rowIndex !== index) ?? null
                }))
              );
            }}
            className="rounded-md border border-rose-700/70 px-2 py-1.5 text-xs text-rose-200 disabled:opacity-40"
          >
            {copy.deleteShort}
          </button>
        </Row>
      ))}
      <button
        type="button"
        disabled={rows.length >= MAX_GEN19_PARTIAL_COUNT}
        onClick={() =>
          setDraft((current) => ({
            ...current,
            gen19Partials:
              current.gen19Partials && current.gen19Partials.length < MAX_GEN19_PARTIAL_COUNT
                ? [
                    ...current.gen19Partials,
                    { partial: current.gen19Partials.length + 1, strength: 0, phase: 0, offset: 0 }
                  ]
                : current.gen19Partials
          }))
        }
        className="rounded-md border border-cyan-600/70 px-2 py-1 text-xs text-cyan-200 disabled:opacity-40"
      >
        {copy.add}
      </button>
    </div>
  );
}

function Gen20RoutineFields({
  copy,
  draft,
  setDraft,
  gen20WindowOptions
}: {
  copy: GenRoutineFieldsCopy;
  draft: GenNodeConfig;
  setDraft: Dispatch<SetStateAction<GenNodeConfig>>;
  gen20WindowOptions: Array<{ value: number; label: string }>;
}): JSX.Element {
  const normalizedWindowType = Math.max(1, Math.round(draft.gen20WindowType));
  const usesOptionalValue = [6, 7, 9].includes(normalizedWindowType);

  return (
    <div className="space-y-3">
      <label className="flex flex-col gap-1">
        <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.windowType}</span>
        <select
          value={String(draft.gen20WindowType)}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              gen20WindowType: Math.max(1, parseIntegerInput(event.target.value, current.gen20WindowType))
            }))
          }
          className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 outline-none ring-cyan-400/30 transition focus:ring"
        >
          {gen20WindowOptions.map((option) => (
            <option key={`gen20-window-${option.value}`} value={option.value}>
              {option.label}
            </option>
          ))}
          {!gen20WindowOptions.some((option) => option.value === draft.gen20WindowType) ? (
            <option value={draft.gen20WindowType}>{copy.customWindowOption(draft.gen20WindowType)}</option>
          ) : null}
        </select>
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.max}</span>
          <GenNumberInput
            label={copy.max}
            value={draft.gen20Max}
            positive={false}
            onChange={(value) => setDraft((current) => ({ ...current, gen20Max: value }))}
          />
        </label>

        {usesOptionalValue ? (
          <label className="flex flex-col gap-1">
            <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.opt}</span>
            <GenNumberInput
              label={copy.opt}
              value={draft.gen20Opt}
              positive={false}
              onChange={(value) => setDraft((current) => ({ ...current, gen20Opt: value }))}
            />
          </label>
        ) : (
          <div className="rounded-md border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs text-slate-400">
            {copy.gen20NoOpt}
          </div>
        )}
      </div>
    </div>
  );
}

function Gen1RoutineFields({
  copy,
  draft,
  setDraft,
  uploading,
  uploadError,
  onClearSampleAsset,
  onUploadSampleFile
}: {
  copy: GenRoutineFieldsCopy;
  draft: GenNodeConfig;
  setDraft: Dispatch<SetStateAction<GenNodeConfig>>;
  uploading: boolean;
  uploadError: string | null;
  onClearSampleAsset: () => void;
  onUploadSampleFile: (file: File) => Promise<void>;
}): JSX.Element {
  return (
    <div className="space-y-3">
      <AssetUploadCard
        accept="audio/*,.wav,.aif,.aiff,.flac,.mp3,.ogg"
        asset={draft.sampleAsset}
        uploading={uploading}
        uploadError={uploadError}
        uploadLabel={copy.uploadAudioFile}
        uploadingLabel={copy.uploading}
        clearLabel={copy.clearAsset}
        persistedAssetLabel={copy.persistedAsset}
        onClearAsset={onClearSampleAsset}
        onUploadFile={onUploadSampleFile}
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.skipTime}</span>
          <GenNumberInput
            label={copy.skipTime}
            value={draft.sampleSkipTime}
            positive={false}
            onChange={(value) => setDraft((current) => ({ ...current, sampleSkipTime: value }))}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.format}</span>
          <input
            type="text"
            value={String(draft.sampleFormat)}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                sampleFormat: parseIntegerInput(event.target.value, current.sampleFormat)
              }))
            }
            className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100 outline-none ring-cyan-400/30 transition focus:ring"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.channel}</span>
          <input
            type="text"
            value={String(draft.sampleChannel)}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                sampleChannel: parseIntegerInput(event.target.value, current.sampleChannel)
              }))
            }
            className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100 outline-none ring-cyan-400/30 transition focus:ring"
          />
        </label>
      </div>
    </div>
  );
}

function RawArgumentsRoutineFields({
  copy,
  draft,
  setDraft
}: {
  copy: GenRoutineFieldsCopy;
  draft: GenNodeConfig;
  setDraft: Dispatch<SetStateAction<GenNodeConfig>>;
}): JSX.Element {
  return (
    <div className="space-y-2">
      <label className="flex flex-col gap-1">
        <span className="text-[11px] uppercase tracking-[0.14em] text-slate-400">{copy.rawArguments}</span>
        <textarea
          value={draft.rawArgsText}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              rawArgsText: event.target.value.slice(0, MAX_GEN_RAW_ARGS_TEXT_LENGTH)
            }))
          }
          placeholder={'Example: 1, 0.5, expr:1024*2, "file.wav"'}
          className="min-h-[120px] rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100 outline-none ring-cyan-400/30 transition focus:ring"
        />
      </label>
      <p className="text-xs text-slate-400">
        {copy.rawArgsHelpBeforeExpr} <span className="font-mono text-slate-300">{copy.rawArgsHelpExprPrefix}</span>{" "}
        {copy.rawArgsHelpAfterExpr}
      </p>
    </div>
  );
}

export function GenNodeRoutineFields({
  selectedRow,
  copy,
  routineKind,
  draft,
  setDraft,
  gen20WindowOptions,
  uploading,
  uploadError,
  onClearSampleAsset,
  onUploadSampleFile
}: GenNodeRoutineFieldsProps): JSX.Element {
  return (
    <SelectedRow.Provider value={selectedRow}>
      <div className="rounded-xl border border-slate-700 bg-slate-950/60 p-3">
        {routineKind === "gen10" ? (
          <NumberListEditor
            label={copy.harmonicAmplitudes}
            values={draft.harmonicAmplitudes}
            onChange={(values) =>
              setDraft((current) => ({ ...current, harmonicAmplitudes: values.slice(0, MAX_GEN_ARGUMENT_COUNT) }))
            }
            addLabel={copy.add}
            deleteLabel={copy.deleteShort}
            keepOneTitle={copy.keepAtLeastOneEntry}
            removeRowTitle={copy.removeRow}
          />
        ) : null}

        {routineKind === "gen11" ? <Gen11RoutineFields copy={copy} draft={draft} setDraft={setDraft} /> : null}

        {routineKind === "gen2" ? (
          <NumberListEditor
            label={copy.valueList}
            values={draft.valueList}
            onChange={(values) =>
              setDraft((current) => ({ ...current, valueList: values.slice(0, MAX_GEN_ARGUMENT_COUNT) }))
            }
            addLabel={copy.add}
            deleteLabel={copy.deleteShort}
            keepOneTitle={copy.keepAtLeastOneEntry}
            removeRowTitle={copy.removeRow}
          />
        ) : null}

        {routineKind === "gen7" ? <Gen7RoutineFields copy={copy} draft={draft} setDraft={setDraft} /> : null}

        {routineKind === "gen17" ? <Gen17RoutineFields copy={copy} draft={draft} setDraft={setDraft} /> : null}

        {routineKind === "gen19" ? <Gen19RoutineFields copy={copy} draft={draft} setDraft={setDraft} /> : null}

        {routineKind === "gen20" ? (
          <Gen20RoutineFields copy={copy} draft={draft} setDraft={setDraft} gen20WindowOptions={gen20WindowOptions} />
        ) : null}

        {routineKind === "gen1" ? (
          <Gen1RoutineFields
            copy={copy}
            draft={draft}
            setDraft={setDraft}
            uploading={uploading}
            uploadError={uploadError}
            onClearSampleAsset={onClearSampleAsset}
            onUploadSampleFile={onUploadSampleFile}
          />
        ) : null}

        {routineKind === "raw" ? <RawArgumentsRoutineFields copy={copy} draft={draft} setDraft={setDraft} /> : null}
      </div>
    </SelectedRow.Provider>
  );
}
