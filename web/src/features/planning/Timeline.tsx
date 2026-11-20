import { useState } from "react";
import { Link } from "react-router";
import { Icon } from "../../components/ui";
import { duration, range } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { listColour, listName, taskMinutes, type CalendarEvent, type Plan, type TaskList } from "../../lib/tasks";
import { EventForm, EventPreview } from "../calendar/EventDialogs";

/**
 * A day as a list of rows: time, colour + list name, title. Used by Plan My Day ("plan")
 * and Today ("today", which also marks what's happening now).
 */
export function Timeline({ plan, lists, mode, nowMinute }: { plan: Plan; lists: TaskList[] | undefined; mode: "plan" | "today"; nowMinute?: number }) {
  const t = useT();
  const [opened, setOpened] = useState<CalendarEvent | null>(null);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const blocks = plan.blocks.filter((b) => mode === "today" || b.kind !== "gap");
  if (!blocks.length && !plan.anytime.length) {
    return <p className="muted">{mode === "plan" ? t("Tick tasks on the left to see your day here.") : t("Nothing planned yet.")}</p>;
  }
  return (
    <>
      <ol className={`timeline timeline--${mode}`}>
        {blocks.map((b) => {
          const task = b.task;
          const done = task?.status === "done";
          const isNow = mode === "today" && nowMinute !== undefined && plan.isToday && b.kind === "task" && !done && b.start <= nowMinute && nowMinute < b.end;
          // Earlier today: shown quieter, never crossed out.
          const isPast = mode === "today" && plan.isToday && nowMinute !== undefined && b.end <= nowMinute && !isNow;
          const colour = task ? listColour(lists, task) : b.kind === "rest" ? "health" : "grey";
          if (b.kind === "event" && b.event) {
            return (
              <li key={b.key} className={`timeline__row timeline__row--event cat-bg--grey`}>
                <span className="timeline__time">{range(b.start, b.end)}</span>
                {mode === "today" && <span className="dot dot--grey" aria-hidden="true" />}
                <span className="timeline__title">
                  {mode === "plan" && (
                    <>
                      <Icon name="lock" size={14} />
                      <span className="visually-hidden">{t("Set time:")} </span>
                    </>
                  )}
                  {mode === "today" ? (
                    <button type="button" className="link-button timeline__event" onClick={() => setOpened({ ...b.event!, day: plan.day })}>
                      {b.event.title}
                    </button>
                  ) : (
                    <span>{b.event.title}</span>
                  )}
                </span>
                <span className="timeline__side">{t("From {source}", { source: b.event.source })}</span>
              </li>
            );
          }
          const name = task ? listName(lists, task.listId) : null;
          if (b.kind === "gap") {
            return (
              <li key={b.key} className="timeline__row timeline__row--gap">
                <span className="timeline__time">{range(b.start, b.end)}</span>
                <span className="timeline__gap">{t("Break · {time}", { time: duration(b.minutes) })}</span>
              </li>
            );
          }
          return (
            <li key={b.key} className={`timeline__row timeline__row--${b.kind} cat-bg--${colour}${isNow ? " is-now" : ""}${done ? " is-done" : ""}${isPast ? " is-past" : ""}`} aria-current={isNow ? "time" : undefined}>
              <span className="timeline__time">{range(b.start, b.end)}</span>
              {mode === "today" && <span className={`dot dot--${colour}`} aria-hidden="true" />}
              <span className="timeline__title">
                {b.fixed && mode === "plan" && (
                  <>
                    <Icon name="lock" size={14} />
                    <span className="visually-hidden">{t("Set time:")} </span>
                  </>
                )}
                {task ? (
                  mode === "today" && !done ? (
                    <Link to={`/tasks/${task.id}`}>{task.title}</Link>
                  ) : (
                    <span>{task.title}</span>
                  )
                ) : (
                  <span>{t(b.label ?? "Break")}</span>
                )}
              </span>
              <span className="timeline__side">
                {done ? (
                  <>
                    <Icon name="check" size={16} /> {t("Done")}
                  </>
                ) : isNow ? (
                  t("Now")
                ) : mode === "plan" ? (
                  name ? t(name) : b.kind === "rest" ? t("Rest") : ""
                ) : task?.steps.length ? (
                  `${duration(b.minutes)} · ${t("{n} steps", { n: task.steps.length })}`
                ) : (
                  duration(b.minutes)
                )}
                {b.afterFinish && !done && <span className="visually-hidden"> (after your finish time)</span>}
              </span>
            </li>
          );
        })}
        {plan.anytime.map((task) => (
          <li key={task.id} className={`timeline__row cat-bg--${listColour(lists, task)}${task.status === "done" ? " is-done" : ""}`}>
            <span className="timeline__time">{t("Anytime")}</span>
            {mode === "today" && <span className={`dot dot--${listColour(lists, task)}`} aria-hidden="true" />}
            <span className="timeline__title">{mode === "today" && task.status !== "done" ? <Link to={`/tasks/${task.id}`}>{task.title}</Link> : task.title}</span>
            <span className="timeline__side">{task.status === "done" ? t("Done") : mode === "plan" ? t(listName(lists, task.listId) ?? "") : duration(taskMinutes(task) ?? 30)}</span>
          </li>
        ))}
      </ol>
      <EventPreview event={opened} onClose={() => setOpened(null)} onEdit={(e) => (setOpened(null), setEditing(e))} />
      <EventForm open={Boolean(editing)} event={editing} onClose={() => setEditing(null)} />
    </>
  );
}
