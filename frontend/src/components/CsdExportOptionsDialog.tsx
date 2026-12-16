import { useEffect, useId, useRef, useState } from "react";
import type { CsdExportOptions } from "../lib/bundleImportExport";
import type { GuiLanguage } from "../types";

const COPY = {
  english: {
    branches: "Remove unused instrument branches",
    branchesHelp: "Omit sounds the score never triggers to reduce file size. Leave unchecked if you plan to add notes to the CSD later.",
    companionLocation: "Place companion files in the assets/ subfolder",
    companionHelp: "Clear to place instrument opcodes (.udo), samples and other companion files beside the CSD.",
    label: "Maximum deviation", accurate: "More accurate", smaller: "Smaller file",
    help: "This limit applies only to curves that need approximation. Original curves, including note-start parameters, keep their sampled values. Higher limits can reduce fallback curve data but change the sound more. Step patterns and resets remain exact.",
    cancel: "Cancel", export: "Export CSD"
  },
  german: {
    branches: "Ungenutzte Instrumentenzweige entfernen",
    branchesHelp: "Spart Platz, indem Klänge entfallen, die der Score nie auslöst. Deaktiviert lassen, wenn du später Noten in der CSD-Datei hinzufügen möchtest.",
    companionLocation: "Begleitdateien im Unterordner assets/ ablegen",
    companionHelp: "Ohne Häkchen liegen Instrumenten-Opcodes (.udo), Samples und andere Begleitdateien neben der CSD-Datei.",
    label: "Maximale Abweichung", accurate: "Genauer", smaller: "Kleinere Datei",
    help: "Diese Grenze gilt nur für Kurven, die angenähert werden müssen. Originalkurven behalten ihre abgetasteten Werte, auch für Parameter beim Notenstart. Höhere Grenzen können die Näherungsdaten verkleinern, aber den Klang stärker verändern. Step-Patterns und Rücksetzwerte bleiben exakt.",
    cancel: "Abbrechen", export: "CSD exportieren"
  },
  french: {
    branches: "Supprimer les branches inutilisées des instruments",
    branchesHelp: "Réduit la taille du fichier en omettant les sons que la partition ne déclenche jamais. Laissez cette case décochée si vous prévoyez d’ajouter des notes au fichier CSD.",
    companionLocation: "Placer les fichiers associés dans le sous-dossier assets/",
    companionHelp: "Décochez pour placer les opcodes d’instruments (.udo), les échantillons et les autres fichiers associés à côté du CSD.",
    label: "Écart maximal", accurate: "Plus précis", smaller: "Fichier plus petit",
    help: "Cette limite concerne uniquement les courbes nécessitant une approximation. Les courbes originales conservent leurs valeurs échantillonnées, y compris pour les paramètres au début des notes. Une limite plus élevée peut réduire les données approximatives, mais modifier davantage le son. Les motifs Step et les réinitialisations restent exacts.",
    cancel: "Annuler", export: "Exporter CSD"
  },
  spanish: {
    branches: "Eliminar las ramas de instrumento no utilizadas",
    branchesHelp: "Reduce el tamaño del archivo al omitir los sonidos que la partitura nunca activa. Deja la casilla sin marcar si quieres añadir notas al CSD más adelante.",
    companionLocation: "Guardar los archivos asociados en la subcarpeta assets/",
    companionHelp: "Desmarca la casilla para guardar los opcodes de instrumentos (.udo), las muestras y los demás archivos asociados junto al CSD.",
    label: "Desviación máxima", accurate: "Más preciso", smaller: "Archivo más pequeño",
    help: "Este límite solo afecta a las curvas que necesitan aproximación. Las curvas originales mantienen sus valores muestreados, incluidos los parámetros al inicio de las notas. Un límite mayor puede reducir los datos aproximados, pero cambiar más el sonido. Los patrones Step y los reinicios permanecen exactos.",
    cancel: "Cancelar", export: "Exportar CSD"
  }
} satisfies Record<GuiLanguage, Record<string, string>>;

export function CsdExportOptionsDialog({ guiLanguage, score, showCurveAccuracy, onClose }: {
  guiLanguage: GuiLanguage;
  score: boolean;
  showCurveAccuracy: boolean;
  onClose: (options: CsdExportOptions | null) => void;
}) {
  const copy = COPY[guiLanguage];
  const id = useId();
  const [tolerance, setTolerance] = useState(1);
  const form = useRef<HTMLFormElement>(null);
  const [samplesInSubfolder, setSamplesInSubfolder] = useState(true);
  const [removeUnusedBranches, setRemoveUnusedBranches] = useState(false);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    form.current?.querySelector("input")?.focus();
    return () => previous?.focus();
  }, []);

  return <form ref={form} onSubmit={event => {
      event.preventDefault();
      onClose({
        ...(showCurveAccuracy && { controllerCurveTolerance: tolerance }),
        ...(score && removeUnusedBranches && { removeUnusedBranches }),
        samplesInSubfolder
      });
    }}>
      {showCurveAccuracy && <>
        <div className="mb-4 flex items-center justify-between gap-3">
          <label htmlFor={id} className="text-sm font-semibold text-slate-100">{copy.label}</label>
          <output htmlFor={id} className="min-w-20 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-center font-mono text-lg text-cyan-200">{tolerance} CC</output>
        </div>
        <input id={id} type="range" min={1} max={10} step={1} value={tolerance}
          aria-describedby={`${id}-help`} aria-valuetext={`${tolerance} CC`}
          onChange={event => setTolerance(Number(event.target.value))} className="w-[90%] accent-cyan-400" />
        <div className="mt-1 flex w-[90%] justify-between text-xs text-slate-400">
          <span>1 · {copy.accurate}</span><span>10 · {copy.smaller}</span>
        </div>
        <p id={`${id}-help`} className="mt-5 text-sm leading-relaxed text-slate-300">{copy.help}</p>
      </>}
      {score && <div className={showCurveAccuracy ? "mt-4 border-t border-slate-700 pt-4" : undefined}>
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <input type="checkbox" checked={removeUnusedBranches} aria-describedby={`${id}-branches`}
            onChange={event => setRemoveUnusedBranches(event.target.checked)} className="accent-cyan-400" />
          {copy.branches}
        </label>
        <p id={`${id}-branches`} className="mt-1 text-sm leading-relaxed text-slate-300">{copy.branchesHelp}</p>
      </div>}
      <div className={score ? "mt-4 border-t border-slate-700 pt-4" : undefined}>
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <input type="checkbox" checked={samplesInSubfolder} aria-describedby={`${id}-companions`}
            onChange={event => setSamplesInSubfolder(event.target.checked)} className="accent-cyan-400" />
          {copy.companionLocation}
        </label>
        <p id={`${id}-companions`} className="mt-1 text-sm text-slate-300">{copy.companionHelp}</p>
      </div>
      <div className="mt-5 flex justify-end gap-2 border-t border-slate-700 pt-4">
        <button type="button" onClick={() => onClose(null)} className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:border-slate-400">{copy.cancel}</button>
        <button type="submit" className="rounded-lg border border-cyan-500/70 bg-cyan-500/15 px-3 py-2 text-sm font-semibold text-cyan-200 hover:bg-cyan-500/25">{copy.export}</button>
      </div>
    </form>;
}
