import { ChoiceGroup } from "../../components/ui";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import type { Language } from "../../lib/types";
import { SettingsCard } from "./SettingsLayout";
import { TimeZoneField } from "./TimeZoneField";

export function LanguageSettings() {
  const t = useT();
  const { preferences, update } = usePreferences();
  return (
    <SettingsCard title={t("Language")} id="language">
      <ChoiceGroup<Language>
        legend={t("Language")}
        hideLegend
        name="language"
        value={preferences.language}
        onChange={(language) => update({ language })}
        options={[
          { value: "en", label: "English" },
          { value: "fr", label: "Français" },
        ]}
      />
      <p className="small muted">{t("Changes menus, buttons and AI suggestions. Your own notes stay as you wrote them.")}</p>
    </SettingsCard>
  );
}

export function TimeZoneSettings() {
  const t = useT();
  return (
    <SettingsCard title={t("Time zone")} id="time-zone">
      <p className="small muted">{t("Today, your plan, the calendar, reminders and meeting dates all follow this time zone. Toronto is the default.")}</p>
      <TimeZoneField />
    </SettingsCard>
  );
}
