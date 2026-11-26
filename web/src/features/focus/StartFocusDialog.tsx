import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Button, ChoiceGroup, Dialog, Notice, SelectField, TextField } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { useFocusAction } from "../../lib/focus";
import { duration } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { taskMinutes, useTasks, type Task } from "../../lib/tasks";

type Kind = "free" | "task";
const LENGTHS = [15, 25, 45, 60];
const FREE_MINUTES = 25;

const isOpen = (task: Task) => task.status === "todo" || task.status === "doing";

/**
 * Start a focus timer from anywhere: just a timer (no task needed, the name is optional), or a timer
 * on one of today's or the Anytime tasks. Then the full focus screen opens, as when starting from a task.
 * In the small quick access window the timer shows where it is, so that window stays.
 */
export function StartFocusDialog({ onClose, stay = false }: { onClose: () => void; stay?: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const action = useFocusAction();
  const today = useTasks("today");
  const anytime = useTasks("anytime");
  const tasks = [...(today.data ?? []), ...(anytime.data ?? [])].filter((task, i, all) => isOpen(task) && all.findIndex((x) => x.id === task.id) === i);

  const [kind, setKind] = useState<Kind>("free");
  const [name, setName] = useState("");
  const [taskId, setTaskId] = useState<string | null>(null);
  const [minutes, setMinutes] = useState<number | "other">(FREE_MINUTES);
  const [own, setOwn] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const task = kind === "task" ? (tasks.find((x) => x.id === taskId) ?? tasks[0] ?? null) : null;
  const taskLength = task ? (taskMinutes(task) ?? FREE_MINUTES) : null;
  const lengths = [...new Set([...LENGTHS, ...(taskLength && taskLength <= 480 ? [taskLength] : [])])].sort((a, b) => a - b);

  function pickTask(id: string) {
    setTaskId(id);
    const picked = tasks.find((x) => x.id === id);
    setMinutes(picked ? Math.min(taskMinutes(picked) ?? FREE_MINUTES, 480) : FREE_MINUTES);
  }

  // Tasks can arrive after "A task" is picked: then the first one is chosen, with its own length.
  useEffect(() => {
    if (kind === "task" && !taskId && tasks.length) pickTask(tasks[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, taskId, tasks.length]);

  function chooseKind(next: Kind) {
    setKind(next);
    setProblem(null);
    if (next === "task" && tasks.length) pickTask(taskId ?? tasks[0].id);
    else setMinutes(FREE_MINUTES);
  }

  function start() {
    const length = minutes === "other" ? Number(own) : minutes;
    if (!Number.isInteger(length) || length < 1 || length > 480) return setProblem(t("Type a number of minutes from 1 to {n}.", { n: 480 }));
    if (kind === "task" && !task) return setProblem(t("Pick a task, or choose Just a timer."));
    setProblem(null);
    action.mutate(kind === "task" ? { kind: "start", taskId: task!.id, minutes: length } : { kind: "start", title: name.trim() || t("Focus time"), minutes: length }, {
      onSuccess: () => {
        onClose();
        if (!stay) navigate("/focus");
      },
    });
  }

  const loading = kind === "task" && (today.isLoading || anytime.isLoading);
  return (
    <Dialog
      open
      title={t("Start a focus timer")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" icon="play" busy={action.isPending} disabled={loading || (kind === "task" && !task)} onClick={start}>
            {t("Start focus")}
          </Button>
        </>
      }
    >
      <div className="stack">
        <ChoiceGroup<Kind>
          legend={t("What is this timer for?")}
          name="focus-kind"
          value={kind}
          options={[
            { value: "free", label: t("Just a timer") },
            { value: "task", label: t("A task") },
          ]}
          onChange={chooseKind}
        />
        {kind === "free" ? (
          <TextField label={t("Name")} optional hint={t("No task needed. Leave it empty and it is called Focus time.")} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder={t("Focus time")} />
        ) : loading ? (
          <p className="small muted">{t("Getting your tasks")}</p>
        ) : tasks.length ? (
          <SelectField
            label={t("Task")}
            hint={t("Today's tasks and Anytime tasks. The time counts on the task.")}
            value={task?.id ?? ""}
            onChange={(e) => pickTask(e.target.value)}
            options={tasks.map((x) => ({ value: x.id, label: taskMinutes(x) ? `${x.title} · ${duration(taskMinutes(x)!)}` : x.title }))}
          />
        ) : (
          <Notice tone="info">{t("You have no open tasks for today or Anytime. Choose Just a timer, or add a task first.")}</Notice>
        )}
        {(kind === "free" || task) && (
          <ChoiceGroup<number | "other">
            legend={t("How long?")}
            name="focus-length"
            value={minutes}
            options={[...lengths.map((m) => ({ value: m, label: duration(m) })), { value: "other" as const, label: t("Other…") }]}
            onChange={(m) => (setMinutes(m), setProblem(null))}
          />
        )}
        {minutes === "other" && (kind === "free" || task) && (
          <div className="field">
            <label className="field__label" htmlFor="focus-own-minutes">
              {t("Your own number of minutes")}
            </label>
            <input id="focus-own-minutes" className="input" type="number" inputMode="numeric" min={1} max={480} value={own} onChange={(e) => setOwn(e.target.value)} autoFocus style={{ maxWidth: "9rem" }} />
          </div>
        )}
        {problem && <Notice tone="error">{problem}</Notice>}
        {action.isError && <Notice tone="error">{errorMessage(action.error)}</Notice>}
      </div>
    </Dialog>
  );
}
