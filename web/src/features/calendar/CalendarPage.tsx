import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ScheduleDialog } from "../../components/tasks/ScheduleDialog";
import { Button, ErrorState, Icon, IconButton, LinkButton, LoadingState, PageHeader, useToast, type IconName } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { addDays, asDate, clock, currentLocale, dayColumn, dayLong, dayShort, duration, hourLabel, isPast, minutesNow, monthName, range, startOfWeek, timeOfDay, todayString, weekdayName } from "../../lib/format";
import { useT, type Translate } from "../../lib/i18n";
import { keys, listColour, listName, taskMinutes, useLists, useSummary, useTaskMutations, type Block, type CalendarData, type CalendarEvent, type ReshuffleNote, type Task } from "../../lib/tasks";
import { connectionsKey, useConnections } from "../settings/CalendarsSettings";
import { EVENT_ICONS, EventForm, EventPreview } from "./EventDialogs";
import { QuickTaskDialog } from "./QuickTaskDialog";
import { TaskPreview, type TaskPick } from "./TaskPreview";

type Mode = "day" | "week" | "month";

const HOUR_PX = 64;

function useCalendar(start: string, days: number) {
  return useQuery({ queryKey: keys.calendar(start, days), queryFn: () => api<CalendarData>(`/calendar?start=${start}&days=${days}`) });
}

/**
 * The whole day is shown. It opens at 8 AM, or earlier when something on these days starts before that.
 * Later in the day it opens an hour before now, so this evening's tasks and meetings are in sight; on
 * another day whose first item comes after what 8 AM shows, it opens an hour before that item.
 */
function firstHourInView(days: CalendarData["days"], today: string, now: number, hoursShown: number): number {
  const starts = days.flatMap((d) => d.blocks.map((b) => Math.floor(b.start / 60)));
  const earliest = starts.length ? Math.min(...starts) : null;
  let first = earliest !== null ? Math.min(8, earliest) : 8;
  // The last hour still fully on screen when opening at `from`.
  const lastShown = (from: number) => from + Math.max(1, Math.floor(hoursShown) - 1);
  if (days.some((d) => d.day === today)) {
    const hourNow = Math.floor(now / 60);
    if (hourNow - 1 < first || hourNow >= lastShown(first)) first = hourNow - 1;
  } else if (earliest !== null && earliest >= lastShown(first)) {
    first = earliest - 1;
  }
  return Math.max(0, Math.min(first, 24 - Math.floor(hoursShown)));
}

/** "Google and Outlook: two-way · Apple Calendar: imported · synced 10:14" */
function SyncLine() {
  const t = useT();
  const qc = useQueryClient();
  const { data } = useConnections();
  const on = (data ?? []).filter((c) => c.status === "connected" && ["google", "outlook", "icloud"].includes(c.provider));
  const sync = useMutation({
    mutationFn: () => api("/connections/sync", { method: "POST" }),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: connectionsKey });
      await qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });
  const oldest = on.map((c) => c.lastSync ?? "").sort()[0];
  const stale = on.length > 0 && (!oldest || Date.now() - new Date(oldest).getTime() > 5 * 60_000);
  // Opening the calendar brings in changes made in Google, Outlook or Apple since the last update.
  const { mutate, isIdle } = sync;
  useEffect(() => {
    if (stale && isIdle) mutate();
  }, [stale, isIdle, mutate]);
  if (!data) return null;
  if (!on.length)
    return (
      <p className="small muted">
        {t("No calendars connected yet.")} <Link to="/settings/calendars">{t("Connect one")}</Link>
      </p>
    );
  const twoWay = on.filter((c) => c.mode === "two-way").map((c) => c.name.replace(" Calendar", ""));
  const imported = on.filter((c) => c.mode !== "two-way").map((c) => t(c.name));
  const last = on.map((c) => c.lastSync).filter(Boolean).sort().pop();
  const parts = [
    twoWay.length ? t("{names}: two-way", { names: twoWay.join(t(" and ")) }) : null,
    imported.length ? t("{names}: imported", { names: imported.join(t(" and ")) }) : null,
    last ? t("synced {time}", { time: timeOfDay(last) }) : null,
  ].filter(Boolean);
  return (
    <p className="small muted">
      {sync.isPending ? t("Updating your calendars…") : parts.join(" · ")}{" "}
      {!sync.isPending && (
        <button type="button" className="link-button" onClick={() => sync.mutate()}>
          {t("Update now")}
        </button>
      )}
    </p>
  );
}

