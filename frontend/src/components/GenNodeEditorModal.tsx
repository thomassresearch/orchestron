import { useEffect, useMemo, useRef, useState, type SetStateAction } from "react";

import { api } from "../api/client";
import { ModalFrame } from "./ModalFrame";
import { GenVisualizer } from "./GenVisualizer";
import { genText } from "../lib/genLabels";
import { breakpoints, invalidPoints } from "../lib/genDrawing";
import "./genEditor.css";
import { GenNodeRoutineFields } from "./GenNodeRoutineFields";
import {
  GEN_ROUTINE_OPTIONS,
  MAX_GEN_TABLE_SIZE,
  MAX_GEN_ARGUMENT_COUNT,
  buildGenNodePreview,
  genRoutineKindForNumber,
  normalizeGenNodeConfig,
  type GenAudioAssetRef,
  type GenNodeConfig
} from "../lib/genNodeConfig";
import type { GuiLanguage } from "../types";

type GenEditorCopy = {
  title: string;
  nodeLabel: string;
  close: string;
  tableGenerationMode: string;
  opcode: string;
  genRoutine: string;
  routineNumber: string;
  tableNumber: string;
  tableSize: string;
  startTime: string;
  normalizeTable: string;
  customRoutineNoteBeforeExpr: string;
  customRoutineNoteExprPrefix: string;
  customRoutineNoteAfterExpr: string;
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
  preview: string;
  effectiveGen: string;
  flattenedArgs: string;
  renderedLine: string;
  none: string;
  notes: string;
  gen01Note: string;
  ftgenonceNote: string;
  cancel: string;
  saveGen: string;
  customRoutineOption: (routineNumber: number) => string;
  configureGenNodeAria: (nodeId: string) => string;
  padsynthRoutineLabel: string;
  padsynthRoutineDescription: string;
  routineLabels: Partial<Record<number, string>>;
  routineDescriptions: Partial<Record<number, string>>;
  gen20WindowLabels: Record<number, string>;
  customWindowOption: (value: number) => string;
};

const PADSYNTH_ROUTINE_NAME = "padsynth";
const PADSYNTH_SELECT_VALUE = `name:${PADSYNTH_ROUTINE_NAME}`;

