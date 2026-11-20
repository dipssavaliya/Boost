import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Button, Notice } from "../../components/ui";
import { Preview } from "../../components/ui/Preview";
import { api, errorMessage } from "../../lib/api";
import { duration } from "../../lib/format";
import { useT } from "../../lib/i18n";
import type { Difficulty, Step, Task } from "../../lib/tasks";

interface SuggestedStep {
  title: string;
  minutes: number | null;
  difficulty: Difficulty | null;
}

interface Breakdown {
  steps: SuggestedStep[];
  note: string | null;
  madeBy: "ai" | "rules";
}

const FEEL: Record<Difficulty, string> = { easy: "Easy", medium: "Medium", hard: "Hard" };

/** "Break it down with Boost": suggested steps the student can pick, edit, or turn down. */
export function StepSuggestions({ taskTitle, task, existing, onAdd }: { taskTitle: string; task: Task | null; existing: Step[]; onAdd: (steps: SuggestedStep[]) => Promise<void> }) {
  const t = useT();
  const [params] = useSearchParams();
  const [items, setItems] = useState<(SuggestedStep & { keep: boolean })[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [madeBy, setMadeBy] = useState<Breakdown["madeBy"]>("ai");
  const [note, setNote] = useState<string | null>(null);
  const autoRan = useRef(false);

  const ask = useMutation({
    mutationFn: () =>
      api<Breakdown>("/assist/breakdown", {
        method: "POST",
        body: { title: taskTitle, notes: task?.notes ?? null, existing: existing.map((s) => s.title) },
      }),
    onSuccess: (res) => {
      setItems(res.steps.map((s) => ({ ...s, keep: true })));
      setMadeBy(res.madeBy);
      setNote(res.note);
      setEditing(false);
    },
  });

  // Opened from "Break it down" on the Tasks page: ask straight away.
  useEffect(() => {
    if (!autoRan.current && params.get("breakdown") === "1" && taskTitle.trim() && existing.length === 0) {
      autoRan.current = true;
      ask.mutate();
    }
  }, [params, taskTitle, existing.length, ask]);

  const add = useMutation({
    mutationFn: async () => {
      const chosen = (items ?? []).filter((i) => i.keep && i.title.trim()).map(({ title, minutes, difficulty }) => ({ title: title.trim(), minutes, difficulty }));
      await onAdd(chosen);
      setItems(null);
    },
  });

  if (!items) {
    return (
      <>
        <Button size="sm" icon="sparkle" onClick={() => ask.mutate()} busy={ask.isPending} busyLabel={t("Thinking…")} disabled={!taskTitle.trim()}>
          {t("Break it down with Boost")}
        </Button>
        {ask.isError && <Notice tone="error">{errorMessage(ask.error)}</Notice>}
      </>
    );
  }

  const count = items.filter((i) => i.keep).length;
  return (
    <div style={{ flexBasis: "100%" }}>
      <Preview
        note={madeBy === "rules" ? t("Made with Boost's simple built-in steps. Turn on the AI helper in Settings for steps that fit this task.") : note}
        actions={
          <>
            <Button variant="primary" size="sm" disabled={!count} busy={add.isPending} busyLabel={t("Adding…")} onClick={() => add.mutate()}>
              {count === 1 ? t("Add 1 step") : t("Add {n} steps", { n: count })}
            </Button>
            <Button size="sm" onClick={() => setEditing((e) => !e)}>
              {editing ? t("Done editing") : t("Edit first")}
            </Button>
            <button type="button" className="link-button" onClick={() => setItems(null)}>
              {t("No thanks")}
            </button>
          </>
        }
      >
        <p className="small muted">{t("Untick anything you don't want.")}</p>
        <ul className="suggest-list">
          {items.map((item, i) => (
            <li key={i}>
              <input
                type="checkbox"
                checked={item.keep}
                aria-label={t("Keep: {title}", { title: item.title })}
                onChange={() => setItems(items.map((x, j) => (j === i ? { ...x, keep: !x.keep } : x)))}
              />
              {editing ? (
                <span className="suggest-edit">
                  <label className="visually-hidden" htmlFor={`sug-${i}`}>
                    {t("Step {n}", { n: i + 1 })}
                  </label>
                  <input id={`sug-${i}`} className="input input--sm" value={item.title} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
                  <label className="visually-hidden" htmlFor={`sug-min-${i}`}>
                    {t("Minutes for step {n}", { n: i + 1 })}
                  </label>
                  <input
                    id={`sug-min-${i}`}
                    className="input input--sm"
                    type="number"
                    min={1}
                    style={{ width: "5.5rem" }}
                    value={item.minutes ?? ""}
                    onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, minutes: e.target.value ? Number(e.target.value) : null } : x)))}
                  />
                </span>
              ) : (
                <span>
                  {item.title}
                  <span className="small muted">
                    {" · "}
                    {[item.minutes ? duration(item.minutes) : null, item.difficulty ? t(FEEL[item.difficulty]) : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
              )}
            </li>
          ))}
        </ul>
        {add.isError && <Notice tone="error">{errorMessage(add.error)}</Notice>}
      </Preview>
    </div>
  );
}