function reshuffleText(t: Translate, note: ReshuffleNote): { strong: string; rest: string } {
  if (note.kind === "extend") {
    return {
      strong: t('You added {n} minutes to "{title}".', { n: note.minutes, title: note.title }),
      rest:
        note.moved > 0
          ? `${note.moved === 1 ? t("Boost moved 1 task a little later.") : t("Boost moved {n} tasks a little later.", { n: note.moved })} ${t("Your meetings did not move.")}`
          : t("Nothing else had to move."),
    };
  }
  if (note.kind === "tomorrow") return { strong: t('"{title}" moved to tomorrow.', { title: note.title }), rest: t("Your plan has been updated.") };
  return { strong: t('"{title}" moved later in your day.', { title: note.title }), rest: t("Your meetings did not move.") };
}

/** The change Boost made by itself (from the focus timer or Today), with Undo. */
function ReshuffleBanner() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const note = useQuery({ queryKey: ["reshuffle-note"], queryFn: () => api<ReshuffleNote | null>("/reshuffles/latest"), refetchInterval: 60_000 });
  const [undone, setUndone] = useState<ReshuffleNote | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["reshuffle-note"] });
    void qc.invalidateQueries({ queryKey: keys.all });
    void qc.invalidateQueries({ queryKey: ["focus"] });
  };
  const undo = useMutation({
    mutationFn: (n: ReshuffleNote) => api(`/focus/undo/${n.id}`, { method: "POST" }),
    onSuccess: (_res, n) => {
      setUndone(n);
      refresh();
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });
  const ok = useMutation({ mutationFn: (id: string) => api(`/reshuffles/${id}/dismiss`, { method: "POST" }), onSuccess: refresh });

  if (undone) {
    const back =
      undone.kind === "extend"
        ? undone.moved > 0
          ? t('"{title}" is back to {n} minutes, and the {moved} tasks moved back.', { title: undone.title, n: undone.was, moved: undone.moved })
          : t('"{title}" is back to {n} minutes.', { title: undone.title, n: undone.was })
        : t('"{title}" is back where it was.', { title: undone.title });
    return (
      <div className="cal-banner" role="status">
        <p>
          <strong>{t("Undone.")}</strong> {back}
        </p>
        <Button size="sm" onClick={() => setUndone(null)}>
          {t("OK")}
        </Button>
      </div>
    );
  }
  if (!note.data) return null;
  const text = reshuffleText(t, note.data);
  return (
    <div className="cal-banner" role="status">
      <p>
        <strong>{text.strong}</strong> {text.rest}
      </p>
      <div className="row">
        <Button size="sm" className="btn--accent-outline" busy={undo.isPending} onClick={() => undo.mutate(note.data!)}>
          {t("Undo")}
        </Button>
        <Button size="sm" onClick={() => ok.mutate(note.data!.id)}>
          {t("OK")}
        </Button>
      </div>
    </div>
  );
}

interface Placed {
  task: Task;
  before: Pick<Task, "day" | "startMinute" | "when">;
  how: "auto" | "drag";
}

/** "Update API docs is on Friday at 10:00. That was the first free hour." */
function PlacedBanner({ placed, today, onUndo, onPick, busy }: { placed: Placed; today: string; onUndo: () => void; onPick: () => void; busy: boolean }) {
  const t = useT();
  const { task } = placed;
  const when = task.day === today ? t("today") : task.day === addDays(today, 1) ? t("tomorrow") : t("on {day}", { day: weekdayName(task.day!) });
  const minutes = taskMinutes(task) ?? 30;
  const strong = t("{title} is {when} at {time}.", { title: task.title, when, time: clock(task.startMinute ?? 0) });
  const rest = placed.how === "drag" ? "" : minutes >= 60 ? t("That was the first free hour.") : t("It takes about {time}.", { time: duration(minutes) });
  return (
    <div className="cal-banner" role="status">
      <p>
        <strong>{strong}</strong> {rest}
      </p>
      <div className="row">
        <Button size="sm" className="btn--accent-outline" busy={busy} onClick={onUndo}>
          {t("Undo")}
        </Button>
        <Button size="sm" onClick={onPick}>
          {t("Pick another time")}
        </Button>
      </div>
    </div>
  );
}