export const GEN_EDITOR_COPY: Record<GuiLanguage, GenEditorCopy> = {
  english: {
    title: "GEN Editor",
    nodeLabel: "Node",
    close: "Close",
    tableGenerationMode: "Table Generation Mode",
    opcode: "Opcode",
    genRoutine: "GEN Routine",
    routineNumber: "Routine Number",
    tableNumber: "Table Number",
    tableSize: "Table Size",
    startTime: "Start Time",
    normalizeTable: "Normalize table (use positive GEN number)",
    customRoutineNoteBeforeExpr:
      "Custom GEN routine. Use the raw arguments editor below. For string literals, wrap values in quotes. Use",
    customRoutineNoteExprPrefix: "expr:",
    customRoutineNoteAfterExpr: "to force an unquoted expression.",
    routineParameters: "Routine Parameters",
    add: "Add",
    deleteShort: "Del",
    keepAtLeastOneEntry: "Keep at least one entry",
    removeRow: "Remove row",
    harmonicAmplitudes: "Harmonic Amplitudes",
    valueList: "Value List",
    startValue: "Start Value",
    segmentsLengthValue: "Segments (length, value)",
    nh: "nh (harmonics)",
    lh: "lh (lowest harmonic)",
    rMultiplier: "r (multiplier)",
    gen17Hint:
      "Enter ascending x/y pairs. GEN17 commonly uses negative generator mode (disable normalization) for raw mappings.",
    partialNumber: "Partial number",
    partialStrength: "Strength",
    partialPhase: "Phase (°)",
    partialOffset: "DC offset",
    gen19Hint:
      "Partial numbers must be positive; fractional values and negative strengths are allowed. Offsets are added after strength scaling. Use a power-of-two table size, optionally plus one.",
    xyPairs: "x/y Pairs",
    windowType: "Window Type",
    max: "max",
    opt: "opt",
    gen20NoOpt: "This window type does not use the optional GEN20 parameter.",
    uploadAudioFile: "Upload Audio File",
    uploading: "Uploading...",
    clearAsset: "Clear Asset",
    persistedAsset: "Persisted asset",
    skipTime: "Skip Time",
    format: "Format",
    channel: "Channel",
    rawArguments: "Raw Arguments",
    rawArgsHelpBeforeExpr: "Use commas or new lines. Strings should be quoted. Prefix with",
    rawArgsHelpExprPrefix: "expr:",
    rawArgsHelpAfterExpr: "to emit an unquoted expression.",
    preview: "Preview",
    effectiveGen: "Effective GEN",
    flattenedArgs: "Flattened Args",
    renderedLine: "Rendered Line",
    none: "(none)",
    notes: "Notes",
    gen01Note: "Upload a sound and drag the start marker.",
    ftgenonceNote: "ftgenonce ignores Start Time.",
    cancel: "Cancel",
    saveGen: "Save GEN",
    customRoutineOption: (routineNumber) => `Custom GEN${routineNumber}`,
    configureGenNodeAria: (nodeId) => `GEN editor for ${nodeId}`,
    padsynthRoutineLabel: "GENpadsynth - padsynth algorithm",
    padsynthRoutineDescription: [
      `Paul Octavian Nasca's "padsynth algorithm" adds bandwidth to each partial of a periodic weaveform. This bandwidth is heard as color, movement, and additional richness of sound.`,
      "Initialization",
      "- table_size -- Function table size. Should be large, e.g. 2^18 == 262144. Must be a power of 2 or power-of-2 plus 1 (see f statement).",
      "- fundamental_frequency -- Fundamental frequency for the generated table.",
      "- partial_bandwidth -- Bandwidth of each partial in cents.",
      "- partial_scale -- Scaling factor for bandwidth of each partial (log of increase/decrease with partial frequency, 0 is no stretch or shrink).",
      "- harmonic_stretch -- Harmonic stretch/shrink for all partials (1 is harmonic).",
      "- profile_shape -- Number specifying the shape of the bandwidth profile: 1 = Gaussian, 2 = square, and 3 = exponential",
      "- profile_shape_parameter -- Parameter passed to the function generating the profile shape, e.g. exponent.",
      "- partial1_amplitude, partial2_amplitude, ... -- Amplitudes for each partial (may be zero)."
    ].join("\n"),
    routineLabels: {
      1: "GEN01 - Audio File",
      2: "GEN02 - Value List",
      7: "GEN07 - Segments",
      8: "GEN08 - Cubic Spline Segments",
      10: "GEN10 - Harmonic Sine Partials",
      11: "GEN11 - Harmonic Cosine Partials",
      17: "GEN17 - Step Table From x/y Pairs",
      19: "GEN19 - Sinusoidal Partials with DC Offset",
      20: "GEN20 - Window / Distribution Function"
    },
    routineDescriptions: {
      1: "Load an uploaded sound file into a function table.",
      2: "Enter literal values copied into the table.",
      7: "Define a start value and line segments using length/value pairs.",
      8: "Define a start value and cubic spline segments using length/value pairs.",
      10: "Enter harmonic amplitudes (1st, 2nd, 3rd partial, ...).",
      11: "Specify number of harmonics, lowest harmonic, and harmonic multiplier.",
      17: "Specify x/y point pairs for stepped lookup mappings (often used unnormalized).",
      19: "Set each partial’s number, strength, phase in degrees, and DC offset.",
      20: "Generate a window or distribution by window type, max value, and optional parameter."
    },
    gen20WindowLabels: {
      1: "Hamming",
      2: "Hanning",
      3: "Bartlett (triangle)",
      4: "Blackman (3-term)",
      5: "Blackman-Harris (4-term)",
      6: "Gaussian",
      7: "Kaiser",
      8: "Rectangle",
      9: "Sinc"
    },
    customWindowOption: (value) => `Custom ${value}`
  },
  german: {
    title: "GEN-Editor",
    nodeLabel: "Node",
    close: "Schliessen",
    tableGenerationMode: "Tabellengenerierung",
    opcode: "Opcode",
    genRoutine: "GEN-Routine",
    routineNumber: "Routinennummer",
    tableNumber: "Tabellennummer",
    tableSize: "Tabellengroesse",
    startTime: "Startzeit",
    normalizeTable: "Tabelle normalisieren (positive GEN-Nummer verwenden)",
    customRoutineNoteBeforeExpr:
      "Benutzerdefinierte GEN-Routine. Verwende unten den Raw-Argument-Editor. String-Literale in Anfuehrungszeichen setzen. Mit",
    customRoutineNoteExprPrefix: "expr:",
    customRoutineNoteAfterExpr: "einen unquotierten Ausdruck erzwingen.",
    routineParameters: "Routinenparameter",
    add: "Hinzufuegen",
    deleteShort: "Del",
    keepAtLeastOneEntry: "Mindestens einen Eintrag behalten",
    removeRow: "Zeile entfernen",
    harmonicAmplitudes: "Harmonische Amplituden",
    valueList: "Werteliste",
    startValue: "Startwert",
    segmentsLengthValue: "Segmente (Laenge, Wert)",
    nh: "nh (Harmonische)",
    lh: "lh (niedrigste Harmonische)",
    rMultiplier: "r (Multiplikator)",
    gen17Hint:
      "Aufsteigende x/y-Paare eingeben. GEN17 verwendet oft negativen Generator-Modus (Normalisierung deaktivieren) fuer rohe Mappings.",
    partialNumber: "Teiltonnummer",
    partialStrength: "Stärke",
    partialPhase: "Phase (°)",
    partialOffset: "Gleichanteil",
    gen19Hint:
      "Teiltonnummern müssen positiv sein; Bruchteile und negative Stärken sind erlaubt. Gleichanteile werden nach der Skalierung addiert. Tabellengröße: Zweierpotenz, optional plus eins.",
    xyPairs: "x/y-Paare",
    windowType: "Fenstertyp",
    max: "max",
    opt: "opt",
    gen20NoOpt: "Dieser Fenstertyp verwendet keinen optionalen GEN20-Parameter.",
    uploadAudioFile: "Audiodatei hochladen",
    uploading: "Lade hoch...",
    clearAsset: "Asset entfernen",
    persistedAsset: "Persistiertes Asset",
    skipTime: "Startoffset",
    format: "Format",
    channel: "Kanal",
    rawArguments: "Raw-Argumente",
    rawArgsHelpBeforeExpr: "Kommas oder neue Zeilen verwenden. Strings in Anfuehrungszeichen setzen. Praefix",
    rawArgsHelpExprPrefix: "expr:",
    rawArgsHelpAfterExpr: "fuer unquotierten Ausdruck.",
    preview: "Vorschau",
    effectiveGen: "Effektives GEN",
    flattenedArgs: "Aufgeloeste Args",
    renderedLine: "Gerenderte Zeile",
    none: "(keine)",
    notes: "Hinweise",
    gen01Note: "Audiodatei hochladen und Startmarke verschieben.",
    ftgenonceNote: "ftgenonce ignoriert die Startzeit.",
    cancel: "Abbrechen",
    saveGen: "GEN speichern",
    customRoutineOption: (routineNumber) => `Benutzerdef. GEN${routineNumber}`,
    configureGenNodeAria: (nodeId) => `GEN-Editor fuer ${nodeId}`,
    padsynthRoutineLabel: "GENpadsynth - padsynth algorithm",
    padsynthRoutineDescription: [
      `Paul Octavian Nascas "padsynth algorithm" fügt jedem Partial einer periodischen Wellenform Bandbreite hinzu. Diese Bandbreite wird als Klangfarbe, Bewegung und zusätzliche Klangfülle wahrgenommen.`,
      "Initialisierung",
      "- table_size -- Größe der Funktionstabelle. Sollte groß sein, z. B. 2^18 == 262144. Muss eine Zweierpotenz oder Zweierpotenz plus 1 sein (siehe f-Statement).",
      "- fundamental_frequency -- Grundfrequenz der erzeugten Tabelle.",
      "- partial_bandwidth -- Bandbreite jedes Partials in Cent.",
      "- partial_scale -- Skalierungsfaktor für die Bandbreite jedes Partials (Logarithmus der Zu-/Abnahme mit der Partialfrequenz, 0 bedeutet kein Strecken oder Stauchen).",
      "- harmonic_stretch -- Harmonische Streckung/Stauchung fuer alle Partials (1 ist harmonisch).",
      "- profile_shape -- Zahl fuer die Form des Bandbreitenprofils: 1 = Gaussian, 2 = square und 3 = exponential",
      "- profile_shape_parameter -- Parameter für die Funktion, die die Profilform erzeugt, z. B. Exponent.",
      "- partial1_amplitude, partial2_amplitude, ... -- Amplituden für jedes Partial (dürfen null sein)."
    ].join("\n"),
    routineLabels: {
      1: "GEN01 - Audiodatei",
      2: "GEN02 - Werteliste",
      7: "GEN07 - Segmente",
      8: "GEN08 - Kubische Spline-Segmente",
      10: "GEN10 - Harmonische Sinus-Teiltone",
      11: "GEN11 - Harmonische Kosinus-Teiltone",
      17: "GEN17 - Stufentabelle aus x/y-Paaren",
      19: "GEN19 - Sinus-Teiltöne mit Gleichanteil",
      20: "GEN20 - Fenster / Verteilungsfunktion"
    },
    routineDescriptions: {
      1: "Laedt eine hochgeladene Audiodatei in eine Funktionstabelle.",
      2: "Trage Literalwerte ein, die in die Tabelle kopiert werden.",
      7: "Definiere Startwert und Liniensegmente ueber Laenge/Wert-Paare.",
      8: "Definiere Startwert und kubische Spline-Segmente ueber Laenge/Wert-Paare.",
      10: "Trage harmonische Amplituden ein (1., 2., 3. Partial, ...).",
      11: "Anzahl Harmonische, niedrigste Harmonische und Harmonik-Multiplikator festlegen.",
      17: "x/y-Paare fuer gestufte Lookup-Mappings festlegen (oft unnormalisiert).",
      19: "Teiltonnummer, Stärke, Phase in Grad und Gleichanteil je Teilton einstellen.",
      20: "Fenster/Verteilung ueber Fenstertyp, Maximalwert und optionalen Parameter erzeugen."
    },
    gen20WindowLabels: {
      1: "Hamming",
      2: "Hanning",
      3: "Bartlett (Dreieck)",
      4: "Blackman (3-Term)",
      5: "Blackman-Harris (4-Term)",
      6: "Gaussian",
      7: "Kaiser",
      8: "Rechteck",
      9: "Sinc"
    },
    customWindowOption: (value) => `Benutzerdef. ${value}`
  },
  french: {
    title: "Editeur GEN",
    nodeLabel: "Noeud",
    close: "Fermer",
    tableGenerationMode: "Generation de table",
    opcode: "Opcode",
    genRoutine: "Routine GEN",
    routineNumber: "Numero de routine",
    tableNumber: "Numero de table",
    tableSize: "Taille de table",
    startTime: "Temps de depart",
    normalizeTable: "Normaliser la table (utiliser un numero GEN positif)",
    customRoutineNoteBeforeExpr:
      "Routine GEN personnalisee. Utilisez l'editeur d'arguments bruts ci-dessous. Mettez les chaines entre guillemets. Utilisez",
    customRoutineNoteExprPrefix: "expr:",
    customRoutineNoteAfterExpr: "pour forcer une expression non quotee.",
    routineParameters: "Parametres de routine",
    add: "Ajouter",
    deleteShort: "Suppr",
    keepAtLeastOneEntry: "Conserver au moins une entree",
    removeRow: "Supprimer ligne",
    harmonicAmplitudes: "Amplitudes harmoniques",
    valueList: "Liste de valeurs",
    startValue: "Valeur initiale",
    segmentsLengthValue: "Segments (longueur, valeur)",
    nh: "nh (harmoniques)",
    lh: "lh (plus basse harmonique)",
    rMultiplier: "r (multiplicateur)",
    gen17Hint:
      "Saisissez des paires x/y croissantes. GEN17 utilise souvent un mode generateur negatif (normalisation desactivee) pour des mappings bruts.",
    partialNumber: "Numéro de partielle",
    partialStrength: "Amplitude",
    partialPhase: "Phase (°)",
    partialOffset: "Décalage continu",
    gen19Hint:
      "Les numéros de partielles doivent être positifs ; les fractions et amplitudes négatives sont admises. Les décalages sont ajoutés après la mise à l’échelle. Taille : puissance de deux, éventuellement plus un.",
    xyPairs: "Paires x/y",
    windowType: "Type de fenetre",
    max: "max",
    opt: "opt",
    gen20NoOpt: "Ce type de fenetre n'utilise pas le parametre optionnel GEN20.",
    uploadAudioFile: "Televerser un fichier audio",
    uploading: "Televersement...",
    clearAsset: "Effacer asset",
    persistedAsset: "Asset persiste",
    skipTime: "Temps de saut",
    format: "Format",
    channel: "Canal",
    rawArguments: "Arguments bruts",
    rawArgsHelpBeforeExpr: "Utilisez des virgules ou des nouvelles lignes. Les chaines doivent etre quotees. Prefixe",
    rawArgsHelpExprPrefix: "expr:",
    rawArgsHelpAfterExpr: "pour emettre une expression non quotee.",
    preview: "Apercu",
    effectiveGen: "GEN effectif",
    flattenedArgs: "Args aplatits",
    renderedLine: "Ligne rendue",
    none: "(aucun)",
    notes: "Notes",
    gen01Note: "Chargez un son et déplacez le repère de début.",
    ftgenonceNote: "ftgenonce ignore le temps de début.",
    cancel: "Annuler",
    saveGen: "Enregistrer GEN",
    customRoutineOption: (routineNumber) => `GEN${routineNumber} perso`,
    configureGenNodeAria: (nodeId) => `Editeur GEN pour ${nodeId}`,
    padsynthRoutineLabel: "GENpadsynth - padsynth algorithm",
    padsynthRoutineDescription: [
      `L'algorithme "padsynth" de Paul Octavian Nasca ajoute une bande passante à chaque partielle d'une forme d'onde périodique. Cette bande passante s'entend comme de la couleur, du mouvement et une richesse sonore supplémentaire.`,
      "Initialisation",
      "- table_size -- Taille de la table de fonction. Doit être grande, p. ex. 2^18 == 262144. Doit être une puissance de 2 ou une puissance de 2 plus 1 (voir instruction f).",
      "- fundamental_frequency -- Fréquence fondamentale de la table générée.",
      "- partial_bandwidth -- Bande passante de chaque partielle en cents.",
      "- partial_scale -- Facteur d'échelle de la bande passante de chaque partielle (log de l'augmentation/diminution avec la fréquence de la partielle, 0 = pas d'étirement ni de compression).",
      "- harmonic_stretch -- Étirement/compression harmonique pour toutes les partielles (1 = harmonique).",
      "- profile_shape -- Nombre indiquant la forme du profil de bande passante : 1 = Gaussian, 2 = square et 3 = exponential",
      "- profile_shape_parameter -- Paramètre passé à la fonction qui génère la forme du profil, p. ex. exposant.",
      "- partial1_amplitude, partial2_amplitude, ... -- Amplitudes de chaque partielle (peuvent être nulles)."
    ].join("\n"),
    routineLabels: {
      1: "GEN01 - Fichier audio",
      2: "GEN02 - Liste de valeurs",
      7: "GEN07 - Segments",
      8: "GEN08 - Segments spline cubique",
      10: "GEN10 - Partielles sinus harmoniques",
      11: "GEN11 - Partielles cosinus harmoniques",
      17: "GEN17 - Table par paires x/y",
      19: "GEN19 - Partielles sinus avec décalage continu",
      20: "GEN20 - Fonction fenetre / distribution"
    },
    routineDescriptions: {
      1: "Charge un fichier audio televerse dans une table de fonction.",
      2: "Saisissez des valeurs litterales copiees dans la table.",
      7: "Definissez une valeur initiale et des segments par paires longueur/valeur.",
      8: "Definissez une valeur initiale et des segments spline cubique par paires longueur/valeur.",
      10: "Saisissez les amplitudes harmoniques (1re, 2e, 3e partielle, ...).",
      11: "Definir nombre d'harmoniques, plus basse harmonique et multiplicateur harmonique.",
      17: "Definir des paires x/y pour des mappings lookup par paliers (souvent non normalises).",
      19: "Réglez le numéro, l’amplitude, la phase en degrés et le décalage continu de chaque partielle.",
      20: "Generer une fenetre/distribution par type de fenetre, valeur max et parametre optionnel."
    },
    gen20WindowLabels: {
      1: "Hamming",
      2: "Hanning",
      3: "Bartlett (triangle)",
      4: "Blackman (3-termes)",
      5: "Blackman-Harris (4-termes)",
      6: "Gaussienne",
      7: "Kaiser",
      8: "Rectangle",
      9: "Sinc"
    },
    customWindowOption: (value) => `Personnalise ${value}`
  },
  spanish: {
    title: "Editor GEN",
    nodeLabel: "Nodo",
    close: "Cerrar",
    tableGenerationMode: "Generacion de tabla",
    opcode: "Opcode",
    genRoutine: "Rutina GEN",
    routineNumber: "Numero de rutina",
    tableNumber: "Numero de tabla",
    tableSize: "Tamano de tabla",
    startTime: "Tiempo inicial",
    normalizeTable: "Normalizar tabla (usar numero GEN positivo)",
    customRoutineNoteBeforeExpr:
      "Rutina GEN personalizada. Usa el editor de argumentos raw abajo. Pon las cadenas entre comillas. Usa",
    customRoutineNoteExprPrefix: "expr:",
    customRoutineNoteAfterExpr: "para forzar una expresion sin comillas.",
    routineParameters: "Parametros de rutina",
    add: "Agregar",
    deleteShort: "Borr",
    keepAtLeastOneEntry: "Mantener al menos una entrada",
    removeRow: "Eliminar fila",
    harmonicAmplitudes: "Amplitudes armonicas",
    valueList: "Lista de valores",
    startValue: "Valor inicial",
    segmentsLengthValue: "Segmentos (longitud, valor)",
    nh: "nh (armonicos)",
    lh: "lh (armonico mas bajo)",
    rMultiplier: "r (multiplicador)",
    gen17Hint:
      "Introduce pares x/y ascendentes. GEN17 suele usar modo de generador negativo (desactivar normalizacion) para mapeos crudos.",
    partialNumber: "Número de parcial",
    partialStrength: "Amplitud",
    partialPhase: "Fase (°)",
    partialOffset: "Desplazamiento DC",
    gen19Hint:
      "Los números de parcial deben ser positivos; se permiten fracciones y amplitudes negativas. Los desplazamientos se suman después de escalar la amplitud. Tamaño: potencia de dos, opcionalmente más uno.",
    xyPairs: "Pares x/y",
    windowType: "Tipo de ventana",
    max: "max",
    opt: "opt",
    gen20NoOpt: "Este tipo de ventana no usa el parametro opcional de GEN20.",
    uploadAudioFile: "Subir archivo de audio",
    uploading: "Subiendo...",
    clearAsset: "Limpiar asset",
    persistedAsset: "Asset persistido",
    skipTime: "Tiempo de salto",
    format: "Formato",
    channel: "Canal",
    rawArguments: "Argumentos raw",
    rawArgsHelpBeforeExpr: "Usa comas o lineas nuevas. Las cadenas deben ir entre comillas. Prefijo",
    rawArgsHelpExprPrefix: "expr:",
    rawArgsHelpAfterExpr: "para emitir una expresion sin comillas.",
    preview: "Vista previa",
    effectiveGen: "GEN efectivo",
    flattenedArgs: "Args aplanados",
    renderedLine: "Linea renderizada",
    none: "(ninguno)",
    notes: "Notas",
    gen01Note: "Carga un sonido y arrastra el marcador de inicio.",
    ftgenonceNote: "ftgenonce ignora el tiempo de inicio.",
    cancel: "Cancelar",
    saveGen: "Guardar GEN",
    customRoutineOption: (routineNumber) => `GEN${routineNumber} personalizado`,
    configureGenNodeAria: (nodeId) => `Editor GEN para ${nodeId}`,
    padsynthRoutineLabel: "GENpadsynth - padsynth algorithm",
    padsynthRoutineDescription: [
      `El "padsynth algorithm" de Paul Octavian Nasca añade ancho de banda a cada parcial de una forma de onda periódica. Este ancho de banda se percibe como color, movimiento y riqueza adicional del sonido.`,
      "Inicialización",
      "- table_size -- Tamaño de la tabla de función. Debe ser grande, p. ej. 2^18 == 262144. Debe ser una potencia de 2 o una potencia de 2 más 1 (ver sentencia f).",
      "- fundamental_frequency -- Frecuencia fundamental de la tabla generada.",
      "- partial_bandwidth -- Ancho de banda de cada parcial en cents.",
      "- partial_scale -- Factor de escala del ancho de banda de cada parcial (logaritmo del aumento/disminución con la frecuencia del parcial, 0 = sin estiramiento ni compresión).",
      "- harmonic_stretch -- Estiramiento/compresión armónica para todos los parciales (1 = armónico).",
      "- profile_shape -- Número que especifica la forma del perfil de ancho de banda: 1 = Gaussian, 2 = square y 3 = exponential",
      "- profile_shape_parameter -- Parámetro que se pasa a la función que genera la forma del perfil, p. ej. exponente.",
      "- partial1_amplitude, partial2_amplitude, ... -- Amplitudes de cada parcial (pueden ser cero)."
    ].join("\n"),
    routineLabels: {
      1: "GEN01 - Archivo de audio",
      2: "GEN02 - Lista de valores",
      7: "GEN07 - Segmentos",
      8: "GEN08 - Segmentos spline cubica",
      10: "GEN10 - Parciales seno armonicos",
      11: "GEN11 - Parciales coseno armonicos",
      17: "GEN17 - Tabla escalonada por pares x/y",
      19: "GEN19 - Parciales seno con desplazamiento DC",
      20: "GEN20 - Funcion de ventana / distribucion"
    },
    routineDescriptions: {
      1: "Carga un archivo de audio subido en una tabla de funcion.",
      2: "Introduce valores literales copiados a la tabla.",
      7: "Define un valor inicial y segmentos con pares longitud/valor.",
      8: "Define un valor inicial y segmentos spline cubica con pares longitud/valor.",
      10: "Introduce amplitudes armonicas (1er, 2do, 3er parcial, ...).",
      11: "Especifica numero de armonicos, armonico mas bajo y multiplicador armonico.",
      17: "Especifica pares x/y para mapeos escalonados de lookup (a menudo sin normalizar).",
      19: "Ajusta el número, la amplitud, la fase en grados y el desplazamiento DC de cada parcial.",
      20: "Genera una ventana/distribucion por tipo de ventana, valor maximo y parametro opcional."
    },
    gen20WindowLabels: {
      1: "Hamming",
      2: "Hanning",
      3: "Bartlett (triangulo)",
      4: "Blackman (3 terminos)",
      5: "Blackman-Harris (4 terminos)",
      6: "Gaussiana",
      7: "Kaiser",
      8: "Rectangular",
      9: "Sinc"
    },
    customWindowOption: (value) => `Personalizado ${value}`
  }
};

