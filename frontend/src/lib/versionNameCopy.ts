import { isApiError } from "../api/client";
import type { GuiLanguage } from "../types";

export const versionNameCopy = {
  english: { rename: "Rename version", apply: "Save name", cancel: "Cancel rename", duplicate: "This project already has a version with that name.", invalid: "Use 1–128 characters on one line. Remove angle brackets and invisible control characters." },
  german: { rename: "Version umbenennen", apply: "Namen speichern", cancel: "Umbenennen abbrechen", duplicate: "In diesem Projekt gibt es bereits eine Version mit diesem Namen.", invalid: "Verwende 1–128 Zeichen in einer Zeile. Entferne spitze Klammern und unsichtbare Steuerzeichen." },
  french: { rename: "Renommer la version", apply: "Enregistrer le nom", cancel: "Annuler le renommage", duplicate: "Une version de ce projet porte déjà ce nom.", invalid: "Utilisez 1 à 128 caractères sur une ligne. Retirez les chevrons et les caractères de contrôle invisibles." },
  spanish: { rename: "Renombrar versión", apply: "Guardar nombre", cancel: "Cancelar cambio de nombre", duplicate: "Este proyecto ya tiene una versión con ese nombre.", invalid: "Usa entre 1 y 128 caracteres en una línea. Elimina los signos < y > y los caracteres de control invisibles." }
};

export function versionNameError(error: unknown, language: GuiLanguage): string {
  if (isApiError(error) && (error.status === 409 || error.status === 422)) {
    const text = versionNameCopy[language];
    try {
      const { detail } = JSON.parse(error.body);
      if (detail === "A version in this performance already has that name.") return text.duplicate;
      if (Array.isArray(detail) && detail.some(issue => issue.loc?.at(-1) === "label")) return text.invalid;
    } catch { /* Other validation failures keep their API message. */ }
  }
  return error instanceof Error ? error.message : String(error);
}
