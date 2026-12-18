import { useEffect, useState } from "react";

import { useNodeAssetUpload } from "../hooks/useNodeAssetUpload";
import { AssetUploadCard } from "./AssetUploadCard";
import { NodeEditorModalFrame } from "./NodeEditorModalFrame";
import { normalizeSfloadNodeConfig, type SfloadNodeConfig } from "../lib/sfloadNodeConfig";
import type { GuiLanguage } from "../types";

type SfloadEditorCopy = {
  title: string;
  nodeLabel: string;
  uploadSf2File: string;
  uploading: string;
  clearAsset: string;
  persistedAsset: string;
  note: string;
  close: string;
  save: string;
  uploadFailed: string;
  configureSfloadAria: (nodeId: string) => string;
};

const SFLOAD_EDITOR_COPY: Record<GuiLanguage, SfloadEditorCopy> = {
  english: {
    title: "sfload File Configuration",
    nodeLabel: "Node",
    uploadSf2File: "Upload SF2 File",
    uploading: "Uploading...",
    clearAsset: "Clear Asset",
    persistedAsset: "Uploaded asset",
    note: "Choose an SF2 SoundFont. Wait for its name to appear, then save.",
    close: "Close",
    save: "Save",
    uploadFailed: "Failed to upload SF2 file.",
    configureSfloadAria: (nodeId) => `sfload file configuration for ${nodeId}`
  },
  german: {
    title: "sfload-Dateikonfiguration",
    nodeLabel: "Node",
    uploadSf2File: "SF2-Datei hochladen",
    uploading: "Lade hoch...",
    clearAsset: "Asset entfernen",
    persistedAsset: "Hochgeladenes Asset",
    note: "Wähle eine SF2-SoundFont-Datei. Warte, bis der Dateiname erscheint, und speichere dann.",
    close: "Schliessen",
    save: "Speichern",
    uploadFailed: "SF2-Datei konnte nicht hochgeladen werden.",
    configureSfloadAria: (nodeId) => `sfload-Dateikonfiguration fuer ${nodeId}`
  },
  french: {
    title: "Configuration de fichier sfload",
    nodeLabel: "Noeud",
    uploadSf2File: "Televerser un fichier SF2",
    uploading: "Televersement...",
    clearAsset: "Retirer l'asset",
    persistedAsset: "Asset televerse",
    note: "Choisissez une banque de sons SF2. Attendez que son nom apparaisse, puis enregistrez.",
    close: "Fermer",
    save: "Enregistrer",
    uploadFailed: "Echec du televersement du fichier SF2.",
    configureSfloadAria: (nodeId) => `configuration du fichier sfload pour ${nodeId}`
  },
  spanish: {
    title: "Configuracion de archivo sfload",
    nodeLabel: "Nodo",
    uploadSf2File: "Subir archivo SF2",
    uploading: "Subiendo...",
    clearAsset: "Quitar asset",
    persistedAsset: "Asset subido",
    note: "Elige un banco de sonido SF2. Espera a que aparezca el nombre del archivo y guarda los cambios.",
    close: "Cerrar",
    save: "Guardar",
    uploadFailed: "No se pudo subir el archivo SF2.",
    configureSfloadAria: (nodeId) => `configuracion de archivo sfload para ${nodeId}`
  }
};

