import type { GuiLanguage } from "../../types";
import type { DefinitionRelationship, EditScope } from "../../lib/clipArranger/relationships";
import { scopeCopy } from "../../lib/clipArranger/scopeCopy";

const labels = {
  english: {
    selectedItems: (count: number) => `${count} selected items`,
    confirmRemoveTrack: (name: string, reversible = false) => `Remove track “${name}” and its clips?${reversible ? "" : " This clears arranger undo history."}`,
    moveTrackUp: "Move track up", moveTrackDown: "Move track down",
    clipName: "Clip name", renameClip: "Rename clip",
    groupName: "Group name", renameGroup: "Rename group", supergroupName: "Supergroup name", renameSupergroup: "Rename supergroup",
    renamePattern: "Rename pattern", patternName: "Pattern name", cancelEdits: "Cancel edits", discardEdits: "Discard edits", keepEditing: "Keep editing", closeQuestion: "Save changes to this pattern?", loopDetails: "Loop details", removeInstrument: "Remove instrument", usedBy: "Used by these tracks",
    settings: "Settings", barBeat: "Bar and beat", songTime: "Playhead time / total song length", pattern: "Save pattern here", structure: "Save structure here", linkedPattern: "Save linked pattern", linkedStructure: "Save linked structure", use: "use", uses: "uses", pass: "Pass", editPad: "Edit pad in Live", starter: "Create playable instrument" },
  german: {
    selectedItems: (count: number) => `${count} ausgewählte Elemente`,
    confirmRemoveTrack: (name: string, reversible = false) => `Spur „${name}“ und ihre Clips entfernen?${reversible ? "" : " Dadurch wird der Rückgängig-Verlauf des Arrangers gelöscht."}`,
    moveTrackUp: "Spur nach oben", moveTrackDown: "Spur nach unten",
    clipName: "Clipname", renameClip: "Clip umbenennen",
    groupName: "Gruppenname", renameGroup: "Gruppe umbenennen", supergroupName: "Supergruppenname", renameSupergroup: "Supergruppe umbenennen",
    renamePattern: "Pattern umbenennen", patternName: "Patternname", cancelEdits: "Bearbeitung abbrechen", discardEdits: "Änderungen verwerfen", keepEditing: "Weiter bearbeiten", closeQuestion: "Änderungen an diesem Pattern speichern?", loopDetails: "Schleifendetails", removeInstrument: "Instrument entfernen", usedBy: "Von diesen Spuren verwendet",
    settings: "Einstellungen", barBeat: "Takt und Schlag", songTime: "Zeitposition / gesamte Songdauer", pattern: "Pattern hier speichern", structure: "Struktur hier speichern", linkedPattern: "Verknüpftes Pattern speichern", linkedStructure: "Verknüpfte Struktur speichern", use: "Verwendung", uses: "Verwendungen", pass: "Durchlauf", editPad: "Pad in Live bearbeiten", starter: "Spielbares Instrument erstellen" },
  french: {
    selectedItems: (count: number) => `${count} éléments sélectionnés`,
    confirmRemoveTrack: (name: string, reversible = false) => `Retirer la piste « ${name} » et ses clips ?${reversible ? "" : " Cette action efface l’historique d’annulation de l’arrangeur."}`,
    moveTrackUp: "Monter la piste", moveTrackDown: "Descendre la piste",
    clipName: "Nom du clip", renameClip: "Renommer le clip",
    groupName: "Nom du groupe", renameGroup: "Renommer le groupe", supergroupName: "Nom du supergroupe", renameSupergroup: "Renommer le supergroupe",
    renamePattern: "Renommer le motif", patternName: "Nom du motif", cancelEdits: "Annuler les modifications", discardEdits: "Abandonner les modifications", keepEditing: "Continuer à modifier", closeQuestion: "Enregistrer les modifications de ce motif ?", loopDetails: "Détails de la boucle", removeInstrument: "Retirer l’instrument", usedBy: "Utilisé par ces pistes",
    settings: "Réglages", barBeat: "Mesure et temps", songTime: "Position de lecture / durée totale du morceau", pattern: "Enregistrer le motif ici", structure: "Enregistrer la structure ici", linkedPattern: "Enregistrer le motif lié", linkedStructure: "Enregistrer la structure liée", use: "utilisation", uses: "utilisations", pass: "Passage", editPad: "Modifier le pad dans Live", starter: "Créer un instrument jouable" },
  spanish: {
    selectedItems: (count: number) => `${count} elementos seleccionados`,
    confirmRemoveTrack: (name: string, reversible = false) => `¿Quitar la pista «${name}» y sus clips?${reversible ? "" : " Se borrará el historial de deshacer del arreglador."}`,
    moveTrackUp: "Subir pista", moveTrackDown: "Bajar pista",
    clipName: "Nombre del clip", renameClip: "Renombrar clip",
    groupName: "Nombre del grupo", renameGroup: "Renombrar grupo", supergroupName: "Nombre del supergrupo", renameSupergroup: "Renombrar supergrupo",
    renamePattern: "Renombrar patrón", patternName: "Nombre del patrón", cancelEdits: "Cancelar cambios", discardEdits: "Descartar cambios", keepEditing: "Seguir editando", closeQuestion: "¿Guardar los cambios en este patrón?", loopDetails: "Detalles del bucle", removeInstrument: "Quitar instrumento", usedBy: "Utilizado por estas pistas",
    settings: "Ajustes", barBeat: "Compás y pulso", songTime: "Tiempo de reproducción / duración total de la canción", pattern: "Guardar el patrón aquí", structure: "Guardar la estructura aquí", linkedPattern: "Guardar el patrón vinculado", linkedStructure: "Guardar la estructura vinculada", use: "uso", uses: "usos", pass: "Pasada", editPad: "Editar pad en En vivo", starter: "Crear instrumento tocable" }
};
export const arrangeCopy = (language: GuiLanguage) => labels[language];

export function arrangeSaveLabel(language: GuiLanguage, kind: "pattern" | "structure", scope: EditScope | null, relationship?: DefinitionRelationship) {
  const c = labels[language];
  if (scope === "local") return kind === "pattern" ? scopeCopy(language).saveLocal : c.structure;
  if (!scope || !relationship?.shared) return c[kind];
  const count = relationship.occurrences;
  return `${kind === "pattern" ? c.linkedPattern : c.linkedStructure} (${count} ${count === 1 ? c.use : c.uses})`;
}
