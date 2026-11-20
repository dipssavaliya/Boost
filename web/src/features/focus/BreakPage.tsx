import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Button, Icon, LoadingState, Notice } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { breakSecondsLeft, countdown, useFocus, useFocusAction, useNow } from "../../lib/focus";
import { clock, duration } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { claimOnce } from "../../lib/alerts";
import { useSession } from "../../lib/session";
import { playSound } from "../../lib/sounds";
import { FloatingWidget } from "./FloatingTimer";
import { FocusSettingsDialog } from "./FocusSettingsDialog";

const IDEAS = [
  { key: "stretch", label: "Stand up and stretch" },
  { key: "water", label: "Drink some water" },
  { key: "eyes", label: "Look away from the screen" },
] as const;

/** The 3–5 minute break between tasks: a calm countdown and what's next. */
export function BreakPage() {
  const t = useT();
  const navigate = useNavigate();
  const { profile } = useSession();
  const focus = useFocus();
  const action = useFocusAction();
  const now = useNow();
  const [done, setDone] = useState<Set<string>>(new Set());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const ended = useRef(false);
  const rest = focus.data?.rest ?? null;
  const left = rest ? breakSecondsLeft(rest, now) : 0;
  // A quiet break someone chose (from Wellbeing), not the short break after finishing a task.
  const quiet = Boolean(rest && !rest.finishedTitle);

  useEffect(() => {
    document.title = `${rest ? countdown(Math.max(0, left)) + " · " : ""}${t("Break")} · Boost`;
  }, [rest, left, t]);

  // When the break ends, the server ends it. The next task starts by itself only from here, right
  // as the break ends, and only if that's on. A break left open past its time disappears by itself.
  useEffect(() => {
    if (!rest || left > 0 || ended.current) return;
    ended.current = true;
    if (profile) {
      const sounds = profile.sounds;
      void claimOnce(`break-${rest.startedAt}`).then((mine) => mine && playSound(sounds.timerEnd, sounds.volume));
    }
    if (profile?.focus.autoNext && rest.next?.taskId && rest.finishedTitle) {
      action.mutate({ kind: "break/end", startNext: true }, { onSuccess: (s) => navigate(s.current ? "/focus" : "/today", { replace: true }) });
    }
  }, [rest, left, profile, action, navigate]);

  useEffect(() => {
    if (focus.data && !focus.data.rest && !action.isPending) navigate(focus.data.current ? "/focus" : "/today", { replace: true });
  }, [focus.data, action.isPending, navigate]);

  if (focus.isPending || !rest) return <LoadingState label={t("Opening your break")} />;
  const total = rest.minutes * 60;
  const share = Math.min(1, Math.max(0, (total - left) / total));
  const next = rest.next;

  async function idea(key: string) {
    setDone((d) => new Set(d).add(key));
    if (key === "water") {
      try {
        await api("/today/body/water/log", { method: "POST" });
      } catch {
        /* the break still works */
      }
    }
  }

  return (
    <div className="stack break-page">
      <section className="card break-card stack" aria-labelledby="page-title">
        {quiet ? (
          <p className="small muted">{t("Take your time. Anything you were timing is paused until you come back.")}</p>
        ) : (
          <p className="small tone-done strong">
            <Icon name="check" size={18} /> {t("Finished: {title}", { title: rest.finishedTitle })}
          </p>
        )}
        <h1 id="page-title" tabIndex={-1}>
          {quiet ? t("Quiet break") : t("Short break before the next task")}
        </h1>
        <div className="break-count">
          <span className="break-count__time" role="timer">
            {left > 0 ? countdown(left) : t("Break over")}
          </span>
          <span className="muted">{t("left of a {n}-minute break", { n: rest.minutes })}</span>
        </div>
        <div className="break-bar" aria-hidden="true">
          <span style={{ width: `${share * 100}%` }} />
        </div>
        <div className="break-ideas" role="group" aria-label={t("Ideas for the break")}>
          {IDEAS.map((i) => (
            <button key={i.key} type="button" className="break-idea" aria-pressed={done.has(i.key)} onClick={() => idea(i.key)}>
              {done.has(i.key) && <Icon name="check" size={18} />}
              {t(i.label)}
            </button>
          ))}
        </div>
        {next ? (
          <div className="break-next">
            <p className="eyebrow">{t("NEXT · STARTS AT {time}", { time: clock(next.start) })}</p>
            <p className="card__title">{next.title}</p>
            <p className="small muted">
              {[next.listName ? t(next.listName) : null, duration(next.minutes), next.stepCount ? t(next.stepCount === 1 ? "{n} step" : "{n} steps", { n: next.stepCount }) : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
        ) : (
          <p className="muted">{t("Nothing else is planned right now.")}</p>
        )}
        {action.isError && <Notice tone="error">{errorMessage(action.error)}</Notice>}
        {action.data?.change?.message && <Notice tone="info">{t(action.data.change.message)}</Notice>}
        <div className="row">
          {quiet ? (
            <Button variant="primary" disabled={action.isPending} onClick={() => action.mutate({ kind: "break/end" }, { onSuccess: (s) => navigate(s.current ? "/focus" : "/today") })}>
              {t("End the break")}
            </Button>
          ) : next?.taskId ? (
            <Button variant="primary" icon="play" disabled={action.isPending} onClick={() => action.mutate({ kind: "break/start-now" }, { onSuccess: () => navigate("/focus") })}>
              {t("Start now")}
            </Button>
          ) : (
            <Button variant="primary" disabled={action.isPending} onClick={() => action.mutate({ kind: "break/end" }, { onSuccess: () => navigate("/today") })}>
              {t("Back to Today")}
            </Button>
          )}
          <Button disabled={action.isPending} onClick={() => action.mutate({ kind: "break/more", minutes: 5 })}>
            {t("I need 5 more minutes")}
          </Button>
          {!quiet && next?.taskId && !next.fixed && (
            <Button disabled={action.isPending} onClick={() => action.mutate({ kind: "break/move-next" })}>
              {t("Move it later")}
            </Button>
          )}
        </div>
        <p className="small muted">
          {quiet
            ? t("When the break ends, Boost waits for you.")
            : profile?.focus.autoNext
              ? t("If you do nothing, the next task starts when the break ends.")
              : t("When the break ends, Boost waits for you to press Start.")}{" "}
          {!quiet && (
            <button type="button" className="link-button" onClick={() => setSettingsOpen(true)}>
              {t("Change this")}
            </button>
          )}
        </p>
        <FocusSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      </section>
      <section className="break-float" aria-labelledby="float-title">
        <p id="float-title">
          <strong>{t("Floating timer")}</strong> <span className="muted small">· {t("in Chrome and Edge it can stay above your other windows")}</span>
        </p>
        <div className="float-preview">
          <FloatingWidget />
        </div>
      </section>
    </div>
  );
}