const ADSYN_EDITOR_COPY: Record<GuiLanguage, SfloadEditorCopy> = {
  english: {
    ...SFLOAD_EDITOR_COPY.english,
    title: "adsyn Analysis File", uploadSf2File: "Upload Analysis File",
    note: "Choose a hetro analysis file containing partial amplitude and frequency tracks. Audio recordings and SDIF files must be converted with Csound's analysis utilities first.",
    uploadFailed: "Failed to upload analysis file.",
    configureSfloadAria: (nodeId) => `adsyn analysis file for ${nodeId}`
  },
  german: {
    ...SFLOAD_EDITOR_COPY.german,
    title: "adsyn-Analysedatei", uploadSf2File: "Analysedatei hochladen",
    note: "Wähle eine hetro-Analysedatei mit Amplituden- und Frequenzverläufen der Teiltöne. Audioaufnahmen und SDIF-Dateien müssen zuerst mit den Csound-Analysewerkzeugen konvertiert werden.",
    uploadFailed: "Analysedatei konnte nicht hochgeladen werden.",
    configureSfloadAria: (nodeId) => `adsyn-Analysedatei für ${nodeId}`
  },
  french: {
    ...SFLOAD_EDITOR_COPY.french,
    title: "Fichier d’analyse adsyn", uploadSf2File: "Téléverser une analyse",
    note: "Choisissez un fichier d’analyse hetro contenant les amplitudes et fréquences des partiels. Convertissez d’abord les enregistrements audio et les fichiers SDIF avec les outils d’analyse Csound.",
    uploadFailed: "Échec du téléversement de l’analyse.",
    configureSfloadAria: (nodeId) => `fichier d’analyse adsyn pour ${nodeId}`
  },
  spanish: {
    ...SFLOAD_EDITOR_COPY.spanish,
    title: "Archivo de análisis adsyn", uploadSf2File: "Subir archivo de análisis",
    note: "Seleccione un archivo hetro con las amplitudes y frecuencias de los parciales. Convierta primero las grabaciones de audio y los archivos SDIF con las herramientas de análisis de Csound.",
    uploadFailed: "No se pudo subir el archivo de análisis.",
    configureSfloadAria: (nodeId) => `archivo de análisis adsyn para ${nodeId}`
  }
};

export function adsynEditorCopy(language: GuiLanguage): SfloadEditorCopy {
  return ADSYN_EDITOR_COPY[language];
}

interface SfloadNodeEditorModalProps {
  opcode?: "sfload" | "adsyn";
  nodeId: string;
  guiLanguage: GuiLanguage;
  initialConfig: SfloadNodeConfig;
  onClose: () => void;
  onSave: (config: SfloadNodeConfig) => void;
}

export function SfloadNodeEditorModal({
  opcode = "sfload",
  nodeId,
  guiLanguage,
  initialConfig,
  onClose,
  onSave
}: SfloadNodeEditorModalProps) {
  const copy = opcode === "adsyn" ? adsynEditorCopy(guiLanguage) : SFLOAD_EDITOR_COPY[guiLanguage];
  const [draft, setDraft] = useState<SfloadNodeConfig>(() => normalizeSfloadNodeConfig(initialConfig));
  const { uploading, uploadError, clearAsset, handleUploadFile } =
    useNodeAssetUpload(nodeId, initialConfig, setDraft, copy.uploadFailed);

  useEffect(() => {
    setDraft(normalizeSfloadNodeConfig(initialConfig));
  }, [nodeId, initialConfig]);

  const footer = (
    <>
      <button
        type="button"
        onClick={onClose}
        className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-slate-200 transition hover:border-slate-400"
      >
        {copy.close}
      </button>
      <button
        type="button"
        disabled={uploading}
        onClick={() => onSave(normalizeSfloadNodeConfig(draft))}
        className="rounded-lg border border-cyan-500/60 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-50"
      >
        {copy.save}
      </button>
    </>
  );

  return (
    <NodeEditorModalFrame
      ariaLabel={copy.configureSfloadAria(nodeId)}
      title={copy.title}
      nodeId={nodeId}
      nodeLabel={copy.nodeLabel}
      closeLabel={copy.close}
      onClose={onClose}
      footer={footer}
    >
          <div className="rounded-xl border border-slate-700 bg-slate-950/60 p-3">
            <div className="rounded-md border border-slate-700 bg-slate-900/70 px-3 py-2 text-xs text-slate-300">
              {copy.note}
            </div>

            <div className="mt-3">
              <AssetUploadCard
                accept={opcode === "adsyn" ? "" : ".sf2"}
                asset={draft.sampleAsset}
                uploading={uploading}
                uploadError={uploadError}
                uploadLabel={copy.uploadSf2File}
                uploadingLabel={copy.uploading}
                clearLabel={copy.clearAsset}
                persistedAssetLabel={copy.persistedAsset}
                onClearAsset={clearAsset}
                onUploadFile={handleUploadFile}
              />
            </div>
          </div>

    </NodeEditorModalFrame>
  );
}
