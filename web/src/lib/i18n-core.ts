import fr from "./locales/fr";
import type { Language } from "./types";

export type Vars = Record<string, string | number>;

const DICTIONARIES: Record<Language, Record<string, string>> = { en: {}, fr };

function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}

/** English is the source text. Other languages look the sentence up and fall back to English. */
export function translate(language: Language, text: string, vars?: Vars): string {
  return fill(DICTIONARIES[language][text] ?? text, vars);
}
