import type { GuiLanguage } from "../types";

const messages = {
  english: {
    conflict: "The saved performance changed or its revision is unknown. Your edits are still open. Use Clone to keep a copy, or load the latest performance.",
    patchConflict: "The saved instrument changed. Your edits are still open. Use Clone to keep a copy, or load the latest instrument.",
    recovery: "Saved to the library. Workspace recovery is pending. Keep this tab open until recovery succeeds or load the saved item again.",
    refresh: "Saved to the library. The list could not be refreshed.",
    imported: "Import saved. The instrument list could not be refreshed.",
    retry: "Refresh list"
  },
  german: {
    conflict: "Die Performance wurde geändert oder ihre Version ist unbekannt. Ihre Änderungen sind noch geöffnet. Mit „Klonen“ speichern Sie eine Kopie. Oder laden Sie die neueste Performance.",
    patchConflict: "Das Instrument wurde geändert. Ihre Änderungen sind noch geöffnet. Mit „Klonen“ speichern Sie eine Kopie. Oder laden Sie das neueste Instrument.",
    recovery: "In der Bibliothek gespeichert. Die Wiederherstellung steht noch aus. Lassen Sie diesen Tab bis zum Abschluss geöffnet oder laden Sie den gespeicherten Eintrag erneut.",
    refresh: "In der Bibliothek gespeichert. Die Liste konnte nicht aktualisiert werden.",
    imported: "Import gespeichert. Die Instrumentenliste konnte nicht aktualisiert werden.",
    retry: "Liste aktualisieren"
  },
  french: {
    conflict: "La performance a changé ou sa version est inconnue. Vos modifications restent ouvertes. Utilisez « Cloner » pour garder une copie ou chargez la dernière performance.",
    patchConflict: "L’instrument a changé. Vos modifications restent ouvertes. Utilisez « Cloner » pour garder une copie ou chargez le dernier instrument.",
    recovery: "Enregistré dans la bibliothèque. La récupération est en attente. Gardez cet onglet ouvert jusqu’à la fin de la récupération ou rechargez l’élément enregistré.",
    refresh: "Enregistré dans la bibliothèque. Impossible d’actualiser la liste.",
    imported: "Importation enregistrée. Impossible d’actualiser la liste des instruments.",
    retry: "Actualiser la liste"
  },
  spanish: {
    conflict: "La interpretación cambió o se desconoce su versión. Tus cambios siguen abiertos. Usa «Clonar» para guardar una copia o carga la última interpretación.",
    patchConflict: "El instrumento cambió. Tus cambios siguen abiertos. Usa «Clonar» para guardar una copia o carga el último instrumento.",
    recovery: "Guardado en la biblioteca. La recuperación está pendiente. Mantén abierta esta pestaña hasta que termine o vuelve a cargar el elemento guardado.",
    refresh: "Guardado en la biblioteca. No se pudo actualizar la lista.",
    imported: "Importación guardada. No se pudo actualizar la lista de instrumentos.",
    retry: "Actualizar lista"
  }
};

export const librarySaveCopy = (language: GuiLanguage) => messages[language];
