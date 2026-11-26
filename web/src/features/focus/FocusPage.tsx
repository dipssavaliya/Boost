import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { SignOutButton } from "../../components/layout/SignOutButton";
import { Button, Dialog, ErrorState, Icon, LoadingState, Notice, TextField } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { useFocus, useFocusAction, countdown, secondsLeft, secondsUsed, timeLabel, totalSeconds, useNow, type FocusState, type FocusTimer } from "../../lib/focus";
import { clock, duration, timeOfDay } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { reshuffleMessage, usePlan } from "../../lib/tasks";
import { useCapture } from "../capture/CaptureOverlay";
import { AddTime } from "./AddTime";
import { FloatingTimerToggle } from "./FloatingTimer";
import { FocusSettingsDialog } from "./FocusSettingsDialog";
import { TimerRing } from "./TimerRing";

function StartMeta({ timer }: { timer: FocusTimer }) {
  const t = useT();
  const where = timer.openEnded ? t("Anytime") : timer.listName ? t(timer.listName) : null;
  const time = timeOfDay(timer.startedAt);
  const how = timer.startedHow === "auto" ? t("started by itself at {time} because it was scheduled", { time }) : t("you started it at {time}", { time });
  return <p className="focus-meta">{[where, how].filter(Boolean).join(" · ")}</p>;
}

function Banner({ state, onAction, busy, now }: { state: FocusState; onAction: ReturnType<typeof useFocusAction>["mutate"]; busy: boolean; now: number }) {
  const t = useT();
  const timer = state.current;
  const nextName = state.next ? state.next.title.length > 34 ? `${state.next.title.slice(0, 32)}…` : state.next.title : "";
  if (state.change?.message) {
    const [first, ...rest] = reshuffleMessage(t, state.change).split(". ");
    return (
      <div className="focus-banner focus-banner--plain" role="status">
        <Icon name="check" />
        <div className="focus-banner__text">
          <p className="strong">{first}</p>
          {rest.length > 0 && <p className="small">{rest.join(". ")}</p>}
        </div>
        {state.change.id && (
          <div className="focus-banner__actions">
            <button type="button" className="link-button strong" disabled={busy} onClick={() => onAction({ kind: "undo", id: state.change!.id })}>
              {t("Undo")}
            </button>
          </div>
        )}
      </div>
    );
  }
  if (state.headsUp && state.next) {
    const minutes = Math.max(state.next.minutesAway, 0);
    return (
      <div className="focus-banner focus-banner--heads-up" role="status">
        <Icon name="clock" />
        <div className="focus-banner__text">
          <p className="strong">{minutes <= 1 ? t("Your next task starts now") : t("{n} minutes until your next task", { n: minutes })}</p>
          <p className="small">{t("Next: {title}, at {time}.", { title: nextName, time: clock(state.next.start) })}</p>
        </div>
        <div className="focus-banner__actions">
          {timer?.canExtend && (
            <Button size="sm" disabled={busy} onClick={() => onAction({ kind: "extend", minutes: 10 })}>
              {t("Stay on this (+10 min)")}
            </Button>
          )}
          {!state.next.event && (
            <Button size="sm" disabled={busy} onClick={() => onAction({ kind: "move-next" })}>
              {t("Move the next task")}
            </Button>
          )}
          <button type="button" className="link-button strong" disabled={busy} onClick={() => onAction({ kind: "dismiss-heads-up" })}>
            {t("Got it")}
          </button>
        </div>
      </div>
    );
  }
  if (timer && timer.state === "running" && !timer.openEnded && secondsLeft(timer, now) <= 0) {
    return (
      <div className="focus-banner focus-banner--heads-up" role="status">
        <Icon name="clock" />
        <div className="focus-banner__text">
          <p className="strong">{t("Time's up")}</p>
          <p className="small">{t("Add more time, or stop when you're ready.")}</p>
        </div>
      </div>
    );
  }
  return null;
}

/** Stop asks first. "Not yet" keeps the time running; "Stop for now" is the way to carry on later. */
function StopDialog({ timer, open, onClose, now }: { timer: FocusTimer; open: boolean; onClose: () => void; now: number }) {
  const t = useT();
  const action = useFocusAction();
  const early = !timer.openEnded && secondsLeft(timer, now) > 60;
  const stop = (outcome: "done" | "early" | "stopped") => action.mutate({ kind: "finish", outcome }, { onSuccess: onClose });
  return (
    <Dialog
      open={open}
      title={t("Did you finish it?")}
      onClose={onClose}
      footer={
        <div className="stop-choices">
          <Button variant="primary" icon="check" disabled={action.isPending} onClick={() => stop(early ? "early" : "done")}>
            {t("Yes, it's done")}
          </Button>
          <Button disabled={action.isPending} onClick={() => stop("stopped")}>
            {t("No, stop the timer")}
          </Button>
          <Button disabled={action.isPending} onClick={onClose}>
            {t("Not yet")}
          </Button>
        </div>
      }
    >
      <p className="strong">{timer.title}</p>
      <p className="small muted">
        {t("Not yet keeps the time running. To carry on later today, close this and choose Stop for now.")}
      </p>
      {action.isError && <Notice tone="error">{errorMessage(action.error)}</Notice>}
    </Dialog>
  );
}

