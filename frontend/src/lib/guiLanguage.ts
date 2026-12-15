import type { GuiLanguage } from "../types";

export const GUI_LANGUAGE_OPTIONS: Array<{ value: GuiLanguage; label: string; lang: string }> = [
  { value: "german", label: "Deutsch", lang: "de" },
  { value: "english", label: "English", lang: "en" },
  { value: "spanish", label: "Español", lang: "es" },
  { value: "french", label: "Français", lang: "fr" }
];

const GUI_LANGUAGE_VALUES = new Set<GuiLanguage>(GUI_LANGUAGE_OPTIONS.map((option) => option.value));

export function normalizeGuiLanguage(value: unknown): GuiLanguage {
  if (typeof value !== "string") {
    return "english";
  }

  const candidate = value.toLowerCase();
  if (GUI_LANGUAGE_VALUES.has(candidate as GuiLanguage)) {
    return candidate as GuiLanguage;
  }

  return "english";
}
