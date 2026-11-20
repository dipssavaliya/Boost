import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { appIconSvg } from "./appIcon";
import { setFormatLanguage } from "./format";
import { localStore } from "./storage";
import type { Preferences } from "./types";

/**
 * Comfort settings. They apply straight away, are remembered on this device (so the sign-in
 * page already looks right), and once signed in they are saved to the account.
 */
export const DEFAULT_PREFERENCES: Preferences = {
  theme: "system",
  accent: "teal",
  textSize: 100,
  highContrast: false,
  reduceMotion: typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches),
  font: "atkinson",
  relaxedSpacing: false,
  fewerThings: false,
  appIcon: "navy",
  language: navigator.language?.toLowerCase().startsWith("fr") ? "fr" : "en",
  captureKey: "ctrl+shift+space",
};

const STORAGE_KEY = "boost.comfort";

interface PreferencesValue {
  preferences: Preferences;
  update: (changes: Partial<Preferences>) => void;
  adopt: (prefs: Preferences) => void;
  setSyncEnabled: (enabled: boolean) => void;
}

const PreferencesContext = createContext<PreferencesValue | null>(null);

function systemDark() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
}

export function applyPreferences(p: Preferences) {
  const root = document.documentElement;
  const dark = p.theme === "dark" || (p.theme === "system" && systemDark());
  root.dataset.theme = dark ? "dark" : "light";
  const toggle = (key: string, on: boolean, value: string) => {
    if (on) root.dataset[key] = value;
    else delete root.dataset[key];
  };
  toggle("contrast", p.highContrast, "high");
  // "full" when the student turned Reduce motion off in Boost, so Boost's choice wins over the computer's.
  root.dataset.motion = p.reduceMotion ? "reduce" : "full";
  toggle("spacing", p.relaxedSpacing, "relaxed");
  toggle("font", p.font !== "atkinson", p.font);
  toggle("accent", p.accent !== "teal", p.accent);
  toggle("fewer", p.fewerThings, "on");
  root.dataset.icon = p.appIcon;
  root.lang = p.language === "fr" ? "fr-CA" : "en-CA";
  setFormatLanguage(p.language);
  root.style.setProperty("--text-scale", String(p.textSize / 100));
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) icon.href = `data:image/svg+xml,${encodeURIComponent(appIconSvg(p.appIcon))}`;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim());
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<Preferences>(() => ({
    ...DEFAULT_PREFERENCES,
    ...(localStore.get<Partial<Preferences>>(STORAGE_KEY) ?? {}),
  }));
  const syncEnabled = useRef(false);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(preferences);

  useEffect(() => {
    applyPreferences(preferences);
    localStore.set(STORAGE_KEY, preferences);
  }, [preferences]);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const follow = () => setPreferences((p) => ({ ...p }));
    mq.addEventListener("change", follow);
    return () => mq.removeEventListener("change", follow);
  }, []);

  const update = useCallback((changes: Partial<Preferences>) => {
    const next = { ...latest.current, ...changes };
    latest.current = next;
    setPreferences(next);
    if (!syncEnabled.current) return;
    // One save after another, so the last choice always wins.
    saving.current = saving.current.then(() => api("/me/preferences", { method: "PUT", body: { ...next } })).catch(() => undefined);
  }, []);

  const adopt = useCallback((prefs: Preferences) => {
    const next = { ...DEFAULT_PREFERENCES, ...prefs };
    latest.current = next;
    setPreferences(next);
  }, []);

  const setSyncEnabled = useCallback((enabled: boolean) => {
    syncEnabled.current = enabled;
  }, []);

  const value = useMemo(() => ({ preferences, update, adopt, setSyncEnabled }), [preferences, update, adopt, setSyncEnabled]);
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences() {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error("usePreferences must be used inside PreferencesProvider");
  return ctx;
}
