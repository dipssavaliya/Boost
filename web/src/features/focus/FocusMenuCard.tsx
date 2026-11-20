import { Link } from "react-router";
import { useT } from "../../lib/i18n";
import { timeLabel, useCurrentFocus, useNow } from "../../lib/focus";

/** While a focus timer runs, the menu shows it on every screen, so it's never lost. */
export function FocusMenuCard() {
  const t = useT();
  const focus = useCurrentFocus();
  const session = focus.data;
  const now = useNow(session?.state === "running");
  if (!session || session.state === "finished" || session.state === "aside") return null;
  const time = timeLabel(t, session, now);
  const step = session.stepCount ? t("Step {n} of {total}", { n: session.stepIndex + 1, total: session.stepCount }) : null;
  return (
    <Link to="/focus" className="menu-focus" aria-label={t("Focus timer: {title}, {time}", { title: session.title, time })}>
      <span className="menu-focus__label">{session.state === "paused" ? t("FOCUS TIMER · PAUSED") : t("FOCUS TIMER")}</span>
      <span className="strong">{session.title}</span>
      <span className="small">{[time, step].filter(Boolean).join(" · ")}</span>
    </Link>
  );
}