/**
 * A time picked on the calendar, if it can still be used. Later today or another day stays as it is.
 * Inside the slot that is going on now, it moves to the next five minutes. Earlier than that has passed.
 */
function usableTime(day: string, minute: number, slot: number): number | null {
  if (!isPast(day, minute)) return minute;
  const now = minutesNow();
  if (day === todayString() && minute + slot > now) return Math.min(24 * 60 - 5, Math.ceil((now + 1) / 5) * 5);
  return null;
}

const PAST_TIME = "That time has already passed. Pick a later time.";

/** Where a block sits across its day column, in percent, and what is drawn on top. */
interface Spot {
  left: number;
  width: number;
  z: number;
}

/**
 * Things at the same time never hide each other's names. Things that start together sit side by
 * side. Something that starts later, while another is still going, is drawn slightly to the right on
 * top of it, so the name of the earlier one stays readable at its top.
 */
function arrange(blocks: Block[]): Map<string, Spot> {
  const TOGETHER = 25; // minutes apart that still count as starting together
  // Later things come later in the page, so with the same z they are drawn on top. Kept low so the
  // day names and hours (which stay in view while scrolling) are always above.
  const out = new Map<string, Spot>();
  const sorted = [...blocks].sort((a, b) => a.start - b.start || b.end - a.end);
  const groups: Block[][] = [];
  for (const b of sorted) {
    const group = groups.find((g) => b.start - g[0].start < TOGETHER && g.some((x) => x.end > b.start));
    if (group) group.push(b);
    else groups.push([b]);
  }
  const placed: { block: Block; spot: Spot }[] = [];
  for (const group of groups) {
    const running = placed.filter((p) => p.block.end > group[0].start);
    const left = running.length ? Math.min(60, Math.max(...running.map((p) => p.spot.left)) + 45) : 0;
    const z = running.length ? Math.max(...running.map((p) => p.spot.z)) + 1 : 1;
    const each = (100 - left) / group.length;
    group.forEach((block, i) => {
      const spot = { left: left + i * each, width: each, z };
      out.set(block.key, spot);
      placed.push({ block, spot });
    });
  }
  return out;
}

