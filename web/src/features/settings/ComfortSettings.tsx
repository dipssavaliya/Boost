import { useT } from "../../lib/i18n";
import { ComfortControls } from "./ComfortControls";
import { SettingsCard } from "./SettingsLayout";

export function ComfortSettings() {
  const t = useT();
  return (
    <SettingsCard title={t("How Boost looks")} id="comfort">
      <div className="settings-narrow">
        <ComfortControls variant="settings" />
      </div>
    </SettingsCard>
  );
}
