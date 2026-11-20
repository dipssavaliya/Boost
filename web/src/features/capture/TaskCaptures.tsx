import { Link } from "react-router";
import { Icon, type IconName } from "../../components/ui";
import { useTaskCaptures, type Capture } from "../../lib/capture";
import { clock, dayShort } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { mmss } from "../../lib/voice";

const KIND_ICON: Record<Capture["kind"], IconName> = { text: "note", screenshot: "image", audio: "mic", video: "video" };

/** On a task's page: the captures added to it, each opening on its day in Context Anchor. */
export function TaskCaptures({ taskId }: { taskId: string }) {
  const t = useT();
  const captures = useTaskCaptures(taskId);
  const list = captures.data ?? [];
  const what = (c: Capture) => {
    if (c.note) return c.note;
    if (c.kind === "audio") return c.transcript ? `"${c.transcript}"` : t("Voice note · {time}", { time: mmss(c.durationSec ?? 0) });
    if (c.kind === "video") return t("Screen clip · {time}", { time: mmss(c.durationSec ?? 0) });
    return c.kind === "screenshot" ? t("Screenshot") : t("Note");
  };
  return (
    <section className="card stack-sm" aria-labelledby="task-captures">
      <h2 id="task-captures" className="card__title">
        {t("Captures for this task")}
      </h2>
      {captures.isError ? (
        <p className="small muted">{t("The captures couldn't be loaded. Please refresh the page.")}</p>
      ) : list.length === 0 ? (
        <p className="small muted">{t("None yet. Capture a thought while focusing on this task, then press Add to that task in Context Anchor.")}</p>
      ) : (
        <ul className="task-captures">
          {list.map((c) => (
            <li key={c.id}>
              <Icon name={KIND_ICON[c.kind]} size={18} />
              <div>
                <p className="task-captures__what">{what(c)}</p>
                <p className="small muted">
                  {dayShort(c.day)} · {clock(c.minute)} ·{" "}
                  <Link to={`/capture?day=${c.day}`} className="strong">
                    {t("Open the capture")}
                  </Link>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