function BlockCard({
  block,
  day,
  first,
  selected,
  onSelect,
  onPickTask,
  onDragStart,
  spot = { left: 0, width: 100, z: 1 },
}: {
  block: Block;
  day: string;
  first: number;
  selected: boolean;
  onSelect: (e: CalendarEvent) => void;
  onPickTask: (pick: TaskPick) => void;
  onDragStart: (task: Task) => void;
  spot?: Spot;
}) {
  const t = useT();
  const { data: lists } = useLists();
  const task = block.task;
  const event = block.event;
  const top = ((block.start - first * 60) / 60) * HOUR_PX;
  // Something that goes on past midnight is drawn to the end of the day, and says when it ends.
  const cut = block.end > 24 * 60;
  const height = Math.max(((Math.min(block.end, 24 * 60) - block.start) / 60) * HOUR_PX - 2, 20);
  const short = height < 34;
  // As many lines of the name as fit; the list or source goes under it only when there is room for it.
  const LINE = 15.6;
  const withMeta = height >= 60;
  const lines = Math.max(1, Math.floor((height - 4) / LINE) - (withMeta ? 1 : 0));
  const titleStyle = short ? undefined : { WebkitLineClamp: lines };
  const style = { top, height, left: `calc(${spot.left}% + 2px)`, width: `calc(${spot.width}% - 4px)`, right: "auto", zIndex: selected ? 3 : Math.min(spot.z, 2) };
  const narrow = (spot.width < 60 ? " is-narrow" : "") + (spot.left > 0 ? " is-over" : "");

  if (event) {
    const colour = event.colour ?? "grey";
    return (
      <button
        type="button"
        className={`cal-block cal-block--event cat-bg--${colour}${selected ? " is-selected" : ""}${short ? " is-short" : ""}${cut ? " is-cut" : ""}${narrow}`}
        style={style}
        title={`${event.title} · ${range(block.start, block.end)} · ${event.source}`}
        aria-pressed={selected}
        aria-label={t("{title}, {time}, from {source}. Open the details.", { title: event.title, time: range(block.start, block.end), source: event.source })}
        onClick={() => onSelect({ ...event, day })}
      >
        <span className="cal-block__title" style={titleStyle}>
          {event.icon && <Icon name={(EVENT_ICONS.find((i) => i.value === event.icon)?.icon ?? "calendar") as IconName} size={13} />} {event.title}
        </span>
        {withMeta && <span className="cal-block__meta">{event.source.replace(" Calendar", "")}</span>}
      </button>
    );
  }

  if (!task) {
    const label = block.label ?? t("Break");
    return (
      <div className={`cal-block cal-block--${block.kind} cat-bg--${block.kind === "rest" ? "health" : "grey"}`} style={style} aria-label={`${t(label)}, ${clock(block.start)}`}>
        <span className="cal-block__title">{t(label)}</span>
      </div>
    );
  }

  const colour = listColour(lists, task);
  const done = task.status === "done";
  const list = listName(lists, task.listId);
  const extra = block.minutes - (taskMinutes(task) ?? block.minutes);
  const meta = [
    done ? t("Done") : null,
    !done && list ? t(list) : null,
    !done && extra > 0 ? `+${duration(extra)}` : null,
    !done && task.movedFrom ? t("moved") : null,
    !done && task.steps.length ? t("{n} steps", { n: task.steps.length }) : null,
    cut ? t("until {time}", { time: clock(block.end) }) : null,
  ].filter(Boolean);
  return (
    <Link
      to={`/tasks/${task.id}`}
      className={`cal-block cat-bg--${colour}${done ? " is-done" : ""}${short ? " is-short" : ""}${cut ? " is-cut" : ""}${narrow}`}
      style={style}
      title={[task.title, range(block.start, block.end), ...meta].join(" · ")}
      aria-label={t("{title}, {time}", { title: task.title, time: range(block.start, block.end) }) + (done ? `, ${t("done")}` : "")}
      aria-haspopup="dialog"
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; // opening it in a new tab still works
        e.preventDefault();
        onPickTask({ task, when: `${dayLong(day)} · ${range(block.start, block.end)}` });
      }}
      draggable={!done}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", task.id);
        onDragStart(task);
      }}
    >
      <span className="cal-block__title" style={titleStyle}>
        {task.title}
      </span>
      {withMeta && meta.length > 0 && <span className="cal-block__meta">{meta.join(" · ")}</span>}
    </Link>
  );
}

