import type { GuiLanguage, PerformanceControllerDefinition } from "../types";

const english = {
  group: "Controller Group", groupHelp: "Optional. Controllers with the same group share a labeled border in the rack.", groupInvalid: "Controller Group must contain at most 128 characters.",
  midiCC: "MIDI CC", midiUnavailable: "No MIDI channel", midiHelp: "Receive CC 1–50 on this instrument’s channel. Saved with this performance. Requires a running engine.",
  type: "Type", float: "Float", integer: "Integer", bool: "Bool", on: "On", off: "Off",
  increase: "Increase", decrease: "Decrease", reset: "Reset to patch default",
  invalidType: "Choose Float, Integer or Bool.", linearOnly: "Integer and Bool controllers require linear scale.",
  integerRequired: "Minimum, maximum and default must be safe integers (−9007199254740991 to 9007199254740991).",
  boolRequired: "Bool requires minimum 0, maximum 1 and default 0 or 1.",
  integerHelp: "Use the triangles or arrow keys to step by 1, or enter a whole number. Home/End selects the limits. Reset removes the override.",
  boolHelp: "Toggle On (1) or Off (0). Reset removes the override.",
  title: "Performance controller", configure: "Configure performance controller", node: "Node",
  min: "Minimum", max: "Maximum", default: "Default", scale: "Scale", label: "Label",
  linear: "Linear", logarithmic: "Logarithmic", save: "Save", close: "Close",
  finite: "Minimum, maximum and default must be finite numbers.", range: "Minimum must be smaller than maximum.",
  defaultRange: "Default must be within the range.", positive: "Logarithmic minimum must be greater than zero.",
  labelRequired: "Enter a label of 1–128 characters.", invalid: "Invalid controller configuration. Edit the patch to correct it.",
  help: "Drag vertically or use arrow keys; Shift adjusts finely. Double-click to reset to the patch default. Save Performance stores your settings.",
  live: "Live", restart: "Requires restart", unused: "Not connected", mixedHelp: "This controller also feeds an I-rate input, so all its destinations retain the initialization value.",
  nextNote: "Next note / phrase", continuous: "Live controls change sounding notes when every connected input accepts K-rate. Other connected controls take effect on the next note or legato phrase, or on restart for Continuous instruments.",
  reconciled: "Controller values and MIDI assignments were adjusted for changed types or ranges, removed controllers, or a missing MIDI channel.",
  sync: "Performance controller update failed", retry: "Retry"
};
type Copy = Record<keyof typeof english, string>;
const copies: Record<GuiLanguage, Copy> = {
  english,
  german: {
    group: "Reglergruppe", groupHelp: "Optional. Regler derselben Gruppe erhalten einen gemeinsamen beschrifteten Rahmen im Rack.", groupInvalid: "Die Reglergruppe darf höchstens 128 Zeichen enthalten.",
    midiCC: "MIDI CC", midiUnavailable: "Kein MIDI-Kanal", midiHelp: "CC 1–50 auf dem Kanal dieses Instruments empfangen. Wird in dieser Performance gespeichert. Die Engine muss laufen.",
    type: "Typ", float: "Fließkomma", integer: "Ganzzahl", bool: "Bool", on: "Ein", off: "Aus",
    increase: "Erhöhen", decrease: "Verringern", reset: "Auf Patch-Standard zurücksetzen",
    invalidType: "Fließkomma, Ganzzahl oder Bool wählen.", linearOnly: "Ganzzahl- und Bool-Regler benötigen eine lineare Skala.",
    integerRequired: "Minimum, Maximum und Standardwert müssen sichere Ganzzahlen sein (−9007199254740991 bis 9007199254740991).",
    boolRequired: "Bool benötigt Minimum 0, Maximum 1 und Standardwert 0 oder 1.",
    integerHelp: "Dreiecke oder Pfeiltasten ändern den Wert um 1; ganze Zahlen können direkt eingegeben werden. Pos1/Ende wählt die Grenzen. Zurücksetzen entfernt den eigenen Wert.",
    boolHelp: "Zwischen Ein (1) und Aus (0) umschalten. Zurücksetzen entfernt den eigenen Wert.",
    title: "Performance-Regler", configure: "Performance-Regler konfigurieren", node: "Knoten",
    min: "Minimum", max: "Maximum", default: "Standardwert", scale: "Skala", label: "Beschriftung",
    linear: "Linear", logarithmic: "Logarithmisch", save: "Speichern", close: "Schließen",
    finite: "Minimum, Maximum und Standardwert müssen endliche Zahlen sein.", range: "Das Minimum muss kleiner als das Maximum sein.",
    defaultRange: "Der Standardwert muss im Wertebereich liegen.", positive: "Das logarithmische Minimum muss größer als null sein.",
    labelRequired: "Eine Beschriftung mit 1–128 Zeichen eingeben.", invalid: "Ungültige Reglerkonfiguration. Bitte im Patch korrigieren.",
    help: "Vertikal ziehen oder Pfeiltasten verwenden; Umschalt erlaubt Feineinstellung. Doppelklick setzt auf den Patch-Standard zurück. Performance speichern sichert die Einstellungen.",
    live: "Live", restart: "Neustart erforderlich", unused: "Nicht verbunden", mixedHelp: "Dieser Regler versorgt auch einen I-Rate-Eingang. Deshalb behalten alle Ziele den Initialwert.",
    nextNote: "Nächste Note / Phrase", continuous: "Live-Regler wirken auf klingende Noten, wenn alle verbundenen Eingänge K-Rate akzeptieren. Andere verbundene Regler gelten ab der nächsten Note oder Legato-Phrase, bei kontinuierlichen Instrumenten ab dem Neustart.",
    reconciled: "Reglerwerte und MIDI-Zuweisungen wurden an geänderte Typen oder Wertebereiche, entfernte Regler oder einen fehlenden MIDI-Kanal angepasst.",
    sync: "Performance-Regler konnte nicht aktualisiert werden", retry: "Erneut versuchen"
  },
  french: {
    group: "Groupe de contrôleurs", groupHelp: "Facultatif. Les contrôleurs du même groupe partagent un cadre nommé dans le rack.", groupInvalid: "Le groupe doit contenir au plus 128 caractères.",
    midiCC: "MIDI CC", midiUnavailable: "Aucun canal MIDI", midiHelp: "Recevoir les CC 1–50 sur le canal de cet instrument. Enregistré avec cette performance. Le moteur doit être en marche.",
    type: "Type", float: "Décimal", integer: "Entier", bool: "Booléen", on: "Activé", off: "Désactivé",
    increase: "Augmenter", decrease: "Diminuer", reset: "Rétablir la valeur du patch",
    invalidType: "Choisissez Décimal, Entier ou Booléen.", linearOnly: "Les réglages entiers et booléens exigent une échelle linéaire.",
    integerRequired: "Le minimum, le maximum et la valeur par défaut doivent être des entiers sûrs (−9007199254740991 à 9007199254740991).",
    boolRequired: "Booléen exige un minimum de 0, un maximum de 1 et une valeur par défaut de 0 ou 1.",
    integerHelp: "Utilisez les triangles ou les flèches pour avancer de 1, ou saisissez un entier. Début/Fin choisit les limites. Réinitialiser supprime la valeur personnalisée.",
    boolHelp: "Basculez entre Activé (1) et Désactivé (0). Réinitialiser supprime la valeur personnalisée.",
    title: "Réglage de performance", configure: "Configurer le réglage de performance", node: "Nœud",
    min: "Minimum", max: "Maximum", default: "Valeur par défaut", scale: "Échelle", label: "Libellé",
    linear: "Linéaire", logarithmic: "Logarithmique", save: "Enregistrer", close: "Fermer",
    finite: "Le minimum, le maximum et la valeur par défaut doivent être des nombres finis.", range: "Le minimum doit être inférieur au maximum.",
    defaultRange: "La valeur par défaut doit être dans la plage.", positive: "Le minimum logarithmique doit être supérieur à zéro.",
    labelRequired: "Saisissez un libellé de 1 à 128 caractères.", invalid: "Configuration invalide. Corrigez le réglage dans le patch.",
    help: "Glissez verticalement ou utilisez les flèches ; Maj permet un réglage fin. Double-cliquez pour rétablir la valeur par défaut du patch. Enregistrer la performance conserve vos réglages.",
    live: "En direct", restart: "Redémarrage requis", unused: "Non connecté", mixedHelp: "Ce contrôleur alimente aussi une entrée I-rate ; toutes ses destinations conservent donc la valeur initiale.",
    nextNote: "Prochaine note / phrase", continuous: "Les contrôles en direct agissent sur les notes tenues si toutes les entrées connectées acceptent le taux K. Les autres contrôles connectés prennent effet à la prochaine note ou phrase legato, ou au redémarrage des instruments continus.",
    reconciled: "Les valeurs et affectations MIDI ont été adaptées aux types ou plages modifiés, aux contrôleurs supprimés ou à l’absence de canal MIDI.",
    sync: "Échec de la mise à jour du réglage de performance", retry: "Réessayer"
  },
  spanish: {
    group: "Grupo de controles", groupHelp: "Opcional. Los controles del mismo grupo comparten un borde con nombre en el rack.", groupInvalid: "El grupo debe contener como máximo 128 caracteres.",
    midiCC: "MIDI CC", midiUnavailable: "Sin canal MIDI", midiHelp: "Recibir CC 1–50 en el canal de este instrumento. Se guarda con esta interpretación. El motor debe estar en marcha.",
    type: "Tipo", float: "Decimal", integer: "Entero", bool: "Booleano", on: "Activado", off: "Desactivado",
    increase: "Aumentar", decrease: "Disminuir", reset: "Restablecer el valor del patch",
    invalidType: "Elija Decimal, Entero o Booleano.", linearOnly: "Los controles enteros y booleanos requieren una escala lineal.",
    integerRequired: "El mínimo, máximo y valor predeterminado deben ser enteros seguros (−9007199254740991 a 9007199254740991).",
    boolRequired: "Booleano requiere mínimo 0, máximo 1 y valor predeterminado 0 o 1.",
    integerHelp: "Use los triángulos o las flechas para cambiar de 1 en 1, o introduzca un entero. Inicio/Fin elige los límites. Restablecer elimina el valor personalizado.",
    boolHelp: "Alterne entre Activado (1) y Desactivado (0). Restablecer elimina el valor personalizado.",
    title: "Control de interpretación", configure: "Configurar control de interpretación", node: "Nodo",
    min: "Mínimo", max: "Máximo", default: "Valor predeterminado", scale: "Escala", label: "Etiqueta",
    linear: "Lineal", logarithmic: "Logarítmica", save: "Guardar", close: "Cerrar",
    finite: "El mínimo, máximo y valor predeterminado deben ser números finitos.", range: "El mínimo debe ser menor que el máximo.",
    defaultRange: "El valor predeterminado debe estar dentro del rango.", positive: "El mínimo logarítmico debe ser mayor que cero.",
    labelRequired: "Introduzca una etiqueta de 1 a 128 caracteres.", invalid: "Configuración no válida. Corríjala en el patch.",
    help: "Arrastre verticalmente o use las flechas; Mayús permite un ajuste fino. Haga doble clic para restablecer el valor del patch. Guardar interpretación conserva los ajustes.",
    live: "En vivo", restart: "Requiere reiniciar", unused: "Sin conexión", mixedHelp: "Este control también alimenta una entrada I-rate, por lo que todos sus destinos conservan el valor inicial.",
    nextNote: "Próxima nota / frase", continuous: "Los controles en vivo modifican las notas sostenidas si todas las entradas conectadas aceptan la tasa K. Los demás controles conectados se aplican en la siguiente nota o frase legato, o al reiniciar los instrumentos continuos.",
    reconciled: "Los valores y asignaciones MIDI se adaptaron a los tipos o rangos modificados, controles eliminados o la ausencia de canal MIDI.",
    sync: "No se pudo actualizar el control de interpretación", retry: "Reintentar"
  }
};
export const performanceControllerCopy = (language: GuiLanguage) => copies[language];

export function controllerTimingKey(mode: PerformanceControllerDefinition["update_mode"], continuous: boolean) {
  if (mode === "live" || mode === "unused") return mode;
  return continuous ? "restart" : "nextNote";
}
