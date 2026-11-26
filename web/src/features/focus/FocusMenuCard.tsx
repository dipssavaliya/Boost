import { useRef, useState } from "react";
import { Link } from "react-router";
import { Icon } from "../../components/ui";
import { useT } from "../../lib/i18n";
import { timeLabel, useCurrentFocus, useNow } from "../../lib/focus";
import { StartFocusDialog } from "./StartFocusDialog";

/**
 * The focus timer's place in the menu, on every screen: the running timer, so it's never lost, or a
 * button to start one (on a task or just a timer) when nothing is running.
 */
export function FocusMenuCard() {
  const t = useT();
  const focus = useCurrentFocus();
  const session = focus.data;
  const now = useNow(session?.state === "running");
  const [starting, setStarting] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (focus.isPending) return null;
  if (!session || session.state === "finished" || session.state === "aside") {
    return (
      <>
        <button ref={button} type="button" className="menu-focus-start" data-tour="focus" onClick={() => setStarting(true)}>
          <Icon name="timer" size={20} />
          {t("Start a focus timer")}
        </button>
        {starting && (
          <StartFocusDialog
            onClose={() => {
              setStarting(false);
              window.setTimeout(() => button.current?.focus(), 0);
            }}
          />
        )}
      </>
    );
  }
  const time = timeLabel(t, session, now);
  const step = session.stepCount ? t("Step {n} of {total}", { n: session.stepIndex + 1, total: session.stepCount }) : null;
  return (
    <Link to="/focus" className="menu-focus" data-tour="focus" aria-label={t("Focus timer: {title}, {time}", { title: session.title, time })}>
      <span className="menu-focus__label">{session.state === "paused" ? t("FOCUS TIMER · PAUSED") : t("FOCUS TIMER")}</span>
      <span className="strong">{session.title}</span>
      <span className="small">{[time, step].filter(Boolean).join(" · ")}</span>
    </Link>
  );
}
