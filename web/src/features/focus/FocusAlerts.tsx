import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Button, Icon } from "../../components/ui";
import { claimOnce, notifyIfHidden } from "../../lib/alerts";
import { lastActive, secondsLeft, useActivityMark, useFocus, useFocusAction, useFocusCheckIn, useNow, type FocusState } from "../../lib/focus";
import { clock, todayString } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { playSound } from "../../lib/sounds";

/** Someone clicked or typed in Boost this recently: they are using it, so a planned task may start. */
const PRESENT_MS = 3 * 60_000;

function events(state: FocusState | undefined, now: number) {
  const timer = state?.current;
  const day = todayString();
  return {
    timeUp: timer && timer.state === "running" && !timer.openEnded && secondsLeft(timer, now) <= 0 ? `end-${timer.id}-${timer.extraMinutes}` : null,
    headsUp: state?.headsUp && state.next ? `heads-${day}-${state.next.key}-${state.next.start}` : null,
    due: state?.due?.taskId ? `due-${day}-${state.due.taskId}` : null,
  };
}

/**
 * For the whole signed-in app: keeps a running timer counted while Boost is open, and shows
 * "Time's up", the heads-up before the next task and "Time to start" on every screen. Each makes
 * its sound once even with several windows open; a system notification shows only when Boost is
 * in the background.
 */
export function FocusAlerts() {
  const { profile } = useSession();
  if (!profile || profile.role === "mentor") return null;
  return <Alerts />;
}

