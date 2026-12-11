import type { GuiLanguage } from "../types";
const labels = {
  norm: ["Normalized", "Normalisiert", "Normalisée", "Normalizada"],
  unscaled: ["Unscaled", "Unskaliert", "Sans mise à l’échelle", "Sin escalar"],
  point: ["Point", "Punkt", "Point", "Punto"],
  draw: ["Draw", "Zeichnen", "Dessiner", "Dibujar"],
  jump: ["Jump", "Sprung", "Saut", "Salto"],
  undo: ["Undo", "Rückgängig", "Annuler", "Deshacer"],
  redo: ["Redo", "Wiederholen", "Rétablir", "Rehacer"],
  position: ["Position", "Position", "Position", "Posición"],
  value: ["Value", "Wert", "Valeur", "Valor"],
  remove: ["Delete", "Löschen", "Supprimer", "Eliminar"],
  match: ["Match end to start", "Ende an Start angleichen", "Aligner la fin sur le début", "Igualar fin e inicio"],
  fit: ["Fit to table", "An Tabelle anpassen", "Ajuster à la table", "Ajustar a la tabla"],
  range: ["Range", "Bereich", "Plage", "Rango"],
  custom: ["Custom", "Eigener Bereich", "Personnalisé", "Personalizado"],
  snap: ["Snap", "Raster", "Aimantation", "Ajuste"],
  divisions: ["X divisions", "X-Teilungen", "Divisions X", "Divisiones X"],
  interval: ["Y interval", "Y-Intervall", "Intervalle Y", "Intervalo Y"],
  index: ["Index", "Index", "Indice", "Índice"],
  expand: ["Expand", "Vergrößern", "Agrandir", "Ampliar"],
  shrink: ["Reduce", "Verkleinern", "Réduire", "Reducir"],
  name: ["Node name", "Knotenname", "Nom du nœud", "Nombre del nodo"],
  advanced: ["Advanced", "Erweitert", "Avancé", "Avanzado"],
  verify: ["Verify with Csound", "Mit Csound prüfen", "Vérifier avec Csound", "Verificar con Csound"],
  waiting: ["Generating…", "Erzeuge…", "Calcul…", "Generando…"],
  stale: [
    "Changed since verification",
    "Seit Prüfung geändert",
    "Modifié depuis la vérification",
    "Cambios sin verificar"
  ],
  failed: [
    "Preview unavailable. Check the source and parameters.",
    "Vorschau nicht verfügbar. Quelle und Parameter prüfen.",
    "Aperçu indisponible. Vérifiez la source et les paramètres.",
    "Vista previa no disponible. Comprueba el origen y los parámetros."
  ],
  timeout: [
    "Verification timed out",
    "Zeitüberschreitung bei Prüfung",
    "Délai de vérification dépassé",
    "Tiempo de verificación agotado"
  ],
  approx: ["Local estimate", "Lokale Näherung", "Estimation locale", "Estimación local"],
  authored: ["Input values", "Eingabewerte", "Valeurs saisies", "Valores introducidos"],
  normalized: ["Normalized estimate", "Normalisierte Näherung", "Estimation normalisée", "Estimación normalizada"],
  copy: ["Copy", "Kopieren", "Copier", "Copiar"],
  copied: ["Copied", "Kopiert", "Copié", "Copiado"],
  raw: [
    "Graph requires numeric parameters",
    "Grafik benötigt Zahlenwerte",
    "Le graphique nécessite des nombres",
    "El gráfico requiere valores numéricos"
  ],
  length: ["Segment total", "Segmentlänge gesamt", "Longueur totale", "Longitud total"],
  short: [
    "Unused locations are zero-filled.",
    "Freie Positionen werden mit Null gefüllt.",
    "Les positions libres sont remplies de zéros.",
    "Las posiciones libres se rellenan con ceros."
  ],
  long: [
    "Excess values are truncated.",
    "Überzählige Werte werden abgeschnitten.",
    "Les valeurs en trop sont tronquées.",
    "Se recortan los valores sobrantes."
  ],
  limit: [
    "Argument limit reached. Remove points first.",
    "Argumentlimit erreicht. Zuerst Punkte löschen.",
    "Limite atteinte. Supprimez des points.",
    "Límite alcanzado. Elimina puntos."
  ],
  invalid: [
    "Check segment lengths or ascending step positions starting at zero.",
    "Segmentlängen oder aufsteigende Schritte ab Null prüfen.",
    "Vérifiez les longueurs ou les positions croissantes depuis zéro.",
    "Comprueba las longitudes o posiciones ascendentes desde cero."
  ],
  size: [
    "Check table size. Use a power of two or that number plus one.",
    "Tabellengröße prüfen. Zweierpotenz oder Zweierpotenz plus eins verwenden.",
    "Taille à vérifier. Utilisez une puissance de deux ou ajoutez un.",
    "Comprueba el tamaño. Usa una potencia de dos o suma uno."
  ],
  only: [
    "GEN01 always uses ftgen",
    "GEN01 verwendet immer ftgen",
    "GEN01 utilise toujours ftgen",
    "GEN01 siempre usa ftgen"
  ],
  help: [
    "Click to add, drag to move, double-click to delete. Shift bypasses snap.",
    "Klicken fügt hinzu, Ziehen verschiebt, Doppelklick löscht. Umschalt ignoriert das Raster.",
    "Cliquez pour ajouter, glissez pour déplacer, double-cliquez pour supprimer. Maj ignore la grille.",
    "Clic para añadir, arrastra para mover y doble clic para borrar. Mayús ignora el ajuste."
  ],
  drawHelp: [
    "Draw over the part to replace. One stroke is one undo.",
    "Zu ersetzenden Bereich überzeichnen. Jeder Strich ist einzeln rückgängig.",
    "Dessinez sur la partie à remplacer. Chaque trait peut être annulé.",
    "Dibuja sobre la parte a sustituir. Cada trazo se puede deshacer."
  ],
  jumpHelp: [
    "Click where the value should jump.",
    "An der Sprungstelle klicken.",
    "Cliquez à l’endroit du saut.",
    "Haz clic donde deba saltar el valor."
  ],
  scale: [
    "Normalization rescales the output peak to 1.",
    "Normalisierung skaliert den Spitzenwert auf 1.",
    "La normalisation ajuste la crête à 1.",
    "La normalización ajusta el pico a 1."
  ],
  bars: ["Partial amplitudes", "Teiltonamplituden", "Amplitudes des partiels", "Amplitudes de parciales"],
  channel: ["Channel", "Kanal", "Canal", "Canal"],
  all: ["All", "Alle", "Tous", "Todos"],
  skip: ["Start (s)", "Start (s)", "Début (s)", "Inicio (s)"],
  phase: ["Phase (°)", "Phase (°)", "Phase (°)", "Fase (°)"],
  strength: ["Strength", "Stärke", "Intensité", "Intensidad"],
  edit: ["Edit table", "Tabelle bearbeiten", "Modifier la table", "Editar tabla"]
};
export function genText(language: GuiLanguage) {
  const index = { english: 0, german: 1, french: 2, spanish: 3 }[language];
  return (key: keyof typeof labels) => labels[key][index];
}
export type GenText = ReturnType<typeof genText>;
