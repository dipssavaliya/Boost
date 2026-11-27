import { useId, useState } from "react";
import { Button, CheckRow, Notice, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { useSession } from "../../lib/session";
import { useTodayCards } from "../../lib/today";
import type { TodayCards } from "../../lib/types";
import { clockFromHHMM } from "../../lib/format";
import { useT, type Translate } from "../../lib/i18n";
import type { BodyReminders, EveryReminder, NotificationSettings } from "../../lib/types";
import { SettingsCard } from "./SettingsLayout";
import { useProfileSection } from "./useProfileSection";
import { KEY_LABEL } from "../../lib/capture";
import { usePreferences } from "../../lib/preferences";
import { openQuickAccess } from "../quick/QuickAccessPage";
import { PAUSE_KEY_LABEL } from "../quick/usePauseKey";

const EVERY = [30, 45, 60, 90, 120, 180];
const MEALS = [["12:00", "15:30"], ["12:00"], ["11:30", "15:00"], ["12:30", "16:00"], ["13:00"]];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function everyLabel(t: Translate, minutes: number): string {
  if (minutes === 60) return t("Every hour");
  if (minutes % 60 === 0) return t("Every {n} hours", { n: minutes / 60 });
  return t("Every {n} min", { n: minutes });
}

function mealLabel(t: Translate, times: string[]): string {
  return times.map((x) => clockFromHHMM(x).replace(/ (am|pm)$/, "")).join(t(" and "));
}

/** "Monday to Friday", "every day", or a list of days. */
export function daysLabel(t: Translate, days: number[]): string {
  const key = days.join(",");
  if (key === "0,1,2,3,4") return t("Monday to Friday");
  if (key === "0,1,2,3,4,5,6") return t("every day");
  if (!days.length) return t("no days");
  return days.map((d) => t(DAYS[d])).join(", ");
}

function EveryRow({ label, value, onChange }: { label: string; value: EveryReminder; onChange: (v: EveryReminder) => void }) {
  const t = useT();
  const id = useId();
  return (
    <div className="reminder-row">
      <label className="checkbox" htmlFor={`${id}-on`}>
        <input id={`${id}-on`} type="checkbox" checked={value.on} onChange={(e) => onChange({ ...value, on: e.target.checked })} />
        <span className="checkbox__label">{t(label)}</span>
      </label>
      <label htmlFor={`${id}-every`} className="visually-hidden">
        {t("How often: {what}", { what: t(label) })}
      </label>
      <select id={`${id}-every`} className="input input--select input--sm reminder-row__select" value={value.every} disabled={!value.on} onChange={(e) => onChange({ ...value, every: Number(e.target.value) })}>
        {EVERY.map((m) => (
          <option key={m} value={m}>
            {everyLabel(t, m)}
          </option>
        ))}
      </select>
    </div>
  );
}

function BodyRemindersCard() {
  const t = useT();
  const { value, save, error } = useProfileSection("bodyReminders", "/me/body-reminders");
  const [editing, setEditing] = useState(false);
  const eatId = useId();
  if (!value) return null;
  const r = value as BodyReminders;
  const mealKey = r.eat.times.join(",");
  const mealOptions = MEALS.some((m) => m.join(",") === mealKey) ? MEALS : [r.eat.times, ...MEALS];
  return (
    <SettingsCard title={t("Body reminders")} id="body">
      <p className="small muted">{t("Gentle cards you can close. Nothing happens if you ignore them.")}</p>
      <div className="reminder-list">
        <div className="reminder-row">
          <label className="checkbox" htmlFor={`${eatId}-on`}>
            <input id={`${eatId}-on`} type="checkbox" checked={r.eat.on} onChange={(e) => save({ ...r, eat: { ...r.eat, on: e.target.checked } })} />
            <span className="checkbox__label">{t("Eat something")}</span>
          </label>
          <label htmlFor={`${eatId}-times`} className="visually-hidden">
            {t("Meal times")}
          </label>
          <select
            id={`${eatId}-times`}
            className="input input--select input--sm reminder-row__select"
            value={mealKey}
            disabled={!r.eat.on}
            onChange={(e) => save({ ...r, eat: { ...r.eat, times: e.target.value.split(",") } })}
          >
            {mealOptions.map((m) => (
              <option key={m.join(",")} value={m.join(",")}>
                {mealLabel(t, m)}
              </option>
            ))}
          </select>
        </div>
        <EveryRow label="Move or stretch" value={r.move} onChange={(move) => save({ ...r, move })} />
        <EveryRow label="Bathroom break" value={r.bathroom} onChange={(bathroom) => save({ ...r, bathroom })} />
        <EveryRow label="Short rest" value={r.rest} onChange={(rest) => save({ ...r, rest })} />
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={r.quietDuringFocus} onChange={(e) => save({ ...r, quietDuringFocus: e.target.checked })} />
        <span className="checkbox__label">{t("Stay quiet during focus and meetings")}</span>
      </label>
      {editing ? (
        <fieldset className="fieldset stack-sm">
          <legend className="field__label">{t("When reminders can show")}</legend>
          <div className="row">
            <label className="row" style={{ gap: "var(--space-2)" }}>
              {t("From")}
              <input type="time" className="input input--sm" value={r.activeFrom} onChange={(e) => e.target.value && save({ ...r, activeFrom: e.target.value })} />
            </label>
            <label className="row" style={{ gap: "var(--space-2)" }}>
              {t("to")}
              <input type="time" className="input input--sm" value={r.activeTo} onChange={(e) => e.target.value && save({ ...r, activeTo: e.target.value })} />
            </label>
          </div>
          <div className="row">
            {DAYS.map((d, i) => (
              <label key={d} className="checkbox">
                <input
                  type="checkbox"
                  checked={r.days.includes(i)}
                  onChange={(e) => save({ ...r, days: e.target.checked ? [...r.days, i].sort() : r.days.filter((x) => x !== i) })}
                />
                <span className="checkbox__label">{t(d)}</span>
              </label>
            ))}
          </div>
          <div>
            <Button size="sm" onClick={() => setEditing(false)}>
              {t("Done")}
            </Button>
          </div>
        </fieldset>
      ) : (
        <p className="small">
          {t("Active from {from} to {to}, {days}.", { from: clockFromHHMM(r.activeFrom).replace(/ (am|pm)$/, ""), to: clockFromHHMM(r.activeTo).replace(/ (am|pm)$/, ""), days: daysLabel(t, r.days) })}{" "}
          <button type="button" className="link-button" onClick={() => setEditing(true)}>
            {t("Change")}
          </button>
        </p>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </SettingsCard>
  );
}

const NOTICE_ROWS: { key: keyof NotificationSettings; label: string }[] = [
  { key: "deadlines", label: "Deadline and task reminders" },
  { key: "headsUp", label: "5 minutes before the next task" },
  { key: "meetingNotes", label: "Meeting notes are ready" },
  { key: "checkin", label: "Daily check-in prompt" },
  { key: "mentor", label: "Messages from my mentor" },
  { key: "email", label: "Also send by email" },
];

function NotificationsCard() {
  const t = useT();
  const { value, save, error } = useProfileSection("notifications", "/me/notifications");
  const [editing, setEditing] = useState(false);
  if (!value) return null;
  const n = value as NotificationSettings;
  return (
    <SettingsCard title={t("Notifications")} id="notifications">
      <div className="check-list">
        {NOTICE_ROWS.map((row) => (
          <CheckRow key={row.key} label={<span style={{ fontWeight: 400 }}>{t(row.label)}</span>} checked={Boolean(n[row.key])} onChange={(on) => save({ ...n, [row.key]: on })} />
        ))}
      </div>
      {editing ? (
        <fieldset className="fieldset stack-sm">
          <legend className="field__label">{t("Quiet hours")}</legend>
          <div className="row">
            <label className="row" style={{ gap: "var(--space-2)" }}>
              {t("From")}
              <input type="time" className="input input--sm" value={n.quietFrom} onChange={(e) => e.target.value && save({ ...n, quietFrom: e.target.value })} />
            </label>
            <label className="row" style={{ gap: "var(--space-2)" }}>
              {t("to")}
              <input type="time" className="input input--sm" value={n.quietTo} onChange={(e) => e.target.value && save({ ...n, quietTo: e.target.value })} />
            </label>
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={n.quietWeekends} onChange={(e) => save({ ...n, quietWeekends: e.target.checked })} />
            <span className="checkbox__label">{t("Quiet all weekend")}</span>
          </label>
          <div>
            <Button size="sm" onClick={() => setEditing(false)}>
              {t("Done")}
            </Button>
          </div>
        </fieldset>
      ) : (
        <p className="small">
          <QuietHours settings={n} />{" "}
          <button type="button" className="link-button" onClick={() => setEditing(true)}>
            {t("Change")}
          </button>
        </p>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </SettingsCard>
  );
}

/** "Quiet hours: 6:00 pm to 8:00 am and weekends." */
export function QuietHours({ settings }: { settings: NotificationSettings }) {
  const t = useT();
  return (
    <>
      {t("Quiet hours:")} <strong>{clockFromHHMM(settings.quietFrom)}</strong> {t("to")} <strong>{clockFromHHMM(settings.quietTo)}</strong>
      {settings.quietWeekends ? ` ${t("and weekends.")}` : "."}
    </>
  );
}

/** The same three things everywhere: what's now, the timer, and capture. */
function QuickAccessCard() {
  const t = useT();
  const toast = useToast();
  const { preferences } = usePreferences();
  return (
    <SettingsCard title={t("Quick access")} id="quick">
      <p className="small">{t("A small window with what's now, your timer and Capture. Keep it beside your other apps.")}</p>
      <div>
        <Button icon="forward" onClick={() => openQuickAccess() || toast(t("Your browser blocked the window. Allow pop-ups for Boost, then try again."), "error")}>
          {t("Open the quick access window")}
        </Button>
      </div>
      <dl className="key-list small">
        <div>
          <dt>{t("Capture a thought")}</dt>
          <dd>
            <kbd>{t(KEY_LABEL[preferences.captureKey])}</kbd>
          </dd>
        </div>
        <div>
          <dt>{t("Pause or carry on the timer")}</dt>
          <dd>
            <kbd>{t(PAUSE_KEY_LABEL)}</kbd>
          </dd>
        </div>
      </dl>
      <p className="small muted">
        {t("On a phone, add Boost to your home screen from the browser's menu. Press and hold its icon for Capture, Today and Start my next task.")}
      </p>
    </SettingsCard>
  );
}

/** The cards on Today that "Stop seeing this" hides: they can always be turned back on here. */
function TodayCardsCard() {
  const t = useT();
  const { profile } = useSession();
  const cards = useTodayCards();
  // The box changes as soon as it's pressed, while the change is saved (and goes back if saving fails).
  const [pressed, setPressed] = useState<Partial<TodayCards>>({});
  if (!profile) return null;
  const on = { ...profile.todayCards, ...pressed };
  const flip = (card: keyof TodayCards, value: boolean) => {
    setPressed((p) => ({ ...p, [card]: value }));
    cards.mutate({ [card]: value }, { onSettled: () => setPressed((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== card))) });
  };
  return (
    <SettingsCard title={t("Cards on Today")} id="today-cards">
      <p className="small muted">{t("Turn a card off to stop seeing it on Today. Turn it back on any time.")}</p>
      <CheckRow label={t("Body reminders")} description={t("Eating, moving, resting and bathroom breaks, as set above.")} checked={on.water} onChange={(value) => flip("water", value)} />
      <CheckRow label={t("Energy check-in")} description={t("The daily check-in about your energy.")} checked={on.checkin} onChange={(value) => flip("checkin", value)} />
      {cards.isError && <Notice tone="error">{errorMessage(cards.error)}</Notice>}
    </SettingsCard>
  );
}

export function RemindersSettings() {
  return (
    <>
      <BodyRemindersCard />
      <TodayCardsCard />
      <NotificationsCard />
      <QuickAccessCard />
    </>
  );
}
