import { useId } from "react";
import { CardChoice, CheckRow, Icon } from "../../components/ui";
import { APP_ICONS } from "../../lib/appIcon";
import { KEY_LABEL } from "../../lib/capture";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import type { Accent, AppIcon, CaptureKey, Font, Preferences } from "../../lib/types";

export const FONTS: { value: Font; label: string }[] = [
  { value: "atkinson", label: "Atkinson Hyperlegible (default)" },
  { value: "lexend", label: "Lexend" },
  { value: "opendyslexic", label: "OpenDyslexic" },
  { value: "device", label: "Your computer's font" },
];

export const ACCENTS: { value: Accent; label: string; colour: string }[] = [
  { value: "teal", label: "Teal", colour: "#1e5a63" },
  { value: "blue", label: "Blue", colour: "#2f6690" },
  { value: "purple", label: "Purple", colour: "#6b5b95" },
  { value: "green", label: "Green", colour: "#3f6a46" },
  { value: "orange", label: "Orange", colour: "#8e4c2b" },
  { value: "slate", label: "Slate", colour: "#3f4a53" },
  { value: "navy", label: "Navy", colour: "#0e2754" },
  { value: "ocean", label: "Ocean", colour: "#3e7490" },
];

const systemAsksForLessMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

export function AppearancePicker() {
  const t = useT();
  const { preferences, update } = usePreferences();
  return (
    <CardChoice<Preferences["theme"]>
      legend={t("Appearance")}
      name="theme"
      value={preferences.theme}
      onChange={(theme) => update({ theme })}
      options={[
        { value: "light", label: t("Light"), preview: <span className="theme-swatch theme-swatch--light" aria-hidden="true"><span /></span> },
        { value: "dark", label: t("Dark"), preview: <span className="theme-swatch theme-swatch--dark" aria-hidden="true"><span /></span> },
        {
          value: "system",
          label: t("Same as computer"),
          preview: (
            <span className="theme-swatch theme-swatch--system" aria-hidden="true">
              <span />
              <span />
            </span>
          ),
        },
      ]}
    />
  );
}

export function AccentPicker() {
  const t = useT();
  const { preferences, update } = usePreferences();
  const hintId = useId();
  return (
    <fieldset className="swatch-row" aria-describedby={hintId}>
      <legend className="field__label">{t("Theme colour")}</legend>
      {ACCENTS.map((a) => (
        <label key={a.value} className="swatch-radio" title={t(a.label)}>
          <input type="radio" name="accent" value={a.value} checked={preferences.accent === a.value} onChange={() => update({ accent: a.value })} aria-label={t(a.label)} />
          <span className="swatch-radio__dot" style={{ background: a.colour }} aria-hidden="true" />
        </label>
      ))}
      <p className="small muted" id={hintId} style={{ flexBasis: "100%" }}>
        {t("Changes buttons and highlights. Every choice keeps text easy to read.")}
      </p>
    </fieldset>
  );
}

export function TextSizeSlider({ ends = "percent" }: { ends?: "percent" | "words" }) {
  const t = useT();
  const { preferences, update } = usePreferences();
  const id = useId();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {t("Text size: {n}%", { n: preferences.textSize })}
      </label>
      <input
        id={id}
        type="range"
        min={90}
        max={150}
        step={10}
        value={preferences.textSize}
        onChange={(e) => update({ textSize: Number(e.target.value) })}
        aria-valuetext={t("{n} percent", { n: preferences.textSize })}
      />
      <div className="range-ends" aria-hidden="true">
        <span>{ends === "words" ? t("Smaller") : "90%"}</span>
        <span>{ends === "words" ? t("Larger") : "150%"}</span>
      </div>
    </div>
  );
}

export function FontPicker() {
  const t = useT();
  const { preferences, update } = usePreferences();
  const id = useId();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {t("Font")}
      </label>
      <select id={id} className="input input--select" value={preferences.font} onChange={(e) => update({ font: e.target.value as Font })}>
        {FONTS.map((f) => (
          <option key={f.value} value={f.value}>
            {t(f.label)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function AppIconPicker() {
  const t = useT();
  const { preferences, update } = usePreferences();
  return (
    <fieldset className="icon-tiles">
      <legend className="field__label">{t("App icon")}</legend>
      {(Object.keys(APP_ICONS) as AppIcon[]).map((key) => {
        const icon = APP_ICONS[key];
        return (
          <label key={key} className="icon-tile">
            <span className="icon-tile__art" style={{ background: icon.tile, color: icon.mark, boxShadow: key === "paper" ? "inset 0 0 0 1px #dad5cb" : undefined }} aria-hidden="true">
              <Icon name="logo" size={30} strokeWidth={2} />
            </span>
            <span className="icon-tile__name">
              <input type="radio" name="app-icon" value={key} checked={preferences.appIcon === key} onChange={() => update({ appIcon: key })} />
              {t(icon.label)}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

export function ShortcutPicker() {
  const t = useT();
  const { preferences, update } = usePreferences();
  return (
    <div className="field" id="shortcut">
      <label className="field__label" htmlFor="capture-key">
        {t("Capture shortcut")}
      </label>
      <p className="field__hint">{t("Opens the capture box on any Boost screen.")}</p>
      <select id="capture-key" className="input input--select" value={preferences.captureKey} onChange={(e) => update({ captureKey: e.target.value as CaptureKey })}>
        {(Object.keys(KEY_LABEL) as CaptureKey[]).map((k) => (
          <option key={k} value={k}>
            {t(KEY_LABEL[k])}
          </option>
        ))}
      </select>
    </div>
  );
}

/** The comfort settings. Settings shows all of them; the welcome steps and sign-in page show fewer. */
export function ComfortControls({ variant = "settings" }: { variant?: "settings" | "welcome" | "signin" }) {
  const t = useT();
  const { preferences, update } = usePreferences();
  const settings = variant === "settings";
  return (
    <div className="stack-lg">
      <AppearancePicker />
      {settings && <AccentPicker />}
      <TextSizeSlider ends={settings ? "percent" : "words"} />
      {variant !== "signin" && <FontPicker />}
      <div className="check-list">
        <CheckRow
          label={t("High contrast")}
          description={settings ? t("Black text, stronger lines, no soft colours") : t("Stronger lines and darker text")}
          checked={preferences.highContrast}
          onChange={(highContrast) => update({ highContrast })}
        />
        {variant !== "signin" && (
          <>
            <CheckRow
              label={t("Reduce motion")}
              description={preferences.reduceMotion && systemAsksForLessMotion() ? t("On because your computer asks for it") : t("No sliding or fading")}
              checked={preferences.reduceMotion}
              onChange={(reduceMotion) => update({ reduceMotion })}
            />
            <CheckRow
              label={settings ? t("More space between lines and letters") : t("More space between lines")}
              description={settings ? undefined : t("Easier to keep your place")}
              checked={preferences.relaxedSpacing}
              onChange={(relaxedSpacing) => update({ relaxedSpacing })}
            />
          </>
        )}
        {settings && (
          <CheckRow
            label={t("Show fewer things at once")}
            description={t("Hides extra cards on Today and Wellbeing")}
            checked={preferences.fewerThings}
            onChange={(fewerThings) => update({ fewerThings })}
          />
        )}
      </div>
      {settings && <AppIconPicker />}
      {settings && <ShortcutPicker />}
    </div>
  );
}
