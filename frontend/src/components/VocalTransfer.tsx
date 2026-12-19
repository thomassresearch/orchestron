import type { GuiLanguage } from "../types";
import { exportCopy } from "./exportCopy";

export type VocalEstimate = { bytes: number; voices: string[] };

export function VocalTransfer({ estimate, language, editable, change }: {
  estimate: VocalEstimate;
  language: GuiLanguage;
  editable: boolean;
  change: (value: boolean) => void;
}) {
  const t = exportCopy(language);
  return (
    <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950/60 p-3 text-sm">
      <div className="flex justify-between gap-3 font-semibold text-cyan-200">
        <span>{t.vocals}</span>
        <span>{editable ? "0" : (estimate.bytes / 1048576).toFixed(2)} MiB</span>
      </div>
      <p className="break-words text-slate-300">{estimate.voices.join(" · ")}</p>
      <p className="text-slate-400">{t.dependency}</p>
      {estimate.bytes > 0 && (
        <label className="flex cursor-pointer items-center gap-2 text-slate-100">
          <input type="checkbox" checked={editable} onChange={(event) => change(event.target.checked)} />
          {t.editable}
        </label>
      )}
    </div>
  );
}