function DayColumns({
  data,
  today,
  wide,
  selected,
  onSelect,
  onPickTask,
  onDrop,
  onDragStart,
  onPickSlot,
}: {
  data: CalendarData;
  today: string;
  wide: boolean;
  selected: string | null;
  onSelect: (e: CalendarEvent) => void;
  onPickTask: (pick: TaskPick) => void;
  onDrop: (day: string, minute: number) => void;
  onDragStart: (t: Task) => void;
  onPickSlot: (day: string, minute: number) => void;
}) {
  const t = useT();
  const toast = useToast();
  const { data: lists } = useLists();
  const first = 0;
  const last = 24;
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const [over, setOver] = useState<string | null>(null);
  const [hover, setHover] = useState<{ day: string; minute: number } | null>(null);
  const [now, setNow] = useState(minutesNow());
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = window.setInterval(() => setNow(minutesNow()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Fit the card into the room left in the window, so every hour it opens on is in sight.
  useLayoutEffect(() => {
    const box = grid.current?.closest<HTMLElement>(".cal-card");
    if (!box) return;
    const fit = () => box.style.setProperty("--cal-room", `${Math.floor(window.innerHeight - box.getBoundingClientRect().top - window.scrollY - 16)}px`);
    fit();
    window.addEventListener("resize", fit);
    // The tray and messages above the card can grow or shrink.
    const page = box.parentElement;
    const watch = page && typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    if (page) watch?.observe(page);
    return () => {
      window.removeEventListener("resize", fit);
      watch?.disconnect();
    };
  }, []);

  // Open at the start of the working day (or earlier, if something starts sooner), or near now later in
  // the day, once per week or day shown.
  const shownFrom = data.days[0]?.day;
  useLayoutEffect(() => {
    const box = grid.current?.closest<HTMLElement>(".cal-card");
    if (box) box.scrollTop = firstHourInView(data.days, today, minutesNow(), box.clientHeight / HOUR_PX) * HOUR_PX;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownFrom, wide]);

  function minuteAt(e: { currentTarget: HTMLElement; clientY: number }, step = 15) {
    const rect = e.currentTarget.getBoundingClientRect();
    const raw = first * 60 + ((e.clientY - rect.top) / HOUR_PX) * 60;
    return Math.max(0, Math.min(24 * 60 - step, Math.floor(raw / step) * step));
  }

  /** Empty space in a day, not a task or an event on it. */
  const isEmptySpace = (target: EventTarget) => target instanceof HTMLElement && (target.classList.contains("cal-day") || target.classList.contains("cal-day__line") || target.classList.contains("cal-slot-hint"));

  return (
    <div ref={grid} className={`cal-grid${wide ? " cal-grid--day" : ""}`} style={{ ["--cols" as string]: data.days.length }}>
      <div className="cal-grid__head cal-grid__corner" aria-hidden="true" />
      {data.days.map((d) => (
        <div key={d.day} className={`cal-grid__head${d.day === today ? " is-today" : ""}`}>
          <span>{wide ? asDate(d.day).toLocaleDateString(currentLocale(), { weekday: "long", day: "numeric" }) : dayColumn(d.day)}</span>
          {d.day === today && <span> · {t("Today")}</span>}
          {(d.allDay.length > 0 || d.allDayEvents.length > 0) && (
            <ul className="cal-allday">
              {d.allDayEvents.map((e) => (
                <li key={e.id}>
                  <button type="button" className={`cal-chip cat-bg--${e.colour ?? "grey"}`} onClick={() => onSelect({ ...e, day: d.day })}>
                    {e.title}
                  </button>
                </li>
              ))}
              {d.allDay.map((task) => {
                const length = taskMinutes(task);
                const note = task.when === "anytime" ? t("Anytime") : t("No time yet");
                const meta = [length ? duration(length) : null, note].filter(Boolean).join(" · ");
                return (
                  <li key={task.id}>
                    <Link
                      to={`/tasks/${task.id}`}
                      className={`cal-chip cal-chip--task cat-bg--${listColour(lists, task)}`}
                      title={t("{title}, {details}. Drag it onto a time, or open it to pick one.", { title: task.title, details: meta })}
                      aria-label={t("{title}, {details}", { title: task.title, details: meta })}
                      aria-haspopup="dialog"
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                        e.preventDefault();
                        onPickTask({ task, when: `${dayLong(d.day)} · ${meta}` });
                      }}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", task.id);
                        onDragStart(task);
                      }}
                    >
                      <span className="cal-chip__title">{task.title}</span>
                      <span className="cal-chip__meta">{meta}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ))}
      <div className="cal-hours" aria-hidden="true">
        {hours.map((h) => (
          <span key={h} style={{ height: HOUR_PX }}>
            {hourLabel(h)}
          </span>
        ))}
      </div>
      {data.days.map((d) => (
        <div
          key={d.day}
          className={`cal-day${d.day === today ? " is-today" : ""}`}
          style={{ height: hours.length * HOUR_PX }}
          data-drop-target={over === d.day ? "true" : undefined}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(d.day);
          }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(null);
            onDrop(d.day, minuteAt(e));
          }}
          onClick={(e) => {
            if (!isEmptySpace(e.target)) return;
            const minute = usableTime(d.day, minuteAt(e, 30), 30);
            if (minute === null) toast(t(PAST_TIME), "error");
            else onPickSlot(d.day, minute);
          }}
          onMouseMove={(e) => {
            const slot = isEmptySpace(e.target) ? minuteAt(e, 30) : null;
            const minute = slot === null ? null : usableTime(d.day, slot, 30);
            if (slot === null || minute === null) {
              if (hover) setHover(null);
            } else if (!hover || hover.day !== d.day || hover.minute !== slot) setHover({ day: d.day, minute: slot });
          }}
          onMouseLeave={() => setHover(null)}
          aria-label={t("{day}: {n} planned", { day: dayShort(d.day), n: d.blocks.filter((b) => b.task || b.event).length })}
        >
          {hours.map((h) => (
            <span key={h} className="cal-day__line" style={{ top: (h - first) * HOUR_PX }} />
          ))}
          {hover?.day === d.day && !over && (
            <span className="cal-slot-hint" style={{ top: ((hover.minute - first * 60) / 60) * HOUR_PX, height: HOUR_PX / 2 }} aria-hidden="true">
              + {clock(usableTime(hover.day, hover.minute, 30) ?? hover.minute)}
            </span>
          )}
          {(() => {
            const shown = d.blocks.filter((b) => b.end > first * 60 && b.start < last * 60);
            const spots = arrange(shown);
            return shown.map((b) => (
              <BlockCard
                key={b.key}
                block={b}
                day={d.day}
                first={first}
                selected={Boolean(b.event && b.event.id === selected)}
                onSelect={onSelect}
                onPickTask={onPickTask}
                onDragStart={onDragStart}
                spot={spots.get(b.key)}
              />
            ));
          })()}
          {d.day === today && now >= first * 60 && now <= last * 60 && (
            <span className="cal-now" style={{ top: ((now - first * 60) / 60) * HOUR_PX }} aria-hidden="true" />
          )}
        </div>
      ))}
    </div>
  );
}

function MonthGrid({ month, today, onPick }: { month: string; today: string; onPick: (day: string) => void }) {
  const t = useT();
  const first = startOfWeek(`${month}-01`);
  const cal = useCalendar(first, 42);
  const { data: lists } = useLists();
  if (cal.isLoading) return <LoadingState label={t("Loading the month")} />;
  if (cal.isError) return <ErrorState error={cal.error} onRetry={() => cal.refetch()} />;
  const days = cal.data!.days;
  // Weeks that don't touch this month are left out.
  const weeks: (typeof days)[] = [];
  for (let i = 0; i < days.length; i += 7) {
    const week = days.slice(i, i + 7);
    if (week.some((d) => d.day.slice(0, 7) === month)) weeks.push(week);
  }
  // Every day of the week is shown, weekends too, with everything on it.
  const shownDays = 7;
  const headNames = Array.from({ length: shownDays }, (_, i) => asDate(addDays(first, i)).toLocaleDateString(currentLocale(), { weekday: "short" }));
  return (
    <div className="month" style={{ ["--cols" as string]: shownDays }}>
      {headNames.map((d) => (
        <div key={d} className="month__head" aria-hidden="true">
          {d}
        </div>
      ))}
      {weeks.flatMap((week) =>
        week.slice(0, shownDays).map((d) => {
          const items = [
            ...d.allDayEvents.map((e) => ({ key: `e-${e.id}`, title: e.title, colour: e.colour ?? "grey" })),
            ...d.blocks.filter((b) => b.task || b.event).map((b) => ({ key: b.key, title: b.task?.title ?? b.event!.title, colour: b.task ? listColour(lists, b.task) : (b.event!.colour ?? "grey") })),
            ...d.allDay.map((task) => ({ key: task.id, title: task.title, colour: listColour(lists, task) })),
          ];
          return (
            <button
              key={d.day}
              type="button"
              className={`month__day${d.day.slice(0, 7) !== month ? " is-other" : ""}${d.day === today ? " is-today" : ""}`}
              onClick={() => onPick(d.day)}
              aria-label={t("{day}: {n} planned. Open this day.", { day: dayLong(d.day), n: items.length })}
            >
              <span className="month__num">
                {Number(d.day.slice(8))}
                {d.day === today ? ` · ${t("Today")}` : ""}
              </span>
              {items.map((it) => (
                <span key={it.key} className={`month__task cat-bg--${it.colour}`}>
                  {it.title}
                </span>
              ))}
            </button>
          );
        }),
      )}
    </div>
  );
}

export function CalendarPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const { data: summary } = useSummary();
  const today = summary?.today ?? "";
  // Phones open on one day; seven narrow columns are hard to read on a small screen.
  const phone = typeof window !== "undefined" && window.matchMedia?.("(max-width: 40rem)").matches;
  const mode = (params.get("mode") as Mode) || (phone ? "day" : "week");
  const anchor = params.get("day") || today;
  const toast = useToast();
  const qc = useQueryClient();
  const { change } = useTaskMutations();
  const [dragging, setDragging] = useState<Task | null>(null);
  const [scheduling, setScheduling] = useState<Task | null>(null);
  const [placed, setPlaced] = useState<Placed | null>(null);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const [picked, setPicked] = useState<TaskPick | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  // A time picked by clicking empty space on the calendar: a quick task form, or an event form instead.
  const [slot, setSlot] = useState<{ day: string; minute: number } | null>(null);
  const [eventAt, setEventAt] = useState<{ day: string; minute: number; title: string } | null>(null);

  const weekStart = startOfWeek(anchor || today || "2026-01-05");
  const start = mode === "day" ? anchor : weekStart;
  const cal = useCalendar(start, mode === "day" ? 1 : 7);

  function set(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  }

  function step(n: number) {
    if (mode === "month") {
      const [y, m] = anchor.split("-").map(Number);
      const d = new Date(y, m - 1 + n, 1);
      set({ day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01` });
    } else set({ day: addDays(anchor, n * (mode === "day" ? 1 : 7)) });
  }

  const place = useMutation({
    mutationFn: (task: Task) => api<Task>(`/calendar/place/${task.id}`, { method: "POST" }),
    onSuccess: (task, before) => {
      setPlaced({ task, before: { day: before.day, startMinute: before.startMinute, when: before.when }, how: "auto" });
      void qc.invalidateQueries({ queryKey: keys.all });
      // Show the week it landed in.
      if (task.day && mode !== "month" && (task.day < start || task.day >= addDays(start, mode === "day" ? 1 : 7))) set({ day: task.day });
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });

  async function drop(day: string, minute: number) {
    const task = dragging;
    setDragging(null);
    if (!task) return;
    const start = usableTime(day, minute, 15);
    if (start === null) {
      toast(t(PAST_TIME), "error");
      return;
    }
    try {
      const res = await change.mutateAsync({ id: task.id, day, startMinute: start, when: "timed" });
      setPlaced({ task: res.task, before: { day: task.day, startMinute: task.startMinute, when: task.when }, how: "drag" });
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function undoPlace() {
    if (!placed) return;
    try {
      await change.mutateAsync({ id: placed.task.id, ...placed.before });
      setPlaced(null);
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  const data = cal.data;
  // The whole week is shown, Saturday and Sunday included.
  const visible = data;
  const description =
    mode === "month"
      ? `${monthName(anchor)}. ${t("Pick a day to see it hour by hour.")}`
      : mode === "day"
        ? `${dayLong(anchor)}. ${t("Drag a task to give it a time, or click an empty time to add one.")}`
        : `${t("Week of {day}", { day: asDate(weekStart).toLocaleDateString(currentLocale(), { month: "long", day: "numeric" }) })}. ${t("Drag a task to give it a time, or click an empty time to add one.")}`;

  return (
    <div className="stack">
      <PageHeader
        title={t("Calendar")}
        description={description}
        actions={
          <>
            <LinkButton to="/tasks/new" icon="tasks">
              {t("Add a task")}
            </LinkButton>
            <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
              {t("Add event")}
            </Button>
          </>
        }
      />
      {placed ? (
        <PlacedBanner placed={placed} today={today} busy={change.isPending} onUndo={undoPlace} onPick={() => setScheduling(placed.task)} />
      ) : (
        <ReshuffleBanner />
      )}
      <div className="cal-toolbar">
        {mode === "week" ? (
          <div className="row">
            <IconButton icon="back" className="icon-btn--boxed" label={t("Previous week")} onClick={() => step(-1)} />
            <Button size="sm" onClick={() => set({ day: null })}>
              {t("This week")}
            </Button>
            <IconButton icon="forward" className="icon-btn--boxed" label={t("Next week")} onClick={() => step(1)} />
          </div>
        ) : (
          <div className="row">
            <Button size="sm" onClick={() => set({ mode: null, day: mode === "day" ? anchor : null })}>
              {t("Back to week")}
            </Button>
            <IconButton icon="back" className="icon-btn--boxed" label={mode === "day" ? t("Previous day") : t("Previous month")} onClick={() => step(-1)} />
            <IconButton icon="forward" className="icon-btn--boxed" label={mode === "day" ? t("Next day") : t("Next month")} onClick={() => step(1)} />
          </div>
        )}
        <div className="seg" role="group" aria-label={t("Calendar view")}>
          {(["day", "week", "month"] as Mode[]).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => set({ mode: m === "week" ? null : m })}>
              {t(m === "day" ? "Day" : m === "week" ? "Week" : "Month")}
            </button>
          ))}
        </div>
        <SyncLine />
      </div>
      <aside className="card cal-tray" aria-labelledby="tray-title">
        <div className="cal-tray__head">
          <h2 id="tray-title" className="card__title">
            {t("Not scheduled yet")}
          </h2>
          <p className="small muted">{t("Drag onto a day, or press Enter on one to pick a time.")}</p>
        </div>
        {data?.unscheduled.length ? (
          <ul className="cal-tray__list">
            {data.unscheduled.map((task) => (
              <li key={task.id}>
                <TrayItem task={task} busy={place.isPending} onPlace={() => place.mutate(task)} onDrag={() => setDragging(task)} onDragEnd={() => setTimeout(() => setDragging(null), 0)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="small">{t("Everything has a day. Nice.")}</p>
        )}
        <Link to="/tasks?view=inbox" className="small cal-tray__link">
          {t("Open the Inbox")}
        </Link>
      </aside>
      <div className={`card cal-card${mode === "month" ? "" : " cal-card--scroll"}`}>
        {mode === "month" ? (
          <MonthGrid month={anchor.slice(0, 7)} today={today} onPick={(day) => set({ mode: "day", day })} />
        ) : cal.isLoading ? (
          <LoadingState label={t("Loading your calendar")} />
        ) : cal.isError ? (
          <ErrorState error={cal.error} onRetry={() => cal.refetch()} />
        ) : (
          <DayColumns
            data={visible!}
            today={today}
            wide={mode === "day"}
            selected={selected?.id ?? null}
            onSelect={setSelected}
            onPickTask={setPicked}
            onDrop={drop}
            onDragStart={setDragging}
            onPickSlot={(day, minute) => setSlot({ day, minute })}
          />
        )}
      </div>
      <EventPreview event={selected} onClose={() => setSelected(null)} onEdit={(e) => (setSelected(null), setEditing(e))} />
      <TaskPreview pick={picked} onClose={() => setPicked(null)} />
      <QuickTaskDialog
        slot={slot}
        onClose={() => setSlot(null)}
        onEventInstead={(title) => {
          if (slot) setEventAt({ ...slot, title });
          setSlot(null);
        }}
      />
      <EventForm
        open={adding || Boolean(editing) || Boolean(eventAt)}
        event={editing}
        defaultDay={eventAt?.day ?? (mode === "day" ? anchor : today >= weekStart && today < addDays(weekStart, 7) ? today : weekStart)}
        defaultStart={eventAt?.minute ?? null}
        defaultTitle={eventAt?.title}
        onClose={() => (setAdding(false), setEditing(null), setEventAt(null))}
        onSaved={(e) => {
          // Show the week the event is on.
          if (e.day && mode !== "month" && (e.day < start || e.day >= addDays(start, mode === "day" ? 1 : 7))) set({ day: e.day });
        }}
      />
      <ScheduleDialog
        key={scheduling?.id ?? "none"}
        task={scheduling}
        today={today}
        initialDay={scheduling?.day ?? (mode === "day" ? anchor : undefined)}
        onClose={() => {
          setScheduling(null);
          setPlaced(null);
        }}
        showCalendarLink={false}
      />
    </div>
  );
}

function TrayItem({ task, busy, onPlace, onDrag, onDragEnd }: { task: Task; busy: boolean; onPlace: () => void; onDrag: () => void; onDragEnd: () => void }) {
  const t = useT();
  const { data: lists } = useLists();
  return (
    <button
      type="button"
      className={`tray-item cat-bg--${listColour(lists, task)}`}
      draggable
      disabled={busy}
      aria-label={t("{title}, {time}. Press Enter to give it the first free time.", { title: task.title, time: duration(taskMinutes(task) ?? 30) })}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", task.id);
        onDrag();
      }}
      onDragEnd={onDragEnd}
      onClick={onPlace}
    >
      <Icon name="drag" size={16} />
      <span>{task.title}</span>
      <span className="small">{duration(taskMinutes(task) ?? 30)}</span>
    </button>
  );
}
