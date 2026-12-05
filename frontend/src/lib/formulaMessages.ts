import type { GuiLanguage } from "../types";

const languageIndex = { english: 0, german: 1, french: 2, spanish: 3 };

const messages = {
  position: ["Position", "Position", "Position", "Posición"],
  empty: ["Enter a formula.", "Formel eingeben.", "Saisissez une formule.", "Introduce una fórmula."],
  unexpected: ["Unexpected token", "Unerwartetes Zeichen", "Élément inattendu", "Elemento inesperado"],
  expected: ["Expected", "Erwartet", "Élément attendu", "Se esperaba"],
  expression: ["Expected an expression.", "Ausdruck erwartet.", "Expression attendue.", "Se esperaba una expresión."],
  unknown: ["Unknown input", "Unbekannter Eingang", "Entrée inconnue", "Entrada desconocida"],
  unknownFunction: ["Unknown function", "Unbekannte Funktion", "Fonction inconnue", "Función desconocida"],
  arguments: ["Required arguments", "Benötigte Argumente", "Arguments requis", "Argumentos necesarios"],
  domain: ["Invalid argument", "Ungültiges Argument", "Argument incorrect", "Argumento inválido"],
  chain: ["Compare each pair using a < b && b < c.", "Paarweise vergleichen mit a < b && b < c.",
    "Comparez chaque paire avec a < b && b < c.", "Compara cada par con a < b && b < c."],
  zero: ["Remainder requires a nonzero divisor.", "Der Divisor für den Rest muss ungleich null sein.",
    "Le diviseur du reste doit être non nul.", "El divisor del resto debe ser distinto de cero."],
  rate: ["Expected I/K, received A. Use downsamp.", "I/K erwartet, A erhalten. Verwende downsamp.",
    "I/K attendu, A reçu. Utilisez downsamp.", "Se esperaba I/K y se recibió A. Usa downsamp."],
  complex: ["Formula too complex.", "Formel zu komplex.", "Formule trop complexe.", "Fórmula demasiado compleja."]
};

export function formulaMessages(language: GuiLanguage) {
  return (key: keyof typeof messages) => messages[key][languageIndex[language]];
}