function gen20WindowOptionsForLanguage(copy: GenEditorCopy): Array<{ value: number; label: string }> {
  return [1, 2, 3, 4, 5, 6, 7, 8, 9].map((value) => ({
    value,
    label: `${value} - ${copy.gen20WindowLabels[value] ?? "Window"}`
  }));
}

interface GenNodeEditorModalProps {
  nodeId: string;
  guiLanguage: GuiLanguage;
  initialConfig: GenNodeConfig;
  onClose: () => void;
  onSave: (config: GenNodeConfig) => void;
}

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

export function GenNodeEditorModal({ nodeId, guiLanguage, initialConfig, onClose, onSave }: GenNodeEditorModalProps) {
  const copy = GEN_EDITOR_COPY[guiLanguage];
  const t = genText(guiLanguage);
  const [selected, select] = useState(0);
  const [expanded, expand] = useState(false);
  const [copied, setCopied] = useState(false);
  const advanced = useRef<HTMLDetailsElement>(null);
  const routineInput = useRef<HTMLInputElement>(null);
  const [history, record] = useState(() => ({
    past: [] as GenNodeConfig[],
    draft: normalizeGenNodeConfig(initialConfig),
    future: [] as GenNodeConfig[]
  }));
  const { draft, past, future } = history;
  function setDraft(update: SetStateAction<GenNodeConfig>) {
    record(({ draft, past }) => {
      const next = typeof update === "function" ? update(draft) : update;
      return { past: [...past.slice(-99), draft], draft: next, future: [] };
    });
  }
  function undo() {
    if (past.length) record({ past: past.slice(0, -1), draft: past[past.length - 1], future: [draft, ...future] });
  }
  function redo() {
    if (future.length) record({ past: [...past, draft], draft: future[0], future: future.slice(1) });
  }
  useEffect(() => {
    select(0);
  }, [draft.routineNumber, draft.routineName]);
  useEffect(() => {
    setCopied(false);
  }, [draft]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    record({ past: [], draft: normalizeGenNodeConfig(initialConfig), future: [] });
    setUploadError(null);
  }, [initialConfig]);

  const selectedNamedRoutine = useMemo(() => draft.routineName.trim().toLowerCase(), [draft.routineName]);
  const isPadsynthRoutine = selectedNamedRoutine === PADSYNTH_ROUTINE_NAME;
  const routineKind = useMemo(
    () => (selectedNamedRoutine ? "raw" : genRoutineKindForNumber(draft.routineNumber)),
    [selectedNamedRoutine, draft.routineNumber]
  );
  const selectedRoutine = useMemo(
    () =>
      selectedNamedRoutine
        ? null
        : GEN_ROUTINE_OPTIONS.find((option) => option.value === Math.abs(Math.round(draft.routineNumber))),
    [selectedNamedRoutine, draft.routineNumber]
  );
  const preview = useMemo(() => buildGenNodePreview(draft), [draft]);
  const gen20WindowOptions = useMemo(() => gen20WindowOptionsForLanguage(copy), [copy]);
  const localizedRoutineLabel = (value: number, fallback: string): string => copy.routineLabels[value] ?? fallback;
  const selectedRoutineSelectValue = selectedNamedRoutine
    ? `name:${selectedNamedRoutine}`
    : `num:${Math.abs(Math.round(draft.routineNumber))}`;

  function setSampleAsset(asset: GenAudioAssetRef | null): void {
    setDraft((current) => ({ ...current, sampleAsset: asset }));
  }

  async function handleUploadFile(file: File): Promise<void> {
    setUploadError(null);
    setUploading(true);
    try {
      const uploaded = await api.uploadGenAudioAsset(file);
      setDraft((current) => ({
        ...current,
        sampleAsset: uploaded,
        samplePath: ""
      }));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Failed to upload audio file.");
    } finally {
      setUploading(false);
    }
  }

  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const k = event.key.toLowerCase();
      if (k !== "z" && k !== "y") return;
      event.stopPropagation();
      event.preventDefault();
      if (k === "y" || event.shiftKey) redo();
      else undo();
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const audio = routineKind === "gen1";
  const size = draft.tableSize;
  const unusualSize = !audio && (size < 1 || Boolean(size & (size - 1) && (size - 1) & (size - 2)));
  const tooMany = preview.args.length > MAX_GEN_ARGUMENT_COUNT;
  const mode = audio ? "ftgen" : draft.mode;
  const invalidCurve =
    (routineKind === "gen7" || routineKind === "gen17") && invalidPoints(draft.routineNumber, breakpoints(draft), size);
  const locked = invalidCurve || tooMany || (!audio && size === 0) || (routineKind === "gen19" && unusualSize);
  const header = (
    <div className="gen-controls gen-header">
      <label className="gen-routine">
        {copy.genRoutine}
        <select
          value={selectedRoutineSelectValue}
          onChange={(event) => {
            if (event.target.value === "custom") {
              if (selectedNamedRoutine) setDraft({ ...draft, routineName: "" });
              if (advanced.current) advanced.current.open = true;
              requestAnimationFrame(() => {
                routineInput.current?.focus();
                routineInput.current?.select();
              });
              return;
            }
            if (event.target.value === PADSYNTH_SELECT_VALUE) {
              setDraft((current) => ({ ...current, routineName: PADSYNTH_ROUTINE_NAME }));
              return;
            }
            const selectedValue = event.target.value.startsWith("num:")
              ? event.target.value.slice(4)
              : event.target.value;
            setDraft((current) => ({
              ...current,
              routineName: "",
              routineNumber: Math.max(1, parseIntegerInput(selectedValue, current.routineNumber))
            }));
          }}
          className="rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-xs text-slate-100 outline-none ring-cyan-400/30 transition focus:ring"
        >
          {GEN_ROUTINE_OPTIONS.map((option) => (
            <option key={`gen-routine-${option.value}`} value={`num:${option.value}`}>
              {localizedRoutineLabel(option.value, option.label)}
            </option>
          ))}
          <option value={PADSYNTH_SELECT_VALUE}>{copy.padsynthRoutineLabel}</option>
          <option value="custom">{copy.routineNumber}…</option>
          {!selectedNamedRoutine && !selectedRoutine ? (
            <option value={`num:${Math.abs(Math.round(draft.routineNumber))}`}>
              {copy.customRoutineOption(Math.abs(Math.round(draft.routineNumber)))}
            </option>
          ) : null}
        </select>
      </label>
      <label>
        {copy.tableNumber}
        <input
          type="number"
          value={draft.tableNumber}
          onChange={(e) => setDraft({ ...draft, tableNumber: parseIntegerInput(e.target.value, 0) })}
        />
      </label>
      <div role="group" aria-label={copy.opcode} title={audio ? t("only") : undefined} className="gen-mode">
        {(["ftgen", "ftgenonce"] as const).map((m) => (
          <button
            type="button"
            key={m}
            aria-pressed={mode === m}
            disabled={audio && m === "ftgenonce"}
            onClick={() => setDraft({ ...draft, mode: m })}
          >
            {m}
          </button>
        ))}
      </div>
      <label>
        {copy.tableSize}
        <input
          type="number"
          min={audio ? 0 : 1}
          max={MAX_GEN_TABLE_SIZE}
          value={size}
          onChange={(e) =>
            setDraft({
              ...draft,
              tableSize: Math.min(MAX_GEN_TABLE_SIZE, Math.max(0, parseIntegerInput(e.target.value, 0)))
            })
          }
        />
      </label>
      <label className="gen-normal">
        <input
          type="checkbox"
          disabled={!!selectedNamedRoutine}
          checked={draft.normalize}
          onChange={(e) => setDraft({ ...draft, normalize: e.target.checked })}
        />
        {copy.normalizeTable}
      </label>
    </div>
  );
  return (
    <ModalFrame
      ariaLabel={copy.configureGenNodeAria(nodeId)}
      title={copy.title}
      closeLabel={copy.close}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-[1260] flex items-center justify-center bg-slate-950/80 p-2"
      maxWidthClassName={expanded ? "max-w-[98vw]" : "max-w-5xl"}
      maxHeightClassName="max-h-[96dvh]"
      headerClassName="gen-modal-header shrink-0 border-b border-slate-700 px-4 py-2"
      subtitle={header}
      bodyClassName="min-h-0 overflow-y-auto p-3 sm:p-4"
      footerClassName="gen-controls gen-row shrink-0 border-t border-slate-700 px-4 py-2"
      footer={
        <>
          <button onClick={undo} disabled={!past.length}>
            {t("undo")}
          </button>
          <button onClick={redo} disabled={!future.length}>
            {t("redo")}
          </button>
          <button className="ml-auto" onClick={onClose}>
            {copy.cancel}
          </button>
          <button
            className="gen-save"
            disabled={locked || uploading}
            onClick={() => onSave(normalizeGenNodeConfig(draft))}
          >
            {copy.saveGen}
          </button>
        </>
      }
    >
      <div className="gen-body space-y-3 text-xs text-slate-200">
        <div className="gen-controls space-y-3">
          <div className="gen-row">
            <label className="grow">
              {t("name")}
              <input
                maxLength={80}
                placeholder={
                  selectedRoutine
                    ? localizedRoutineLabel(selectedRoutine.value, selectedRoutine.label)
                    : selectedNamedRoutine || copy.title
                }
                value={draft.displayName ?? ""}
                onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
              />
            </label>
            <button onClick={() => expand(!expanded)}>{t(expanded ? "shrink" : "expand")}</button>
          </div>
          {audio && (
            <div>
              {t("only")} · {copy.gen01Note}
            </div>
          )}
          {mode === "ftgenonce" && <div>{copy.ftgenonceNote}</div>}
          {unusualSize && <p className="text-amber-300">{t("size")}</p>}
          {tooMany && (
            <p role="alert" className="text-amber-300">
              {t("limit")}
            </p>
          )}
          <GenVisualizer
            key={selectedRoutineSelectValue}
            draft={draft}
            change={setDraft}
            selected={selected}
            select={select}
            t={t}
            height={expanded ? 440 : 246}
          />
        </div>
        <details open key={selectedRoutineSelectValue + "-rows"}>
          <summary>
            {copy.routineParameters} · {preview.args.length} / {MAX_GEN_ARGUMENT_COUNT}
          </summary>
          <div
            className="gen-rows"
            onFocus={(e) => {
              const row = e.target.closest("[data-gen-row]");
              if (row) select(Number(row.getAttribute("data-gen-row")) + (routineKind === "gen7" ? 1 : 0));
              else if (routineKind === "gen7") select(0);
            }}
          >
            <GenNodeRoutineFields
              selectedRow={selected - (routineKind === "gen7" ? 1 : 0)}
              copy={copy}
              routineKind={routineKind}
              draft={draft}
              setDraft={setDraft}
              gen20WindowOptions={gen20WindowOptions}
              uploading={uploading}
              uploadError={uploadError}
              onClearSampleAsset={() => setSampleAsset(null)}
              onUploadSampleFile={handleUploadFile}
            />
          </div>
        </details>
        <details
          className="gen-controls"
          ref={advanced}
          open={!initialConfig.routineName && genRoutineKindForNumber(initialConfig.routineNumber) === "raw"}
        >
          <summary>{t("advanced")}</summary>
          <div className="gen-row">
            <label>
              {copy.startTime}
              <input
                type="number"
                disabled={mode === "ftgenonce"}
                value={draft.startTime}
                onChange={(e) => setDraft({ ...draft, startTime: parseNumericInput(e.target.value, 0) })}
              />
            </label>
            {!selectedNamedRoutine && (
              <label>
                {copy.routineNumber}
                <input
                  ref={routineInput}
                  type="number"
                  min={1}
                  value={draft.routineNumber}
                  onChange={(e) =>
                    setDraft({ ...draft, routineNumber: Math.max(1, parseIntegerInput(e.target.value, 1)) })
                  }
                />
              </label>
            )}
          </div>
        </details>
        <details className="gen-controls">
          <summary>
            {copy.preview} · {preview.igen}
          </summary>
          <div className="space-y-2 break-words">
            <div>
              {copy.effectiveGen} · {preview.igen}
            </div>
            <div>
              {copy.flattenedArgs} · {preview.args.join(", ")}
            </div>
            <div className="gen-row">
              {copy.renderedLine}
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(preview.line);
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                {t(copied ? "copied" : "copy")}
              </button>
            </div>
            <pre className="whitespace-pre-wrap break-all font-mono text-cyan-200">{preview.line}</pre>
          </div>
        </details>
        <div className="whitespace-pre-line text-slate-400">
          {isPadsynthRoutine
            ? copy.padsynthRoutineDescription
            : selectedRoutine
              ? (copy.routineDescriptions[selectedRoutine.value] ?? selectedRoutine.description)
              : copy.customRoutineNoteBeforeExpr + " expr: " + copy.customRoutineNoteAfterExpr}
          {routineKind === "gen19" && (
            <a
              href="https://csound.com/docs/manual/GEN19.html"
              target="_blank"
              rel="noreferrer"
              className="block text-cyan-300 underline"
            >
              Csound GEN19
            </a>
          )}
        </div>
      </div>
    </ModalFrame>
  );
}
