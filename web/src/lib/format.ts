/** Times are minutes since midnight; days are "YYYY-MM-DD" strings in the student's time zone. */
import { translate, type Vars } from "./i18n-core";
import type { Language } from "./types";

let language: Language = "en";
let locale = "en-CA";

/** Called when the language setting changes, so dates and short labels follow it everywhere. */
export function setFormatLanguage(next: Language) {
  language = next;
  locale = next === "fr" ? "fr-CA" : "en-CA";
}

export function currentLocale(): string {
  return locale;
}

/** Translates outside React components, in the language picked in Settings. */
export const tr = (text: string, vars?: Vars) => translate(language, text, vars);

export function duration(minutes: number | null | undefined): string {
  if (!minutes) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h && m) return `${h} h ${m} min`;
  return h ? `${h} h` : `${m} min`;
}

/** "10:00 AM", "1:20 PM". French uses the 24-hour clock: "13 h 20". */
export function clock(minute: number): string {
  const h = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  if (language === "fr") return `${h} h ${String(m).padStart(2, "0")}`;
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** The same as clock(); kept for the places that ask for the time with AM or PM on its own. */
export const clockLong = clock;

/** "9 AM", "12 PM", "1 PM" for the hours down the side of the calendar. French: "13 h". */
export function hourLabel(hour: number): string {
  const h = hour % 24;
  if (language === "fr") return `${h} h`;
  return `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
}

/** "3:00 – 3:30 PM", "11:30 AM – 12:15 PM": AM or PM is said once when both are in the same half of the day. */
export function range(start: number, end: number): string {
  if (language === "fr") return `${clock(start)} – ${clock(end)}`;
  const sameHalf = Math.floor(start / 720) === Math.floor(end / 720);
  const short = (minute: number) => `${Math.floor(minute / 60) % 12 || 12}:${String(minute % 60).padStart(2, "0")}`;
  return `${sameHalf ? short(start) : clock(start)} – ${clock(end)}`;
}

export const rangeLong = range;

/** "HH:MM" for <input type="time"> */
export function toTimeInput(minute: number | null | undefined): string {
  if (minute == null) return "";
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

export function fromTimeInput(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** "18:00" → "6:00 pm" */
export function clockFromHHMM(value: string): string {
  const minute = fromTimeInput(value);
  return minute == null ? value : clockLong(minute);
}

export function asDate(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** The time zone chosen in Settings. Until the profile has loaded, this device's own zone is used. */
let zone: string | undefined;
let zoneFormat: Intl.DateTimeFormat | null = null;

export function setFormatZone(next: string | null | undefined) {
  const clean = next || undefined;
  if (clean === zone) return;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: clean });
    zone = clean;
  } catch {
    zone = undefined;
  }
  zoneFormat = null;
}

export function currentZone(): string {
  return zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** The calendar day and the minute of that day for a moment, in the chosen time zone. */
function zoneParts(at: Date | string | number): { day: string; minute: number } {
  zoneFormat ??= new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const p = Object.fromEntries(zoneFormat.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

/** "2026-11-03" for a moment (an ISO time or a Date), in the chosen time zone. */
export function zoneDay(at: Date | string | number): string {
  return zoneParts(at).day;
}

/** Minutes since midnight for a moment, in the chosen time zone. */
export function zoneMinute(at: Date | string | number): number {
  return zoneParts(at).minute;
}

/** The moment a day and time on the clock happen in the chosen time zone. */
export function zoneMoment(day: string, minute: number): Date {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d, Math.floor(minute / 60), minute % 60);
  const offset = (t: number) => {
    const p = zoneParts(t);
    const [py, pm, pd] = p.day.split("-").map(Number);
    return Date.UTC(py, pm - 1, pd, Math.floor(p.minute / 60), p.minute % 60) - Math.floor(t / 60_000) * 60_000;
  };
  let at = wall - offset(wall);
  at = wall - offset(at); // twice, for the days the clocks change
  return new Date(at);
}

/** A calendar day as a plain date (for day arithmetic), not a moment in time. */
export function dayString(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function todayString(): string {
  return zoneDay(new Date());
}

export function addDays(day: string, n: number): string {
  const d = asDate(day);
  d.setDate(d.getDate() + n);
  return dayString(d);
}

/** "Thu, Oct 22" */
export function dayShort(day: string): string {
  return asDate(day).toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });
}

/** "Thursday, October 22" */
export function dayLong(day: string): string {
  return asDate(day).toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" });
}

/** "October 22" */
export function dayMonth(day: string): string {
  return asDate(day).toLocaleDateString(locale, { month: "long", day: "numeric" });
}

/** "Thursday" */
export function weekdayName(day: string): string {
  return asDate(day).toLocaleDateString(locale, { weekday: "long" });
}

/** "Mon 19" */
export function dayColumn(day: string): string {
  const d = asDate(day);
  return `${d.toLocaleDateString(locale, { weekday: "short" })} ${d.getDate()}`;
}

export function weekdayIndex(day: string): number {
  return (asDate(day).getDay() + 6) % 7; // Monday = 0
}

export function startOfWeek(day: string): string {
  return addDays(day, -weekdayIndex(day));
}

export function monthName(day: string): string {
  return asDate(day).toLocaleDateString(locale, { month: "long", year: "numeric" });
}

/** "Due Fri" / "Due tomorrow" / "Due Oct 30" */
export function dueLabel(deadlineIso: string, today: string): string {
  const dueDay = zoneDay(deadlineIso);
  if (dueDay === today) return tr("Due today {time}", { time: clock(zoneMinute(deadlineIso)) });
  if (dueDay === addDays(today, 1)) return tr("Due tomorrow");
  const diff = (asDate(dueDay).getTime() - asDate(today).getTime()) / 86_400_000;
  if (diff > 0 && diff < 7) return tr("Due {day}", { day: asDate(dueDay).toLocaleDateString(locale, { weekday: "short" }) });
  return tr("Due {day}", { day: asDate(dueDay).toLocaleDateString(locale, { month: "short", day: "numeric" }) });
}

export function timeOfDay(isoString: string): string {
  return clock(zoneMinute(isoString));
}

/** "9:32 AM" for today, "Yesterday", or "Oct 20" — for lists of things that happened. */
export function whenItHappened(isoString: string, today: string): string {
  const day = zoneDay(isoString);
  if (day === today) return clock(zoneMinute(isoString));
  if (day === addDays(today, -1)) return tr("Yesterday");
  return asDate(day).toLocaleDateString(locale, { month: "short", day: "numeric" });
}

/** "3 weeks ago" */
export function ago(isoString: string, now = new Date()): string {
  const days = Math.floor((now.getTime() - new Date(isoString).getTime()) / 86_400_000);
  if (days < 1) return tr("today");
  if (days === 1) return tr("yesterday");
  if (days < 14) return tr("{n} days ago", { n: days });
  if (days < 60) return tr("{n} weeks ago", { n: Math.floor(days / 7) });
  return tr("{n} months ago", { n: Math.floor(days / 30) });
}

/** <input type="datetime-local"> value from an ISO string, in local time. */
export function toLocalInput(isoString: string | null | undefined): string {
  if (!isoString) return "";
  return `${zoneDay(isoString)}T${toTimeInput(zoneMinute(isoString))}`;
}

/** "2026-11-03T17:00" typed in the chosen time zone, as an ISO time. */
export function fromLocalInput(value: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return value ? new Date(value).toISOString() : null;
  return zoneMoment(match[1], Number(match[2]) * 60 + Number(match[3])).toISOString();
}

export function greeting(now = new Date()): string {
  const h = Math.floor(zoneMinute(now) / 60);
  return tr(h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening");
}

export function minutesNow(now = new Date()): number {
  return zoneMinute(now);
}

/** Whether a day and time on the clock has already gone by, in the chosen time zone. */
export function isPast(day: string, minute: number, now = new Date()): boolean {
  const today = zoneDay(now);
  return day < today || (day === today && minute < zoneMinute(now));
}