function pausedLine(t: ReturnType<typeof useT>, timer: FocusTimer, left: number): string {
  if (timer.pauseReason === "away") return t("Paused because no Boost screen was open. The time before that is kept.");
  if (timer.pauseReason === "idle") return t("Paused: it ran 10 minutes past its time and nothing was done in Boost.");
  return t("Paused at {time}. Nothing moves until you resume.", { time: countdown(left) });
}

function Steps({ timer }: { timer: FocusTimer }) {
  const t = useT();
  const action = useFocusAction();
  return (
    <section className="focus-card" aria-labelledby="focus-steps">
      <h2 id="focus-steps" className="h3">
        {t("Steps")}
      </h2>
      <ul className="focus-steps">
        {timer.steps.map((s, i) => (
          <li key={s.id} className={s.done ? "is-done" : i === timer.stepIndex ? "is-now" : undefined}>
            <label className="checkbox">
              <input type="checkbox" checked={s.done} disabled={s.done || i !== timer.stepIndex || action.isPending} onChange={() => action.mutate({ kind: "next-step" })} />
              <span className="checkbox__label">{s.title}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OtherTimers({ state }: { state: FocusState }) {
  const t = useT();
  const action = useFocusAction();
  const [picking, setPicking] = useState(false);
  const now = useNow();
  return (
    <section className="focus-card" aria-labelledby="focus-others">
      <h2 id="focus-others" className="h3">
        {t("Other timers")}
      </h2>
      {state.others.length === 0 && <p className="small muted">{t("Only one timer right now.")}</p>}
      <ul className="other-timers">
        {state.others.map((o) => (
          <li key={o.id}>
            <div>
              <p className="strong">{o.title}</p>
              <p className="small muted">
                {[o.openEnded ? t("Anytime") : o.listName ? t(o.listName) : null, o.state === "paused" ? t("paused") : null, timeLabel(t, o, now)]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <Button size="sm" disabled={action.isPending} onClick={() => action.mutate({ kind: "switch", id: o.id })}>
              {t("Switch")}
            </Button>
          </li>
        ))}
      </ul>
      <button type="button" className="dashed-button" onClick={() => setPicking(true)}>
        + {t("Start a timer for an Anytime task")}
      </button>
      <Dialog open={picking} title={t("Start a timer for an Anytime task")} onClose={() => setPicking(false)}>
        {state.anytime.length === 0 ? (
          <p>
            {t("You have no Anytime tasks without a timer.")} <Link to="/tasks?view=anytime">{t("Open Anytime tasks")}</Link>
          </p>
        ) : (
          <ul className="pick-list">
            {state.anytime.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  className="pick-list__item"
                  onClick={() => {
                    setPicking(false);
                    action.mutate({ kind: "start", taskId: a.id });
                  }}
                >
                  <span className="strong">{a.title}</span>
                  {a.minutes ? <span className="small muted">{duration(a.minutes)}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </section>
  );
}

/** Nothing running: carry on something set aside, pick today's next task, or start a simple timer. */
function NothingRunning({ aside }: { aside: FocusTimer[] }) {
  const t = useT();
  const action = useFocusAction();
  const plan = usePlan("today");
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState(25);
  const [other, setOther] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const asideIds = new Set(aside.map((a) => a.taskId));
  const open = (plan.data?.blocks ?? []).filter((b) => b.kind === "task" && b.task && b.task.status !== "done" && b.task.status !== "letGo" && !asideIds.has(b.task.id));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 480) return setProblem(t("Type a number of minutes from 1 to {n}.", { n: 480 }));
    setProblem(null);
    action.mutate({ kind: "start", title: title.trim() || t("Focus time"), minutes });
  }

  return (
    <div className="focus-empty stack">
      <h1 id="page-title" tabIndex={-1}>
        {t("Nothing is running")}
      </h1>
      <p className="muted">{t("Pick something from today's plan, or start a simple timer.")}</p>
      {aside.length > 0 && (
        <section className="focus-card" aria-labelledby="focus-aside">
          <h2 id="focus-aside" className="h3">
            {t("Set aside for later")}
          </h2>
          <ul className="other-timers">
            {aside.map((a) => (
              <li key={a.id}>
                <div>
                  <p className="strong">{a.title}</p>
                  <p className="small muted">{t("{n} min done so far", { n: Math.floor(a.elapsedSeconds / 60) })}</p>
                </div>
                <Button size="sm" icon="play" disabled={action.isPending} onClick={() => action.mutate({ kind: "resume", id: a.id })}>
                  {t("Carry on")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {open.length > 0 && (
        <ul className="pick-list">
          {open.slice(0, 6).map((b) => (
            <li key={b.key}>
              <button type="button" className="pick-list__item" onClick={() => action.mutate({ kind: "start", taskId: b.task!.id })}>
                <span className="strong">{b.task!.title}</span>
                <span className="small muted">
                  {clock(b.start)} · {duration(b.minutes)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="row" onSubmit={submit} style={{ alignItems: "flex-end" }}>
        <div style={{ flex: "1 1 14rem" }}>
          <TextField label={t("What are you focusing on?")} optional placeholder={t("Focus time")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="free-minutes">
            {t("Minutes")}
          </label>
          <select
            id="free-minutes"
            className="input input--select"
            value={other ? "other" : minutes}
            onChange={(e) => {
              if (e.target.value === "other") setOther(true);
              else {
                setOther(false);
                setMinutes(Number(e.target.value));
              }
            }}
          >
            {[10, 15, 20, 25, 30, 45, 60, 90].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
            <option value="other">{t("Other…")}</option>
          </select>
        </div>
        {other && (
          <div className="field">
            <label className="field__label" htmlFor="free-minutes-other">
              {t("Your own number of minutes")}
            </label>
            <input
              id="free-minutes-other"
              className="input"
              type="number"
              inputMode="numeric"
              min={1}
              max={480}
              value={Number.isNaN(minutes) ? "" : minutes}
              onChange={(e) => setMinutes(e.target.value === "" ? Number.NaN : Number(e.target.value))}
              autoFocus
              style={{ maxWidth: "9rem" }}
            />
          </div>
        )}
        <Button type="submit" variant="primary" icon="play" busy={action.isPending}>
          {t("Start focus")}
        </Button>
      </form>
      {problem && <Notice tone="error">{problem}</Notice>}
      {action.isError && <Notice tone="error">{errorMessage(action.error)}</Notice>}
      <Link to="/today">{t("Back to Today")}</Link>
    </div>
  );
}

export function FocusPage() {
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const focus = useFocus();
  const action = useFocusAction();
  const now = useNow(Boolean(focus.data?.current?.state === "running"));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const startedFromLink = useRef(false);

  // "Start focus" from a task or Today: /focus?task=<id>. The home-screen shortcut uses ?start=next.
  useEffect(() => {
    const taskId = params.get("task") ?? (params.get("start") === "next" && !focus.data?.current ? focus.data?.next?.taskId : null);
    if (!taskId || startedFromLink.current || !focus.data) return;
    startedFromLink.current = true;
    if (focus.data.current?.taskId !== taskId || focus.data.current.state !== "running") action.mutate({ kind: "start", taskId });
  }, [params, focus.data, action]);

  // Leaving the Focus page doesn't pause the timer: it keeps counting while a Boost screen is open
  // (the menu shows it), and pauses by itself about two minutes after the last one closes.
  const capture = useCapture();
  const [stopping, setStopping] = useState(false);

  // A finished task with something next goes to the short break.
  useEffect(() => {
    if (focus.data?.rest) navigate("/break", { replace: true });
  }, [focus.data?.rest, navigate]);

  useEffect(() => {
    document.title = `${focus.data?.current ? countdown(secondsLeft(focus.data.current, now)) + " · " : ""}${t("Focus")} · Boost`;
  }, [focus.data, now, t]);

  if (focus.isPending) return <LoadingState label={t("Opening focus")} />;
  if (focus.isError) return <ErrorState error={focus.error} onRetry={() => focus.refetch()} />;
  const state = focus.data;
  const timer = state.current;
  const busy = action.isPending;
  const left = timer ? secondsLeft(timer, now) : 0;
  const total = timer ? totalSeconds(timer) : 1;
  const step = timer && timer.stepIndex < timer.stepCount ? timer.steps[timer.stepIndex] : null;
  const pausedOther = state.others.find((o) => !o.openEnded);

  return (
    <div className="focus-screen">
      <header className="focus-top">
        <Link to="/today" className="focus-leave">
          ← {t("Back to Today")}
        </Link>
        <p className="small focus-status">
          <span>{state.notificationsPaused ? t("Notifications paused") : t("Notifications on")}</span>
          <span aria-hidden="true"> · </span>
          <span>{state.soundOn ? t("Sound on") : t("Sound off")}</span>
          <span aria-hidden="true"> · </span>
          <button type="button" className="link-button strong" onClick={() => setSettingsOpen(true)}>
            {t("Focus settings")}
          </button>
          <span aria-hidden="true"> · </span>
          <SignOutButton look="link" />
        </p>
      </header>
      <main id="main" className="focus-main">
        <Banner state={state} onAction={action.mutate} busy={busy} now={now} />
        {action.isError && <Notice tone="error">{errorMessage(action.error)}</Notice>}
        {!timer ? (
          <NothingRunning aside={state.aside} />
        ) : (
          <div className="focus-layout">
            <section className="focus-centre" aria-labelledby="page-title">
              <StartMeta timer={timer} />
              <h1 id="page-title" tabIndex={-1} className="focus-title">
                {timer.title}
              </h1>
              {timer.openEnded ? (
                <p className="focus-step">{t("No set end time. Stop whenever you like.")}</p>
              ) : step ? (
                <p className="focus-step">
                  {t("Step {n} of {total}:", { n: timer.stepIndex + 1, total: timer.stepCount })} <strong>{step.title}</strong>
                </p>
              ) : null}
              <TimerRing
                fraction={timer.openEnded ? 1 : Math.max(0, left) / total}
                paused={timer.state === "paused"}
                big={left < 0 && !timer.openEnded ? `+${countdown(-left)}` : countdown(timer.openEnded && left < 0 ? secondsUsed(timer, now) : left)}
                small={
                  timer.state === "paused"
                    ? t("Paused")
                    : left < 0 && !timer.openEnded
                      ? t("over your {n} min", { n: timer.plannedMinutes + timer.extraMinutes })
                      : timer.openEnded && left < 0
                        ? t("so far")
                        : t("left of {n} min", { n: timer.plannedMinutes + timer.extraMinutes })
                }
              />
              <div className="focus-actions">
                <div className="focus-actions__main">
                  {timer.state === "running" ? (
                    <Button variant="primary" icon="pause" disabled={busy} onClick={() => action.mutate({ kind: "pause" })}>
                      {t("Pause")}
                    </Button>
                  ) : (
                    <Button variant="primary" icon="play" disabled={busy} onClick={() => action.mutate({ kind: "resume", id: timer.id })}>
                      {t("Resume")}
                    </Button>
                  )}
                  <Button icon="stop" disabled={busy} onClick={() => setStopping(true)}>
                    {t("Stop")}
                  </Button>
                </div>
                <div className="focus-actions__more">
                  {!timer.openEnded && timer.canExtend && <AddTime state={state} timer={timer} busy={busy} />}
                  {!timer.openEnded && timer.stepCount > 0 && timer.stepIndex < timer.stepCount && (
                    <Button size="sm" disabled={busy} onClick={() => action.mutate({ kind: "next-step" })}>
                      {timer.stepIndex === timer.stepCount - 1 ? t("Last step done") : t("Step done, next step")}
                    </Button>
                  )}
                  {timer.openEnded && pausedOther && (
                    <Button size="sm" disabled={busy} onClick={() => action.mutate({ kind: "switch", id: pausedOther.id })}>
                      {t("Switch back")}
                    </Button>
                  )}
                  <Button size="sm" disabled={busy} onClick={() => action.mutate({ kind: "aside" })}>
                    {t("Stop for now")}
                  </Button>
                  <Button size="sm" icon="edit" onClick={() => capture.open()}>
                    {t("Capture a thought")}
                  </Button>
                </div>
              </div>
              <p className="small focus-hint">
                {timer.openEnded
                  ? pausedOther
                    ? t("{title} is paused at {time}. Switch back any time.", { title: pausedOther.title, time: countdown(secondsLeft(pausedOther, now)) })
                    : t("Anytime tasks never move anything else.")
                  : timer.state === "paused"
                    ? pausedLine(t, timer, left)
                    : t("Add as much time as you need. Later tasks move for you; Boost asks first if it runs into something. Meetings never move.")}
              </p>
            </section>
            <aside className="focus-side">
              {timer.stepCount > 0 && <Steps timer={timer} />}
              <OtherTimers state={state} />
              <FloatingTimerToggle state={state} />
            </aside>
          </div>
        )}
      </main>
      {timer && <StopDialog timer={timer} open={stopping} onClose={() => setStopping(false)} now={now} />}
      <FocusSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
