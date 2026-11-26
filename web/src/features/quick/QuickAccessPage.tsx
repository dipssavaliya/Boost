import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Button, Icon } from "../../components/ui";
import { BrandMark } from "../../components/layout/AppShell";
import { SignOutButton } from "../../components/layout/SignOutButton";
import { useCapture } from "../capture/CaptureOverlay";
import { KEY_LABEL } from "../../lib/capture";
import { clock, minutesNow } from "../../lib/format";
import { minutesLeft, secondsLeft, totalSeconds, useFocus, useFocusAction, useNow } from "../../lib/focus";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import { usePlan } from "../../lib/tasks";
import { ClashDialog, clashFor, useAddTime, type Clash } from "../focus/AddTime";
import { StartFocusDialog } from "../focus/StartFocusDialog";
import { PAUSE_KEY_LABEL, usePauseKey } from "./usePauseKey";

/** Opens the small quick access window: what's now, the timer, and capture. */
export function openQuickAccess() {
  const w = window.open("/now", "boost-now", "popup,width=380,height=620");
  w?.focus();
  return Boolean(w);
}

/**
 * The same three things on every surface: what's now, the timer, and capture.
 * Small enough to sit beside other apps in its own window, or as an app shortcut on a phone.
 */
export function QuickAccessPage() {
  const t = useT();
  const { preferences } = usePreferences();
  const capture = useCapture();
  const focus = useFocus();
  const action = useFocusAction();
  const [clash, setClash] = useState<Clash | null>(null);
  const [starting, setStarting] = useState(false);
  const { add } = useAddTime();
  const plan = usePlan("today");
  const current = focus.data?.current && focus.data.current.state !== "finished" ? focus.data.current : null;
  const now = useNow(Boolean(current));
  const nowMinute = minutesNow(new Date(now));
  usePauseKey();

  useEffect(() => {
    document.title = `${t("Quick access")} · Boost`;
  }, [t]);

  const upcoming = (plan.data?.blocks ?? []).filter((b) => (b.kind === "task" || b.kind === "event") && b.end > nowMinute && (b.task?.status ?? "todo") !== "done");
  const next = upcoming.filter((b) => b.task?.id !== current?.taskId).slice(0, 3);
  const left = current ? minutesLeft(current, now) : 0;
  const done = current ? Math.min(100, Math.max(0, 100 - (secondsLeft(current, now) / Math.max(1, totalSeconds(current))) * 100)) : 0;
  const nextUp = focus.data?.next;

  return (
    <main className="quick" aria-labelledby="quick-title">
      <header className="quick__head">
        <BrandMark />
        <h1 id="quick-title" className="h3">
          {t("Quick access")}
        </h1>
        <SignOutButton look="link" className="quick__signout" />
      </header>

      {current ? (
        <section className="quick__now" aria-label={t("Now")}>
          <p className="eyebrow">{current.state === "paused" ? t("PAUSED · {n} MIN LEFT", { n: left }) : t("NOW · {n} MIN LEFT", { n: left })}</p>
          <p className="strong quick__title">{current.title}</p>
          {current.stepCount > 0 && <p className="small">{t("Step {n} of {total}", { n: current.stepIndex + 1, total: current.stepCount })}</p>}
          <span className="quick__bar" aria-hidden="true">
            <span style={{ width: `${done}%` }} />
          </span>
          <div className="quick__buttons">
            {current.state === "paused" ? (
              <Button variant="primary" icon="play" busy={action.isPending} onClick={() => action.mutate({ kind: "resume" })}>
                {t("Resume")}
              </Button>
            ) : (
              <Button variant="primary" icon="pause" busy={action.isPending} onClick={() => action.mutate({ kind: "pause" })}>
                {t("Pause")}
              </Button>
            )}
            {current.canExtend && (
              <Button
                disabled={action.isPending}
                onClick={() => {
                  const found = focus.data ? clashFor(focus.data, current, 5) : null;
                  if (found) setClash(found);
                  else action.mutate({ kind: "extend", minutes: 5 });
                }}
              >
                {t("+5 min")}
              </Button>
            )}
            <ClashDialog
              clash={clash}
              busy={action.isPending}
              onAdd={(minutes, moveNext) => {
                setClash(null);
                void add(minutes, moveNext).catch(() => undefined);
              }}
              onClose={() => setClash(null)}
            />
          </div>
        </section>
      ) : nextUp ? (
        <section className="quick__now quick__now--next" aria-label={t("Next")}>
          <p className="eyebrow">{t("NEXT · {time}", { time: clock(nextUp.start) })}</p>
          <p className="strong quick__title">{nextUp.title}</p>
          {nextUp.taskId && (
            <Button variant="primary" icon="play" busy={action.isPending} onClick={() => action.mutate({ kind: "start", taskId: nextUp.taskId })}>
              {t("Start now")}
            </Button>
          )}
        </section>
      ) : (
        <section className="quick__now quick__now--next">
          <p className="strong">{t("Nothing is running")}</p>
          <p className="small muted">{t("Pick something from today's plan, or start a simple timer.")}</p>
          <Button icon="play" onClick={() => setStarting(true)}>
            {t("Start a focus timer")}
          </Button>
          {starting && <StartFocusDialog stay onClose={() => setStarting(false)} />}
        </section>
      )}

      <ul className="quick__keys">
        <li>
          <button type="button" className="quick__key" onClick={() => capture.open()}>
            <span>
              <Icon name="capture" size={20} /> {t("Capture a thought")}
            </span>
            <kbd>{t(KEY_LABEL[preferences.captureKey])}</kbd>
          </button>
        </li>
        {current && (
          <li>
            <button type="button" className="quick__key" onClick={() => action.mutate({ kind: current.state === "paused" ? "resume" : "pause" })}>
              <span>
                <Icon name={current.state === "paused" ? "play" : "pause"} size={20} /> {current.state === "paused" ? t("Resume timer") : t("Pause timer")}
              </span>
              <kbd>{t(PAUSE_KEY_LABEL)}</kbd>
            </button>
          </li>
        )}
      </ul>

      <section aria-labelledby="quick-today">
        <h2 id="quick-today" className="eyebrow">
          {upcoming.length ? t("Today · {n} left", { n: upcoming.length }) : t("Today")}
        </h2>
        {next.length ? (
          <ul className="quick__list">
            {next.map((b) => (
              <li key={b.key}>
                <span>{b.task?.title ?? b.event?.title ?? b.label}</span>
                <span className="small muted">{b.start <= nowMinute ? t("now") : clock(b.start)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">{t("Nothing else is planned right now.")}</p>
        )}
      </section>

      <Link to="/today" target="boost-main" className="btn btn--secondary btn--block quick__open">
        {t("Open Boost")}
      </Link>
    </main>
  );
}
