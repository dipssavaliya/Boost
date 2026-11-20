import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button, Checkbox, ChoiceGroup, ErrorState, Icon, LoadingState, Notice, PageHeader, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { addDays, clockLong, currentLocale, currentZone, dayLong, duration, fromTimeInput, isPast, toTimeInput } from "../../lib/format";
import { plural, useT } from "../../lib/i18n";
import { keys, listColour, listName, taskMinutes, useLists, useSummary, type Candidates, type Plan, type PlanSettings, type Task, type TaskList } from "../../lib/tasks";
import { Timeline } from "./Timeline";

/** Where a task goes when it is unticked from the day being planned. */
type Leave = { to: "inbox" | "day"; day: string; time: string };
/** The day and time picked for a ticked task that had no day. */
type Place = { day: string; time: string };
interface PlanMove {
  taskId: string;
  day: string;
  startMinute: number | null;
}

function LeaveChoice({ task, value, onChange, min }: { task: Task; value: Leave; onChange: (v: Leave) => void; min: string }) {
  const t = useT();
  return (
    <li className="choice-leave stack-sm">
      <ChoiceGroup<Leave["to"]>
        legend={t("Off this day. Where should it go?")}
        name={`leave-${task.id}`}
        value={value.to}
        options={[
          { value: "inbox", label: t("Inbox, no day yet") },
          { value: "day", label: t("Another day") },
        ]}
        onChange={(to) => onChange({ ...value, to })}
      />
      {value.to === "day" ? (
        <div className="plan-settings">
          <div className="field">
            <label className="field__label" htmlFor={`leave-day-${task.id}`}>
              {t("Day")}
            </label>
            <input id={`leave-day-${task.id}`} type="date" className="input" value={value.day} min={min} onChange={(e) => onChange({ ...value, day: e.target.value })} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor={`leave-time-${task.id}`}>
              {t("Start time")} <span className="field__optional">({t("optional")})</span>
            </label>
            <input id={`leave-time-${task.id}`} type="time" className="input" value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })} />
          </div>
        </div>
      ) : (
        <p className="small muted">{t("It comes off this day and your calendar. You can schedule it from the Inbox at any time.")}</p>
      )}
    </li>
  );
}

function PlaceChoice({ task, value, onChange, min, planDay }: { task: Task; value: Place; onChange: (v: Place) => void; min: string; planDay: string }) {
  const t = useT();
  const start = fromTimeInput(value.time);
  return (
    <li className="choice-leave stack-sm">
      <p className="field__label">{t("When should it be?")}</p>
      <div className="plan-settings">
        <div className="field">
          <label className="field__label" htmlFor={`place-day-${task.id}`}>
            {t("Day")}
          </label>
          <input id={`place-day-${task.id}`} type="date" className="input" value={value.day} min={min} onChange={(e) => onChange({ ...value, day: e.target.value })} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`place-time-${task.id}`}>
            {t("Start time")} <span className="field__optional">({t("optional")})</span>
          </label>
          <input id={`place-time-${task.id}`} type="time" className="input" value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })} />
        </div>
      </div>
      <p className="small muted">
        {value.day && value.day !== planDay ? t("It moves to that day and shows on that day's calendar.") : start != null ? t("It goes on your calendar at that time.") : t("Leave the time empty and Boost fits it into your day.")}
      </p>
    </li>
  );
}

function TaskChoice({ task, lists, checked, onChange, extra, below }: { task: Task; lists: TaskList[] | undefined; checked: boolean; onChange: () => void; extra?: string; below?: ReactNode }) {
  const list = listName(lists, task.listId);
  return (
    <>
      <li className="choice-row">
        <Checkbox
          checked={checked}
          onChange={onChange}
          label={
            <span>
              {task.title}
              <span className={`choice-row__meta cat-text--${listColour(lists, task)}`}>{[list, extra].filter(Boolean).map((x) => ` · ${x}`).join("")}</span>
            </span>
          }
        />
        <span className="small muted choice-row__minutes">{duration(taskMinutes(task) ?? 30)}</span>
      </li>
      {below}
    </>
  );
}

