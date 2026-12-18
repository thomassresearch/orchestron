import type { GuiLanguage } from "../types";

const english = {
  edit: "Edit voice", banks: "Manage banks", library: "Voice bank library", current: "Current voice",
  exportVoice: "Export voice .syx", exportBank: "Export bank .syx", importFile: "Import voice or bank",
  newBank: "New bank", duplicate: "Duplicate", factory: "Copy factory bank", name: "Bank name",
  save: "Save bank", saved: "Saved to library.", remove: "Delete bank", unsaved: "Unsaved bank",
  discard: "Discard unsaved bank changes?", replace: "Replace this program?", overwrite: "Replace this cartridge?",
  store: "Store current voice", clear: "Clear", copy: "Copy", move: "Move", swap: "Swap", to: "To program",
  preview: "Preview program", restore: "End preview", back: "Back to voice", program: "Program", slot: "Cartridge slot",
  load: "Load into slot", saveVoice: "Store in instance", open: "Open library",
  invalid: "Choose a single DX7 voice or a 32-voice bank.", invalidName: "Enter a bank name without path separators.",
  conflict: "The name is in use or the library has changed. Rename the bank or reopen it.",
  stop: "Stop instruments", start: "Start instruments", live: "New notes use your edits. Stop instruments to change a cartridge.",
  instance: "Store a copy in this instance, then save the performance.", failed: "Could not update the voice. Try again.",
  stale: "The rack changed. Reopen the editor.", choose: "Choose a saved bank", newSlot: "Empty slot",
  auditioning: "Previewing", retry: "Retry", source: "Source node", replaceSlot: "Replace program"
};
const copies: Record<GuiLanguage, typeof english> = {
  english,
  german: {
    edit: "Stimme bearbeiten", banks: "Bänke verwalten", library: "Stimmenbibliothek", current: "Aktuelle Stimme",
    exportVoice: "Stimme als .syx", exportBank: "Bank als .syx", importFile: "Stimme oder Bank importieren",
    newBank: "Neue Bank", duplicate: "Duplizieren", factory: "Werksbank kopieren", name: "Bankname",
    save: "Bank speichern", saved: "In Bibliothek gespeichert.", remove: "Bank löschen", unsaved: "Ungespeicherte Bank",
    discard: "Ungespeicherte Bankänderungen verwerfen?", replace: "Dieses Programm ersetzen?", overwrite: "Diese Speicherkarte ersetzen?",
    store: "Aktuelle Stimme ablegen", clear: "Leeren", copy: "Kopieren", move: "Verschieben", swap: "Tauschen", to: "Zielprogramm",
    preview: "Programm vorhören", restore: "Vorhören beenden", back: "Zurück zur Stimme", program: "Programm", slot: "Speicherplatz",
    load: "In Speicherplatz laden", saveVoice: "In Instanz ablegen", open: "Bibliothek öffnen",
    invalid: "Eine DX7-Stimme oder eine Bank mit 32 Stimmen wählen.", invalidName: "Banknamen ohne Pfadtrenner eingeben.",
    conflict: "Name vergeben oder Bibliothek geändert. Bank umbenennen oder erneut öffnen.",
    stop: "Instrumente stoppen", start: "Instrumente starten", live: "Neue Noten verwenden die Änderungen. Zum Ändern der Speicherkarte Instrumente stoppen.",
    instance: "Kopie in dieser Instanz ablegen und Performance speichern.", failed: "Stimme konnte nicht aktualisiert werden. Erneut versuchen.",
    stale: "Rack geändert. Editor erneut öffnen.", choose: "Gespeicherte Bank wählen", newSlot: "Leerer Platz",
    auditioning: "Vorschau", retry: "Erneut versuchen", source: "Quellknoten", replaceSlot: "Programm ersetzen"
  },
  french: {
    edit: "Modifier la voix", banks: "Gérer les banques", library: "Bibliothèque de banques", current: "Voix actuelle",
    exportVoice: "Exporter la voix .syx", exportBank: "Exporter la banque .syx", importFile: "Importer une voix ou une banque",
    newBank: "Nouvelle banque", duplicate: "Dupliquer", factory: "Copier la banque d’usine", name: "Nom de banque",
    save: "Enregistrer la banque", saved: "Banque enregistrée.", remove: "Supprimer la banque", unsaved: "Banque non enregistrée",
    discard: "Abandonner les modifications de la banque ?", replace: "Remplacer ce programme ?", overwrite: "Remplacer cette cartouche ?",
    store: "Placer la voix actuelle", clear: "Effacer", copy: "Copier", move: "Déplacer", swap: "Échanger", to: "Programme cible",
    preview: "Écouter le programme", restore: "Fin de l’écoute", back: "Retour à la voix", program: "Programme", slot: "Emplacement",
    load: "Charger à cet emplacement", saveVoice: "Placer dans l’instance", open: "Ouvrir la bibliothèque",
    invalid: "Choisissez une voix DX7 ou une banque de 32 voix.", invalidName: "Saisissez un nom sans séparateurs de chemin.",
    conflict: "Nom déjà utilisé ou bibliothèque modifiée. Renommez ou rouvrez la banque.",
    stop: "Arrêter les instruments", start: "Démarrer les instruments", live: "Les nouvelles notes utilisent les réglages. Arrêtez les instruments pour changer de cartouche.",
    instance: "Placez une copie dans cette instance puis enregistrez la performance.", failed: "Échec de mise à jour. Réessayez.",
    stale: "Le rack a changé. Rouvrez l’éditeur.", choose: "Choisir une banque", newSlot: "Emplacement libre",
    auditioning: "Écoute", retry: "Réessayer", source: "Nœud source", replaceSlot: "Remplacer le programme"
  },
  spanish: {
    edit: "Editar voz", banks: "Gestionar bancos", library: "Biblioteca de bancos", current: "Voz actual",
    exportVoice: "Exportar voz .syx", exportBank: "Exportar banco .syx", importFile: "Importar voz o banco",
    newBank: "Nuevo banco", duplicate: "Duplicar", factory: "Copiar banco de fábrica", name: "Nombre del banco",
    save: "Guardar banco", saved: "Guardado en la biblioteca.", remove: "Eliminar banco", unsaved: "Banco sin guardar",
    discard: "¿Descartar los cambios del banco?", replace: "¿Reemplazar este programa?", overwrite: "¿Reemplazar este cartucho?",
    store: "Colocar voz actual", clear: "Vaciar", copy: "Copiar", move: "Mover", swap: "Intercambiar", to: "Programa de destino",
    preview: "Escuchar programa", restore: "Terminar escucha", back: "Volver a la voz", program: "Programa", slot: "Ranura",
    load: "Cargar en ranura", saveVoice: "Guardar en instancia", open: "Abrir biblioteca",
    invalid: "Elige una voz DX7 o un banco de 32 voces.", invalidName: "Introduce un nombre sin separadores de ruta.",
    conflict: "El nombre ya existe o la biblioteca cambió. Cambia el nombre o vuelve a abrir el banco.",
    stop: "Detener instrumentos", start: "Iniciar instrumentos", live: "Las notas nuevas usan los cambios. Detén los instrumentos para cambiar el cartucho.",
    instance: "Guarda una copia en esta instancia y guarda la interpretación.", failed: "No se pudo actualizar la voz. Inténtalo de nuevo.",
    stale: "El rack cambió. Vuelve a abrir el editor.", choose: "Elegir un banco guardado", newSlot: "Ranura vacía",
    auditioning: "Escuchando", retry: "Reintentar", source: "Nodo de origen", replaceSlot: "Reemplazar programa"
  }
};
export const dx7BankCopy = (language: GuiLanguage) => copies[language];
