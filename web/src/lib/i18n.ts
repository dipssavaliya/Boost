import { useCallback } from "react";
import { translate, type Vars } from "./i18n-core";
import { usePreferences } from "./preferences";
import type { Language } from "./types";

export { translate, type Vars };

export type Translate = (text: string, vars?: Vars) => string;

export function useT(): Translate {
  const { preferences } = usePreferences();
  const language = preferences.language;
  return useCallback((text: string, vars?: Vars) => translate(language, text, vars), [language]);
}

/** "1 task" / "3 tasks", in the student's language. */
export function plural(t: Translate, n: number, one: string, many: string): string {
  return t(n === 1 ? one : many, { n });
}

export function useLanguage(): Language {
  return usePreferences().preferences.language;
}
