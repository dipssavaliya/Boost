import { Button, CheckRow, Dialog, Notice } from "../../components/ui";
import { useT } from "../../lib/i18n";
import type { FocusSettings } from "../../lib/types";
import { useProfileSection } from "../settings/useProfileSection";

export function FocusSettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const { value, save, error } = useProfileSection("focus", "/me/focus");
  const focus = value as FocusSettings | undefined;
  return (
    <Dialog open={open} title={t("Focus settings")} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t("Done")}</Button>}>
      {focus && (
        <div className="stack">
          <div className="check-list">
            <CheckRow
              label={t("Start planned tasks by themselves")}
              description={t("At a task's planned time, its timer starts. You can pause it any time.")}
              checked={focus.autoStart}
              onChange={(autoStart) => save({ ...focus, autoStart })}
            />
            <CheckRow
              label={t("After a break, start the next task by itself")}
              description={t("Otherwise Boost waits for you to press Start.")}
              checked={focus.autoNext}
              onChange={(autoNext) => save({ ...focus, autoNext })}
            />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="heads-up">
              {t("Heads-up before the next task")}
            </label>
            <select id="heads-up" className="input input--select" value={focus.headsUp} onChange={(e) => save({ ...focus, headsUp: Number(e.target.value) })}>
              <option value={0}>{t("No heads-up")}</option>
              {[2, 5, 10, 15].map((m) => (
                <option key={m} value={m}>
                  {t("{n} minutes before", { n: m })}
                </option>
              ))}
            </select>
          </div>
          <p className="small muted">{t("Sounds and quiet during focus are in Settings, under Sounds and Reminders.")}</p>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      )}
    </Dialog>
  );
}