function Alerts() {
  const t = useT();
  const { profile } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const focus = useFocus();
  const action = useFocusAction();
  const state = focus.data;
  const timer = state?.current ?? null;
  const running = timer?.state === "running";
  useActivityMark();
  useFocusCheckIn(running);
  const now = useNow(Boolean(running || state?.due || state?.headsUp));
  const { timeUp, headsUp, due } = events(state, now);
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const [started, setStarted] = useState<{ title: string } | null>(null);
  const tried = useRef(new Set<string>());
  const onFocusPage = pathname.startsWith("/focus");
  const sounds = profile?.sounds;

  useEffect(() => {
    if (!timeUp || !timer || !sounds) return;
    void claimOnce(timeUp).then((mine) => {
      if (!mine) return;
      playSound(sounds.timerEnd, sounds.volume);
      notifyIfHidden(t("Time's up: {title}", { title: timer.title }), t("Add more time, or stop when you're ready."), timeUp);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeUp]);

  useEffect(() => {
    if (!headsUp || !state?.next || !sounds) return;
    const next = state.next;
    void claimOnce(headsUp).then((mine) => {
      if (!mine) return;
      playSound(sounds.notification, sounds.volume);
      const minutes = Math.max(next.minutesAway, 0);
      notifyIfHidden(minutes <= 1 ? t("Your next task starts now") : t("{n} minutes until your next task", { n: minutes }), t("Next: {title}, at {time}.", { title: next.title, time: clock(next.start) }), headsUp);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headsUp]);

  // A planned task's time has come: it starts by itself only while the student is using Boost.
  useEffect(() => {
    if (!due || !state?.due?.taskId || tried.current.has(due)) return;
    tried.current.add(due);
    const task = state.due;
    const present = Date.now() - lastActive() < PRESENT_MS;
    if (state.autoStart && present) {
      action.mutate(
        { kind: "auto-start", taskId: task.taskId! },
        {
          onSuccess: (after) => {
            if (after.current?.taskId === task.taskId) setStarted({ title: task.title });
          },
        },
      );
      return;
    }
    if (!sounds) return;
    void claimOnce(due).then((mine) => {
      if (!mine) return;
      playSound(sounds.notification, sounds.volume);
      notifyIfHidden(t("Time to start: {title}", { title: task.title }), t("Planned for {time}.", { time: clock(task.start) }), due);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due]);

  if (!state) return null;
  const close = (key: string) => setClosed((all) => new Set(all).add(key));
  const busy = action.isPending;
  const cards = [];

  // The Focus page says "started by itself" itself, with its own Pause.
  if (started && timer?.state === "running" && !onFocusPage) {
    cards.push(
      <section key="started" className="focus-alert" aria-labelledby="alert-started">
        <Icon name="play" />
        <div className="focus-alert__body">
          <h2 id="alert-started" className="focus-alert__title">
            {t("Started by itself: {title}", { title: started.title })}
          </h2>
          <p className="small muted">{t("It was planned for now. Pause it any time.")}</p>
          <div className="focus-alert__actions">
            <Button size="sm" variant="primary" onClick={() => (setStarted(null), navigate("/focus"))}>
              {t("Open focus")}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => action.mutate({ kind: "pause" }, { onSuccess: () => setStarted(null) })}>
              {t("Pause")}
            </Button>
            <button type="button" className="link-button strong" onClick={() => setStarted(null)}>
              {t("Got it")}
            </button>
          </div>
        </div>
      </section>,
    );
  }

  if (timeUp && timer && !onFocusPage && !closed.has(timeUp)) {
    cards.push(
      <section key="time-up" className="focus-alert focus-alert--attention" aria-labelledby="alert-time-up">
        <Icon name="clock" />
        <div className="focus-alert__body">
          <h2 id="alert-time-up" className="focus-alert__title">
            {t("Time's up: {title}", { title: timer.title })}
          </h2>
          <p className="small">{t("Add more time, or stop when you're ready.")}</p>
          <div className="focus-alert__actions">
            <Button size="sm" variant="primary" onClick={() => navigate("/focus")}>
              {t("Open focus")}
            </Button>
            {timer.canExtend && (
              <Button size="sm" disabled={busy} onClick={() => action.mutate({ kind: "extend", minutes: 5 })}>
                {t("+5 min")}
              </Button>
            )}
            <button type="button" className="link-button strong" onClick={() => close(timeUp)}>
              {t("Got it")}
            </button>
          </div>
        </div>
      </section>,
    );
  }

  if (headsUp && state.next && !onFocusPage) {
    const minutes = Math.max(state.next.minutesAway, 0);
    cards.push(
      <section key="heads-up" className="focus-alert" aria-labelledby="alert-heads-up">
        <Icon name="clock" />
        <div className="focus-alert__body">
          <h2 id="alert-heads-up" className="focus-alert__title">
            {minutes <= 1 ? t("Your next task starts now") : t("{n} minutes until your next task", { n: minutes })}
          </h2>
          <p className="small muted">{t("Next: {title}, at {time}.", { title: state.next.title, time: clock(state.next.start) })}</p>
          <div className="focus-alert__actions">
            <Link to="/focus" className="btn btn--secondary btn--sm">
              {t("Open focus")}
            </Link>
            <button type="button" className="link-button strong" disabled={busy} onClick={() => action.mutate({ kind: "dismiss-heads-up" })}>
              {t("Got it")}
            </button>
          </div>
        </div>
      </section>,
    );
  }

  if (due && state.due?.taskId && !busy && pathname !== "/break") {
    const task = state.due;
    cards.push(
      <section key="due" className="focus-alert focus-alert--start" aria-labelledby="alert-due">
        <Icon name="play" />
        <div className="focus-alert__body">
          <h2 id="alert-due" className="focus-alert__title">
            {t("Time to start: {title}", { title: task.title })}
          </h2>
          <p className="small muted">{t("Planned for {time}.", { time: clock(task.start) })}</p>
          <div className="focus-alert__actions">
            <Button size="sm" variant="primary" icon="play" onClick={() => action.mutate({ kind: "start", taskId: task.taskId }, { onSuccess: () => navigate("/focus") })}>
              {t("Start")}
            </Button>
            <Button size="sm" onClick={() => action.mutate({ kind: "not-now", taskId: task.taskId! })}>
              {t("Not now")}
            </Button>
          </div>
        </div>
      </section>,
    );
  }

  // The small Quick access window has no room for cards; the main window shows them.
  if (!cards.length || pathname === "/now") return null;
  return (
    <div className="focus-alerts" role="region" aria-label={t("Focus alerts")} aria-live="polite">
      {cards}
    </div>
  );
}
