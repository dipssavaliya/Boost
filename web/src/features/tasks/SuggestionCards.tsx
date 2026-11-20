import { useState } from "react";
import { Button, StatusNote, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { dayShort, duration, weekdayName } from "../../lib/format";
import { useT, type Translate } from "../../lib/i18n";
import { useSuggestionAnswer, useSuggestions, type Answer, type Suggestion } from "../../lib/suggestions";
import { listName, useLists, type Task, type TaskList } from "../../lib/tasks";

const FEEL: Record<string, string> = { easy: "Feels easy", medium: "Feels medium", hard: "Feels hard" };

interface Done {
  id: string;
  text: string;
}

/** What to say once an idea is added: where it went, in plain words. */
function addedText(t: Translate, s: Suggestion, task: Task | null, lists: TaskList[] | undefined, today: string): string {
  if (s.kind === "boost") {
    const list = listName(lists, task?.listId ?? s.listId);
    return list ? t('Added to your {list} list: "{title}".', { list: t(list), title: task?.title ?? s.title }) : t('Added to your Inbox: "{title}".', { title: s.title });
  }
  const who = s.fromName ?? t("Your mentor");
  if (task?.day && task.day > today) return t("Added to Upcoming for {day}. {name} can see that you added it.", { day: weekdayName(task.day), name: who });
  if (task?.day === today) return t("Added to Today. {name} can see that you added it.", { name: who });
  return t("Added to your Inbox. {name} can see that you added it.", { name: who });
}

function MentorCard({ s, onAnswer, busy }: { s: Suggestion; onAnswer: (action: "add" | "not-now") => void; busy: boolean }) {
  const t = useT();
  return (
    <section className="card suggestion" aria-label={t("Suggestion from {name}", { name: s.fromName ?? t("your mentor") })}>
      <div className="suggestion__body">
        <p className="eyebrow suggestion__from">{t("Suggested by {name} (mentor)", { name: s.fromName ?? t("your mentor") })}</p>
        <p className="strong">{s.title}</p>
        {s.detail && <p className="small">{s.detail}</p>}
        <p className="small muted">
          {[s.day ? dayShort(s.day) : null, s.minutes ? duration(s.minutes) : null].filter(Boolean).join(" · ")}
          {s.day || s.minutes ? " · " : ""}
          {t("It only joins your tasks if you add it.")}
        </p>
      </div>
      <div className="suggestion__actions">
        <Button className="btn--accent-outline" disabled={busy} onClick={() => onAnswer("add")}>
          {t("Add to my tasks")}
        </Button>
        <button type="button" className="link-button strong" disabled={busy} onClick={() => onAnswer("not-now")}>
          {t("Not now")}
        </button>
      </div>
    </section>
  );
}

function BoostCard({ s, lists, onAnswer, busy }: { s: Suggestion; lists: TaskList[] | undefined; onAnswer: (action: "add" | "not-now") => void; busy: boolean }) {
  const t = useT();
  const list = listName(lists, s.listId);
  return (
    <section className="card suggestion suggestion--boost" aria-label={t("Suggested by Boost")}>
      <div className="suggestion__body">
        <p className="eyebrow suggestion__from suggestion__from--boost">
          {list ? t("Suggested by Boost for your {list} list", { list: t(list) }) : t("Suggested by Boost")} · {t("not saved yet")}
        </p>
        <p className="strong">{s.title}</p>
        <p className="small muted">{[s.minutes ? duration(s.minutes) : null, s.difficulty ? t(FEEL[s.difficulty]) : null, s.reason].filter(Boolean).join(" · ")}</p>
      </div>
      <div className="suggestion__actions">
        <Button className="btn--accent-outline" disabled={busy} onClick={() => onAnswer("add")}>
          {t("Add")}
        </Button>
        <button type="button" className="link-button strong" disabled={busy} onClick={() => onAnswer("not-now")}>
          {t("No thanks")}
        </button>
      </div>
    </section>
  );
}

/**
 * Ideas from a mentor or from Boost, above the list. Nothing is added unless the student chooses,
 * and each answer can be undone.
 */
export function SuggestionCards({ include, today }: { include: string | null; today: string }) {
  const t = useT();
  const toast = useToast();
  const { data: lists } = useLists();
  const suggestions = useSuggestions(include);
  const answer = useSuggestionAnswer();
  const [done, setDone] = useState<Done[]>([]);

  async function reply(s: Suggestion, action: "add" | "not-now") {
    try {
      const res: Answer = await answer.mutateAsync({ id: s.id, action });
      const text =
        action === "add"
          ? addedText(t, s, res.task, lists, today)
          : s.kind === "mentor"
            ? t("Not now. {name} is not told, and you can find it in Notifications.", { name: s.fromName ?? t("Your mentor") })
            : t("Boost will not suggest this again.");
      setDone((d) => [...d.filter((x) => x.id !== s.id), { id: s.id, text }]);
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function undo(id: string) {
    try {
      await answer.mutateAsync({ id, action: "undo" });
      setDone((d) => d.filter((x) => x.id !== id));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  const open = (suggestions.data ?? []).filter((s) => s.status === "open" || s.id === include);
  if (!open.length && !done.length) return null;
  return (
    <div className="stack-sm" aria-live="polite">
      {done.map((d) => (
        <StatusNote key={d.id} onUndo={() => undo(d.id)} busy={answer.isPending}>
          {d.text}
        </StatusNote>
      ))}
      {open
        .filter((s) => !done.some((d) => d.id === s.id))
        .map((s) =>
          s.kind === "mentor" ? (
            <MentorCard key={s.id} s={s} busy={answer.isPending} onAnswer={(a) => reply(s, a)} />
          ) : (
            <BoostCard key={s.id} s={s} lists={lists} busy={answer.isPending} onAnswer={(a) => reply(s, a)} />
          ),
        )}
    </div>
  );
}
