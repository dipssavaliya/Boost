import { addDays, asDate, dayShort, dueLabel, duration, timeOfDay, weekdayName, zoneDay } from "../../lib/format";
import { useT, type Translate } from "../../lib/i18n";
import { listColour, listName, repeatLabel, taskMinutes, type Task, type TaskList } from "../../lib/tasks";
import { Icon, type IconName } from "../ui";

export const COLOUR_ICON: Record<string, IconName> = {
  work: "briefcase",
  school: "school",
  personal: "home",
  health: "wellbeing",
  grey: "calendar",
};

const PRIORITY: Record<Task["priority"], string> = { high: "High", medium: "Medium", low: "Low" };

/** Category label: always colour + word (never colour alone). The icon is left out in busy lists. */
export function CategoryLabel({ task, lists, plain = false }: { task: Task; lists: TaskList[] | undefined; plain?: boolean }) {
  const t = useT();
  const name = listName(lists, task.listId);
  if (!name) return null;
  const colour = listColour(lists, task);
  return (
    <span className={`cat cat--${colour}`}>
      {!plain && <Icon name={COLOUR_ICON[colour] ?? "tag"} size={15} />}
      {t(name)}
    </span>
  );
}

function PriorityLabel({ priority }: { priority: Task["priority"] }) {
  const t = useT();
  const bars = priority === "high" ? 3 : priority === "medium" ? 2 : 1;
  return (
    <span className="meta-chip">
      <span className="bars" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <i key={n} className={n <= bars ? "on" : ""} />
        ))}
      </span>
      {t(PRIORITY[priority])}
      <span className="visually-hidden"> {t("priority")}</span>
    </span>
  );
}

/** "Done at 9:52 · 40 min" today, "Done at 4:20 pm" yesterday, "Monday · 25 min" earlier in the week. */
export function doneLine(t: Translate, task: Task, today: string): string {
  const minutes = taskMinutes(task);
  let when = t("Done");
  if (task.doneAt) {
    const day = zoneDay(task.doneAt);
    const diff = (asDate(today).getTime() - asDate(day).getTime()) / 86_400_000;
    if (day === today) when = t("Done at {time}", { time: timeOfDay(task.doneAt) });
    else if (diff === 1) when = t("Done at {time}", { time: timeOfDay(task.doneAt) });
    else if (diff < 7) when = weekdayName(day);
    else when = dayShort(day);
  }
  return minutes ? `${when} · ${duration(minutes)}` : when;
}

/** The small facts under a task's name. Each one is words, so nothing depends on colour. */
export function TaskMeta({
  task,
  lists,
  today,
  compact = false,
  paused,
}: {
  task: Task;
  lists: TaskList[] | undefined;
  today: string;
  /** Lists other than Today leave out priority, to keep rows short. */
  compact?: boolean;
  /** "12:10 left" when a focus timer for this task is paused. */
  paused?: string | null;
}) {
  const t = useT();
  if (task.status === "done") return <p className="task-row__done-meta">{doneLine(t, task, today)}</p>;
  const minutes = taskMinutes(task);
  const doneSteps = task.steps.filter((s) => s.done).length;
  const dueSoon = task.deadline ? new Date(task.deadline).getTime() - Date.now() < 3 * 86_400_000 : false;
  return (
    <div className="task-meta">
      <CategoryLabel task={task} lists={lists} plain />
      {!compact && <PriorityLabel priority={task.priority} />}
      {minutes ? <span className="meta-chip">{duration(minutes)}</span> : null}
      {task.steps.length > 0 && <span className="meta-chip">{t("{done} of {n} steps", { done: doneSteps, n: task.steps.length })}</span>}
      {paused && <span className="tag tag--attention">{t("Paused · {time} left", { time: paused })}</span>}
      {task.when === "anytime" && !compact && <span className="meta-chip">{t("Anytime")}</span>}
      {task.day && task.day !== today && task.status !== "letGo" && !compact && <span className="meta-chip">{dayShort(task.day)}</span>}
      {task.deadline && <span className={`meta-chip${dueSoon ? " meta-chip--soon" : ""}`}>{dueLabel(task.deadline, today)}</span>}
      {task.repeat.rule !== "none" && (
        <span className="meta-chip">
          <Icon name="repeat" size={14} /> {t(repeatLabel(task.repeat))}
        </span>
      )}
      {task.tags.map((tag) => (
        <span key={tag} className="meta-chip meta-chip--tag">
          #{tag}
        </span>
      ))}
      {task.movedFrom && (
        <span className="tag tag--attention">{task.movedFrom === addDays(today, -1) ? t("Moved from yesterday") : t("Moved from {day}", { day: dayShort(task.movedFrom) })}</span>
      )}
    </div>
  );
}