function Group({ title, tasks, lists, chosen, toggle, extra, below }: { title: string; tasks: Task[]; lists: TaskList[] | undefined; chosen: string[]; toggle: (id: string) => void; extra?: (t: Task) => string | undefined; below?: (t: Task, checked: boolean) => ReactNode }) {
  if (!tasks.length) return null;
  return (
    <div className="stack-sm">
      <p className="eyebrow">{title}</p>
      <ul className="choice-list">
        {tasks.map((x) => (
          <TaskChoice key={x.id} task={x} lists={lists} checked={chosen.includes(x.id)} onChange={() => toggle(x.id)} extra={extra?.(x)} below={below?.(x, chosen.includes(x.id))} />
        ))}
      </ul>
    </div>
  );
}

const WORKLOAD_TONE = { comfortable: "done", full: "attention", too_much: "attention" } as const;

export function PlanMyDayPage() {
  const t = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: lists } = useLists();
  const [params] = useSearchParams();
  const { data: summary } = useSummary();
  // "?day=tomorrow" (from the evening review) plans the next day; otherwise today.
  const asked = params.get("day");
  const tomorrow = summary ? addDays(summary.today, 1) : null;
  const day = asked === "tomorrow" ? (tomorrow ?? "today") : asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : "today";
  const isToday = day === "today" || day === summary?.today;
  const candidates = useQuery({ queryKey: keys.candidates(day), queryFn: () => api<Candidates>(`/plans/${day}/candidates`), enabled: asked !== "tomorrow" || Boolean(tomorrow) });
  const [settings, setSettings] = useState<PlanSettings | null>(null);
  const [chosen, setChosen] = useState<string[] | null>(null);
  // Tasks already on this day that are unticked: Inbox, or another day the student picks.
  const [leaving, setLeaving] = useState<Record<string, Leave>>({});
  // Ticked tasks that had no day: the day (this one unless changed) and time picked for them.
  const [placing, setPlacing] = useState<Record<string, Place>>({});

  // Start with what's already on today (moved and planned) ticked.
  useEffect(() => {
    if (candidates.data && chosen === null) {
      setSettings(candidates.data.settings);
      setChosen([...candidates.data.moved, ...candidates.data.planned].map((t) => t.id));
    }
  }, [candidates.data, chosen]);

  const placements = useMemo<PlanMove[]>(() => {
    const cd = candidates.data;
    if (!cd || !chosen) return [];
    return [...cd.dueSoon, ...cd.inboxAndAnytime]
      .filter((x) => chosen.includes(x.id))
      .flatMap((x) => {
        const p = placing[x.id] ?? { day: cd.day, time: "" };
        return /^\d{4}-\d{2}-\d{2}$/.test(p.day) ? [{ taskId: x.id, day: p.day, startMinute: fromTimeInput(p.time) }] : [];
      });
  }, [candidates.data, chosen, placing]);
  const body = useMemo(() => (settings && chosen ? { ...settings, taskIds: chosen, placements } : null), [settings, chosen, placements]);
  const preview = useQuery({
    queryKey: ["plan-preview", day, body],
    queryFn: () => api<Plan>(`/plans/${day}/preview`, { method: "POST", body: body! }),
    enabled: Boolean(body),
    placeholderData: (prev) => prev,
  });

  const use = useMutation({
    mutationFn: ({ moves }: { moves: PlanMove[]; toInbox: number; elsewhere: number }) => api<Plan>(`/plans/${day}`, { method: "PUT", body: { ...body!, moves } }),
    onSuccess: (_, { moves, toInbox, elsewhere }) => {
      void qc.invalidateQueries({ queryKey: keys.all });
      const saved = isToday ? t("Today's plan is saved") : t("Tomorrow's plan is saved");
      const also = [];
      if (toInbox) also.push(plural(t, toInbox, "{n} task went to the Inbox.", "{n} tasks went to the Inbox."));
      const moved = moves.length + elsewhere;
      if (moved) also.push(plural(t, moved, "{n} task moved to another day.", "{n} tasks moved to another day."));
      toast(also.length ? `${saved}. ${also.join(" ")}` : saved);
      navigate(isToday ? "/today" : `/calendar?day=${day}&mode=day`);
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });

  if (candidates.isLoading || !settings || !chosen) return <LoadingState label={t("Getting your tasks")} />;
  if (candidates.isError) return <ErrorState error={candidates.error} onRetry={() => candidates.refetch()} />;
  const c = candidates.data!;
  const toggle = (id: string) => setChosen((prev) => (prev!.includes(id) ? prev!.filter((x) => x !== id) : [...prev!, id]));
  const nothing = !c.moved.length && !c.planned.length && !c.dueSoon.length && !c.inboxAndAnytime.length;
  const plan = preview.data;
  const firstDay = summary?.today ?? c.day;
  const leaveOf = (task: Task): Leave => leaving[task.id] ?? { to: "inbox", day: addDays(c.day, 1), time: "" };
  const leave = (task: Task, checked: boolean) => (checked ? null : <LeaveChoice task={task} value={leaveOf(task)} min={firstDay} onChange={(v) => setLeaving((prev) => ({ ...prev, [task.id]: v }))} />);
  const placeOf = (task: Task): Place => placing[task.id] ?? { day: c.day, time: "" };
  const place = (task: Task, checked: boolean) => (checked ? <PlaceChoice task={task} value={placeOf(task)} min={firstDay} planDay={c.day} onChange={(v) => setPlacing((prev) => ({ ...prev, [task.id]: v }))} /> : null);

  const save = () => {
    const moves: PlanMove[] = [];
    let toInbox = 0;
    for (const task of [...c.moved, ...c.planned]) {
      if (chosen.includes(task.id)) continue;
      const where = leaveOf(task);
      if (where.to === "inbox") {
        toInbox += 1;
        continue;
      }
      const start = fromTimeInput(where.time);
      if (!where.day) return toast(t('Pick a day for "{title}", or send it to the Inbox.', { title: task.title }), "error");
      if (where.day < firstDay) return toast(t("That day has already passed. Pick today or a later day."), "error");
      if (where.day === c.day) return toast(t('Pick a different day for "{title}", or tick it to keep it on this day.', { title: task.title }), "error");
      if (start != null && isPast(where.day, start)) return toast(t("That time has already passed. Pick a later time."), "error");
      moves.push({ taskId: task.id, day: where.day, startMinute: start });
    }
    let elsewhere = 0;
    for (const task of [...c.dueSoon, ...c.inboxAndAnytime]) {
      if (!chosen.includes(task.id)) continue;
      const where = placeOf(task);
      const start = fromTimeInput(where.time);
      if (!where.day) return toast(t('Pick a day for "{title}".', { title: task.title }), "error");
      if (where.day < firstDay) return toast(t("That day has already passed. Pick today or a later day."), "error");
      if (start != null && isPast(where.day, start)) return toast(t("That time has already passed. Pick a later time."), "error");
      if (where.day !== c.day) elsewhere += 1;
    }
    use.mutate({ moves, toInbox, elsewhere });
  };

  return (
    <div className="stack">
      <Link to="/today" className="small">
        ← {t("Back to Today")}
      </Link>
      <PageHeader
        title={isToday ? t("Plan My Day") : t("Plan {day}", { day: dayLong(day) })}
        description={isToday ? t("Pick what fits today. Boost places it around your timed tasks, with breaks.") : t("Pick what fits that day. Boost places it around your timed tasks, with breaks.")}
        actions={
          <>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setChosen([]);
                setSettings(c.settings);
              }}
            >
              {t("Start over")}
            </button>
            <Button variant="primary" onClick={save} busy={use.isPending} busyLabel={t("Saving…")}>
              {t("Use this plan")}
            </Button>
          </>
        }
      />
      <div className="grid-2">
        <section className="card stack" aria-labelledby="choose-title">
          <h2 id="choose-title" className="h3">
            {t("1. Choose tasks")}
          </h2>
          <div className="plan-settings">
            <div className="field">
              <label className="field__label" htmlFor="pm-start">
                {t("Start")}
              </label>
              <input id="pm-start" type="time" className="input" value={toTimeInput(settings.start)} onChange={(e) => setSettings({ ...settings, start: fromTimeInput(e.target.value) ?? settings.start })} />
            </div>
            <div className="field">
              <label className="field__label" htmlFor="pm-finish">
                {t("Finish")}
              </label>
              <input id="pm-finish" type="time" className="input" value={toTimeInput(settings.finish)} onChange={(e) => setSettings({ ...settings, finish: fromTimeInput(e.target.value) ?? settings.finish })} />
            </div>
            <div className="field">
              <label className="field__label" htmlFor="pm-buffer">
                {t("Break between tasks")}
              </label>
              <select id="pm-buffer" className="input input--select" value={settings.buffer} onChange={(e) => setSettings({ ...settings, buffer: Number(e.target.value) })}>
                {[0, 3, 4, 5, 10, 15].map((m) => (
                  <option key={m} value={m}>
                    {m ? t("{n} min", { n: m }) : t("No break")}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <Checkbox label={t("Add a 10-minute rest every 90 minutes")} checked={settings.restEvery === 90} onChange={(on) => setSettings({ ...settings, restEvery: on ? 90 : 0, restMinutes: 10 })} />
          {settings.finish <= settings.start && <Notice tone="attention">{t("The day needs to finish after it starts.")}</Notice>}
          {nothing ? (
            <p className="muted">
              {t("No tasks to plan yet.")} <Link to="/tasks">{t("Add some tasks")}</Link> {t("or try a")} <Link to="/brain-dump">{t("brain dump")}</Link>.
            </p>
          ) : (
            <>
              <Group title={t("Moved from yesterday")} tasks={c.moved} lists={lists} chosen={chosen} toggle={toggle} below={leave} />
              <Group title={isToday ? t("Already on today") : t("Already on this day")} tasks={c.planned} lists={lists} chosen={chosen} toggle={toggle} extra={(x) => (x.when === "timed" ? t("set time") : undefined)} below={leave} />
              <Group
                title={t("Due soon")}
                tasks={c.dueSoon}
                lists={lists}
                chosen={chosen}
                toggle={toggle}
                extra={(x) => (x.deadline ? t("due {day}", { day: new Date(x.deadline).toLocaleDateString(currentLocale(), { timeZone: currentZone(), weekday: "short" }) }) : undefined)}
                below={place}
              />
              <Group title={t("Inbox and Anytime")} tasks={c.inboxAndAnytime} lists={lists} chosen={chosen} toggle={toggle} extra={(x) => (x.when === "anytime" ? t("Anytime") : undefined)} below={place} />
            </>
          )}
        </section>

        <section className="card stack" aria-labelledby="day-title" aria-busy={preview.isFetching || undefined}>
          <h2 id="day-title" className="h3">
            {t("2. Your day")}
          </h2>
          {plan ? (
            <>
              <div className="workload">
                <div className="row row--between small">
                  <span>
                    <strong>{duration(plan.workload.workMinutes) || t("{n} min", { n: 0 })}</strong> {t("of work")}
                  </span>
                  <span className="muted">{t("{time} free", { time: duration(plan.workload.freeMinutes) || t("{n} min", { n: 0 }) })}</span>
                </div>
                <div
                  className={`workload__bar workload__bar--${plan.workload.level}`}
                  role="meter"
                  aria-valuemin={0}
                  aria-valuemax={plan.workload.windowMinutes}
                  aria-valuenow={Math.min(plan.workload.workMinutes + plan.workload.breakMinutes, plan.workload.windowMinutes)}
                  aria-label={t("How full your day is")}
                >
                  <span style={{ width: `${Math.min(100, ((plan.workload.workMinutes + plan.workload.breakMinutes) / Math.max(plan.workload.windowMinutes, 1)) * 100)}%` }} />
                </div>
                <p className={`small strong tone-${WORKLOAD_TONE[plan.workload.level]}`}>
                  {!plan.workload.workMinutes
                    ? t("Nothing planned yet.")
                    : plan.workload.level === "comfortable"
                      ? t("Comfortable: about {time} stays free.", { time: duration(plan.workload.freeMinutes) || t("{n} min", { n: 0 }) })
                      : plan.workload.level === "full"
                        ? t("A full day. It fits, with little time to spare.")
                        : t("This goes past {time}. You could move something to tomorrow.", { time: clockLong(settings.finish) })}
                </p>
              </div>
              <Timeline plan={plan} lists={lists} mode="plan" />
              <p className="small muted">
                {settings.buffer ? `${t("{n}-minute breaks sit between tasks.", { n: settings.buffer })} ` : ""}
                <Icon name="lock" size={14} /> {t("Tasks with a set time stay where they are.")}
              </p>
            </>
          ) : (
            <LoadingState label={t("Laying out your day")} />
          )}
        </section>
      </div>
    </div>
  );
}
