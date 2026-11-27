import { useEffect, useState } from "react";
import { Link } from "react-router";
import { CategoryLabel } from "../../components/tasks/TaskMeta";
import { ErrorState, LinkButton, LoadingState, PageHeader } from "../../components/ui";
import { timeLabel, useFocus, useNow, type FocusTimer } from "../../lib/focus";
import { clock, dayLong, duration, greeting, minutesNow, range } from "../../lib/format";
import { plural, useT } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { usePlan, useLists, type Block, type Plan } from "../../lib/tasks";
import { useToday } from "../../lib/today";
import { Timeline } from "../planning/Timeline";
import { useCalendarUpdates } from "../settings/CalendarsSettings";
import { TodaySide } from "./TodaySide";
import { MorningReview } from "./MorningReview";

function useNowMinute() {
  const read = () => minutesNow();
  const [now, setNow] = useState(read);
  useEffect(() => {
    const t = window.setInterval(() => setNow(read()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

const FEEL = { easy: "Feels easy", medium: "Feels medium", hard: "Feels hard" } as const;

function NowCard({ plan, now }: { plan: Plan; now: number }) {
  const t = useT();
  const { data: lists } = useLists();
  const focus = useFocus();
  const tasks = plan.blocks.filter((b) => b.kind === "task" && b.task && b.task.status !== "done" && b.task.status !== "letGo");
  const current: Block | undefined = tasks.find((b) => b.start <= now && now < b.end) ?? tasks.find((b) => b.start > now) ?? tasks[0];
  if (!current?.task) {
    const anytime = plan.anytime.filter((x) => x.status !== "done");
    return (
      <section className="card now-card now-card--empty">
        <p className="card__title">{plan.blocks.some((b) => b.task) ? t("Everything planned for today is done.") : t("Nothing planned yet.")}</p>
        <p className="muted">
          {anytime.length ? plural(t, anytime.length, "{n} Anytime task can fit in whenever you like.", "{n} Anytime tasks can fit in whenever you like.") : t("Plan My Day helps you pick what fits.")}
        </p>
        <div className="row" style={{ marginTop: "var(--space-3)" }}>
          <LinkButton to="/plan" variant="primary">
            {t("Plan my day")}
          </LinkButton>
        </div>
      </section>
    );
  }
  const task = current.task;
  const isNow = plan.isToday && current.start <= now && now < current.end;
  const earlier = plan.isToday && current.end <= now;
  const doneSteps = task.steps.filter((s) => s.done).length;
  const nextStep = task.steps.find((s) => !s.done);
  const after = plan.blocks.find((b) => (b.kind === "task" || b.kind === "event") && b.start >= current.end && b.key !== current.key && b.task?.status !== "done");
  const progress = task.steps.length ? Math.round((doneSteps / task.steps.length) * 100) : 0;
  const running = focus.data?.current?.taskId === task.id;
  return (
    <section className="card now-card" aria-labelledby="now-title">
      <div className="row" style={{ gap: "0.5rem" }}>
        <span className="now-tag">{isNow ? t("NOW · {time}", { time: range(current.start, current.end) }) : earlier ? t("STILL TO DO") : t("NEXT · {time}", { time: range(current.start, current.end) })}</span>
        <CategoryLabel task={task} lists={lists} />
      </div>
      <h2 id="now-title" className="now-card__title">
        {task.title}
      </h2>
      <p className="now-card__facts">
        <span>{duration(current.minutes)}</span>
        {task.difficulty && <span>{t(FEEL[task.difficulty])}</span>}
        {nextStep && <span>{t("Step {n} of {total}: {title}", { n: doneSteps + 1, total: task.steps.length, title: nextStep.title })}</span>}
      </p>
      {task.steps.length > 0 && (
        <div className="progress__track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label={t("Steps done")}>
          <div className="progress__fill" style={{ width: `${progress}%` }} />
        </div>
      )}
      <div className="row now-card__actions">
        <LinkButton to={running ? "/focus" : `/focus?task=${task.id}`} variant="primary" icon="play">
          {running ? t("Back to focus") : t("Start focus")}
        </LinkButton>
        <Link to={`/tasks/${task.id}`} className="strong">
          {t("Open task")}
        </Link>
        {after && <span className="small muted">{t("Next: {title} at {time}", { title: after.task?.title ?? after.event?.title ?? "", time: clock(after.start) })}</span>}
      </div>
    </section>
  );
}

/** A timer for something that isn't on today's plan (a quick timer, another day's task) is "now". */
function TimerNowCard({ timer }: { timer: FocusTimer }) {
  const t = useT();
  const now = useNow(timer.state === "running");
  return (
    <section className="card now-card" aria-labelledby="now-title">
      <div className="row" style={{ gap: "0.5rem" }}>
        <span className="now-tag">{timer.state === "running" ? t("NOW · FOCUS TIMER") : t("PAUSED · FOCUS TIMER")}</span>
      </div>
      <h2 id="now-title" className="now-card__title">
        {timer.title}
      </h2>
      <p className="now-card__facts">
        <span>{timeLabel(t, timer, now)}</span>
        {timer.listName && <span>{t(timer.listName)}</span>}
        <span>{t("Not on today's plan")}</span>
      </p>
      <div className="row now-card__actions">
        <LinkButton to="/focus" variant="primary" icon="play">
          {t("Back to focus")}
        </LinkButton>
        {timer.taskId && (
          <Link to={`/tasks/${timer.taskId}`} className="strong">
            {t("Open task")}
          </Link>
        )}
      </div>
    </section>
  );
}

export function TodayPage() {
  const t = useT();
  const { profile } = useSession();
  const plan = usePlan("today");
  const today = useToday();
  const { data: lists } = useLists();
  const now = useNowMinute();
  const focus = useFocus();
  useCalendarUpdates(); // a meeting moved or deleted in the calendar shows here too

  if (plan.isLoading) return <LoadingState label={t("Getting today ready")} />;
  if (plan.isError) return <ErrorState error={plan.error} onRetry={() => plan.refetch()} />;
  const p = plan.data!;
  const count = p.blocks.filter((b) => b.kind === "task" || b.kind === "event").length + p.anytime.length;
  const firstName = profile?.name.split(" ")[0] ?? "";
  const timer = focus.data?.current ?? null;
  const offPlan = timer && !p.blocks.some((b) => b.task && b.task.id === timer.taskId) && !p.anytime.some((a) => a.id === timer.taskId) ? timer : null;

  return (
    <div className="stack">
      <PageHeader
        title={`${greeting()}${firstName ? `, ${firstName}` : ""}`}
        docTitle={t("Today")}
        description={[
          dayLong(p.day).replace(/^./, (c) => c.toUpperCase()),
          plural(t, count, "{n} thing planned", "{n} things planned"),
          p.workload.workMinutes ? t("about {time} of work", { time: duration(p.workload.workMinutes) }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <LinkButton to="/plan" icon="list">
            {t("Change today's plan")}
          </LinkButton>
        }
      />
      <MorningReview info={today.data} />
      <div className="today-layout">
        <div className="stack">
          {offPlan ? <TimerNowCard timer={offPlan} /> : <NowCard plan={p} now={now} />}
          <section className="card stack-sm" aria-labelledby="plan-title">
            <div className="card-head">
              <h2 id="plan-title">{t("Today's plan")}</h2>
              {p.workload.workMinutes > 0 && (
                <p className="small muted">{t("{work} of work in {window} · breaks included", { work: duration(p.workload.workMinutes), window: duration(p.workload.windowMinutes) })}</p>
              )}
            </div>
            {p.allDayEvents.length > 0 && (
              <p className="small muted">
                {t("All day:")} {p.allDayEvents.map((e) => e.title).join(", ")}
              </p>
            )}
            <Timeline plan={p} lists={lists} mode="today" nowMinute={now} />
            <p className="small muted">{t("Anything not finished moves to tomorrow by itself. Nothing is ever marked late.")}</p>
          </section>
        </div>
        <TodaySide info={today.data} />
      </div>
    </div>
  );
}
