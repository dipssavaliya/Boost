import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useReorder } from "../../components/tasks/useReorder";
import { Button, Dialog, ErrorState, Icon, IconButton, LinkButton, LoadingState, Notice, StatusNote, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { addDays, clock, dayLong, dayShort, duration, fromLocalInput, fromTimeInput, isPast, toLocalInput, toTimeInput, zoneMinute } from "../../lib/format";
import { useT, type Translate } from "../../lib/i18n";
import {
  REPEAT_LABEL,
  taskMinutes,
  useLists,
  useStepMutations,
  useSummary,
  useTask,
  useTaskMutations,
  type Difficulty,
  type Priority,
  type Repeat,
  type Step,
  type Task,
  type When,
} from "../../lib/tasks";
import { TaskCaptures } from "../capture/TaskCaptures";
import { StepSuggestions } from "./StepSuggestions";
import { ColourIconPicker, deadlineText, MinutesField, PickerField, ReminderChips, Segmented, TagEditor } from "./TaskFields";

const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: "Easy", medium: "Medium", hard: "Hard" };

type Draft = Pick<
  Task,
  "title" | "notes" | "listId" | "when" | "day" | "startMinute" | "minutes" | "priority" | "difficulty" | "tags" | "colour" | "icon" | "repeat" | "deadline" | "reminders" | "emailReminders"
>;

function emptyDraft(title = "", listId: string | null = null): Draft {
  return {
    title,
    notes: "",
    listId,
    when: "inbox",
    day: null,
    startMinute: null,
    minutes: null,
    priority: "medium",
    difficulty: null,
    tags: [],
    colour: null,
    icon: null,
    repeat: { rule: "none", weekdays: [] },
    deadline: null,
    reminders: [],
    emailReminders: false,
  };
}

function fromTask(task: Task): Draft {
  const { title, notes, listId, when, day, startMinute, minutes, priority, difficulty, tags, colour, icon, repeat, deadline, reminders, emailReminders } = task;
  return { title, notes, listId, when, day, startMinute, minutes, priority, difficulty, tags, colour, icon, repeat, deadline, reminders, emailReminders };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields the person changed, compared with the copy of the task they started from. */
function changedFields(draft: Draft, base: Draft): Partial<Draft> {
  return Object.fromEntries(Object.entries(draft).filter(([k, v]) => !same(v, base[k as keyof Draft]))) as Partial<Draft>;
}

/**
 * A newer copy of the task arrived (moved on the calendar, changed in another tab, or placed by Boost).
 * Fields the person hasn't touched take the new values; the ones they are changing stay as they are.
 */
function mergeDraft(draft: Draft, oldBase: Draft, fresh: Draft): Draft {
  return { ...fresh, ...changedFields(draft, oldBase) };
}

/** "Made from your routine. Added to tomorrow, Friday, October 23 at 9:00." */
function madeText(t: Translate, kind: string, task: Task, today: string): string {
  const what = kind === "routine" ? t("Made from your routine.") : t("Made from your template.");
  if (!task.day) return what;
  const day = task.day === addDays(today, 1) ? t("tomorrow, {day}", { day: dayLong(task.day) }) : task.day === today ? t("today") : dayLong(task.day);
  const where = task.startMinute != null ? t("Added to {day} at {time}.", { day, time: clock(task.startMinute) }) : t("Added to {day}.", { day });
  return `${what} ${where}`;
}

/** Steps saved straight away on an existing task; kept in the draft for a new one. */
function StepsSection({ task, draftSteps, setDraftSteps, taskTitle }: { task: Task | null; draftSteps: Step[]; setDraftSteps: (s: Step[]) => void; taskTitle: string }) {
  const t = useT();
  const mutations = useStepMutations(task?.id ?? "");
  const toast = useToast();
  const steps = task ? task.steps : draftSteps;
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty | "">("");
  const [adding, setAdding] = useState(false);
  const reorder = useReorder(steps, (ids) => {
    if (task) mutations.order.mutate(ids);
    else setDraftSteps(ids.map((id) => draftSteps.find((s) => s.id === id)!));
  });

  const done = steps.filter((s) => s.done).length;
  const total = steps.reduce((sum, s) => sum + (s.minutes ?? 0), 0);
  // Once a task has started, the first step not ticked is the one to do now.
  const currentId = task && task.status !== "done" ? steps.find((s) => !s.done)?.id : undefined;
  const showCurrent = Boolean(currentId && done > 0);

  // The step boxes sit inside the task's own form, so they are a group, not a second form:
  // Enter in them adds the step and never sends the task form.
  function onStepKey(e: KeyboardEvent) {
    if (e.key !== "Enter" || (e.target as HTMLElement).tagName !== "INPUT") return;
    e.preventDefault();
    void add();
  }

  async function add() {
    const clean = title.trim();
    if (!clean) return;
    const step = { title: clean, minutes: minutes ? Number(minutes) : null, difficulty: difficulty || null };
    if (task) {
      try {
        await mutations.add.mutateAsync([step]);
      } catch (err) {
        toast(errorMessage(err), "error");
        return;
      }
    } else {
      setDraftSteps([...draftSteps, { id: `new-${Date.now()}`, done: false, ...step }]);
    }
    setTitle("");
    setMinutes("");
    setDifficulty("");
  }

  function toggle(step: Step) {
    if (task) mutations.change.mutate({ id: step.id, done: !step.done });
    else setDraftSteps(draftSteps.map((s) => (s.id === step.id ? { ...s, done: !s.done } : s)));
  }

  function remove(step: Step) {
    if (task) mutations.remove.mutate(step.id);
    else setDraftSteps(draftSteps.filter((s) => s.id !== step.id));
  }

  async function addMany(items: { title: string; minutes: number | null; difficulty: Difficulty | null }[]) {
    if (task) await mutations.add.mutateAsync(items);
    else setDraftSteps([...draftSteps, ...items.map((s, i) => ({ id: `new-${Date.now()}-${i}`, done: false, ...s }))]);
  }

  return (
    <section className="card stack" aria-labelledby="steps-title">
      <div className="row row--between">
        <h2 id="steps-title" className="card__title">
          {t("Steps")}
        </h2>
        {steps.length > 0 && (
          <p className="small muted">
            {t("{done} of {n} done", { done, n: steps.length })}
            {total ? ` · ${t("about {time} in total", { time: duration(total) })}` : ""}
          </p>
        )}
      </div>
      {steps.length === 0 && <p className="muted">{t("Small steps make a big task easier to start.")}</p>}
      <ol className="step-list">
        {steps.map((step) => {
          const current = showCurrent && step.id === currentId;
          return (
            <li key={step.id} className={`step-row${step.done ? " is-done" : ""}${current ? " is-current" : ""}`} {...reorder.rowProps(step.id)}>
              <button type="button" className="drag-handle" {...reorder.handleProps(step.id, step.title)}>
                <Icon name="drag" size={16} />
              </button>
              <input type="checkbox" className="task-row__check" checked={step.done} onChange={() => toggle(step)} aria-label={step.done ? t("Done: {title}", { title: step.title }) : t("Mark done: {title}", { title: step.title })} />
              <span className="step-row__title">
                {current && <span className="visually-hidden">{t("Now:")} </span>}
                {step.title}
              </span>
              <span className="small muted step-row__meta">{[step.minutes ? duration(step.minutes) : null, step.difficulty ? t(DIFFICULTY_LABEL[step.difficulty]) : null].filter(Boolean).join(" · ")}</span>
              {current && task ? (
                <LinkButton to={`/focus?task=${task.id}`} size="sm" icon="play" className="step-row__play" aria-label={t("Start focus on this step")}>
                  <span className="visually-hidden">{t("Start focus")}</span>
                </LinkButton>
              ) : null}
              <IconButton icon="close" className="step-row__remove" label={t("Remove step: {title}", { title: step.title })} onClick={() => remove(step)} />
            </li>
          );
        })}
      </ol>
      {adding ? (
        <div className="step-add" role="group" aria-label={t("New step")} onKeyDown={onStepKey}>
          <div className="field" style={{ flex: "1 1 14rem" }}>
            <label className="field__label" htmlFor="step-title">
              {t("New step")}
            </label>
            <input id="step-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={200} />
          </div>
          <div className="field" style={{ width: "7rem" }}>
            <label className="field__label" htmlFor="step-min">
              {t("Minutes")}
            </label>
            <input id="step-min" className="input" type="number" min={1} max={480} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </div>
          <div className="field" style={{ width: "9rem" }}>
            <label className="field__label" htmlFor="step-diff">
              {t("Feels")}
            </label>
            <select id="step-diff" className="input input--select" value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty | "")}>
              <option value="">{t("Not sure")}</option>
              <option value="easy">{t("Easy")}</option>
              <option value="medium">{t("Medium")}</option>
              <option value="hard">{t("Hard")}</option>
            </select>
          </div>
          <div className="row">
            <Button variant="primary" size="sm" onClick={() => void add()}>
              {t("Add step")}
            </Button>
            <Button size="sm" variant="quiet" onClick={() => setAdding(false)}>
              {t("Done adding")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="row">
          <Button size="sm" onClick={() => setAdding(true)}>
            + {t("Add a step")}
          </Button>
          <StepSuggestions taskTitle={taskTitle} task={task} existing={steps} onAdd={addMany} />
        </div>
      )}
    </section>
  );
}

export function TaskDetailsPage() {
  const t = useT();
  const { id } = useParams();
  const creating = !id || id === "new";
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: summary } = useSummary();
  const { data: lists } = useLists();
  const taskQuery = useTask(creating ? undefined : id);
  const { create, change, remove } = useTaskMutations();
  const today = summary?.today ?? "";
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(params.get("title") ?? "", params.get("list")));
  const [draftSteps, setDraftSteps] = useState<Step[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const task = creating ? null : (taskQuery.data ?? null);
  // Set when this task was just made from a template or routine.
  const made = params.get("made");

  // The copy of the task the form started from. Saving sends only what changed since then, so a time
  // set on the calendar is never undone by saving an older copy.
  const [base, setBase] = useState<Draft | null>(null);
  const baseRef = useRef<{ id: string; draft: Draft } | null>(null);

  useEffect(() => {
    if (!task) return;
    const fresh = fromTask(task);
    const before = baseRef.current;
    if (before && before.id === task.id && same(before.draft, fresh)) return;
    setDraft((d) => (before && before.id === task.id ? mergeDraft(d, before.draft, fresh) : fresh));
    baseRef.current = { id: task.id, draft: fresh };
    setBase(fresh);
    // Runs when another task is opened, or when a newer copy of this one arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, task?.updatedAt]);

  useEffect(() => {
    document.title = `${creating ? t("New task") : (task?.title ?? t("Task"))} · Boost`;
  }, [creating, task?.title, t]);

  const update = (changes: Partial<Draft>) => setDraft((d) => ({ ...d, ...changes }));
  const dirty = useMemo(() => (task && base ? !same(base, draft) : true), [task, base, draft]);

  function setWhen(when: When) {
    if (when === "inbox") return update({ when: "inbox", day: null, startMinute: null });
    if (when === "timed") return update({ when, day: draft.day ?? today, startMinute: draft.startMinute ?? 9 * 60 });
    if (when === "allDay") return update({ when, day: draft.day ?? today, startMinute: null });
    return update({ when, startMinute: null });
  }

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    if (!draft.title.trim()) return setError(t("Please write what the task is."));
    // A time that has already gone by can't be picked. A task that was earlier today keeps its time when
    // only something else (its name, notes, steps) is changed.
    const timeChanged = creating || !base || draft.when !== base.when || draft.day !== base.day || draft.startMinute !== base.startMinute;
    if (timeChanged && draft.when === "timed" && draft.day && draft.startMinute != null && isPast(draft.day, draft.startMinute)) {
      return setError(t("That time has already passed. Pick a later time."));
    }
    // An all-day or Anytime task on a day that has gone by would drop out of Today and Upcoming.
    if (timeChanged && draft.when !== "inbox" && draft.day && today && draft.day < today) {
      return setError(t("That day has already passed. Pick today or a later day."));
    }
    try {
      if (creating) {
        const created = await create.mutateAsync({ ...draft, notes: draft.notes || null, steps: draftSteps.map(({ title, minutes, difficulty }) => ({ title, minutes, difficulty })) });
        toast(t("Task added"));
        navigate(`/tasks/${created.id}`, { replace: true });
      } else if (task) {
        const changes = changedFields(draft, base ?? fromTask(task));
        if ("notes" in changes) changes.notes = changes.notes || null;
        const res = await change.mutateAsync({ id: task.id, ...changes });
        const saved = fromTask(res.task);
        baseRef.current = { id: res.task.id, draft: saved };
        setBase(saved);
        setDraft(saved);
        toast(t("Changes saved"));
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (!creating && taskQuery.isLoading) return <LoadingState label={t("Opening the task")} />;
  if (!creating && taskQuery.isError) return <ErrorState error={taskQuery.error} onRetry={() => taskQuery.refetch()} />;

  const minutesTotal = task ? taskMinutes(task) : null;
  const suggestion = task?.prioritySuggestion;
  const remindAt = draft.deadline ? zoneMinute(draft.deadline) : draft.when === "timed" ? draft.startMinute : null;

  return (
    <form className="stack" onSubmit={save}>
      <div className="details-head">
        <div className="stack-sm" style={{ flex: "1 1 22rem" }}>
          <p>
            <Link to="/tasks" className="small">
              ← {t("Tasks")}
            </Link>
          </p>
          <label htmlFor="task-name" className="field__label" style={{ display: "block" }}>
            {t("Task name")}
          </label>
          <input id="task-name" className="input input--title" value={draft.title} onChange={(e) => update({ title: e.target.value })} maxLength={200} autoFocus={creating} />
          <h1 id="page-title" tabIndex={-1} className="visually-hidden">
            {creating ? t("New task") : draft.title}
          </h1>
        </div>
        <div className="row details-head__actions">
          {task && task.status !== "done" && (
            <LinkButton to={`/focus?task=${task.id}`} icon="play">
              {t("Start focus")}
            </LinkButton>
          )}
          <Button type="submit" variant="primary" busy={create.isPending || change.isPending} busyLabel={t("Saving…")} disabled={!creating && !dirty}>
            {creating ? t("Add task") : t("Save changes")}
          </Button>
        </div>
      </div>
      {task && made && (
        <StatusNote
          className="status-note--plain"
          undoLabel={t("Undo")}
          busy={remove.isPending}
          onUndo={async () => {
            await remove.mutateAsync(task.id);
            navigate(task.templateId ? `/tasks/templates/${task.templateId}` : "/tasks", { replace: true });
          }}
        >
          {madeText(t, made, task, today)}
        </StatusNote>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {task?.status === "done" && (
        <Notice tone="success" title={t("This task is done")}>
          <Button size="sm" onClick={() => change.mutate({ id: task.id, status: "todo" })}>
            {t("Bring it back")}
          </Button>
        </Notice>
      )}
      {task?.status === "letGo" && (
        <Notice tone="info" title={t("You let this go for now")}>
          {t("It's hidden from your plans.")}{" "}
          <Button size="sm" onClick={() => change.mutate({ id: task.id, status: "todo" })}>
            {t("Bring it back")}
          </Button>
        </Notice>
      )}

      <div className="details-layout">
        <div className="stack">
          <StepsSection task={task} draftSteps={draftSteps} setDraftSteps={setDraftSteps} taskTitle={draft.title} />
          <section className="card stack-sm">
            <h2 className="card__title">
              <label htmlFor="task-notes">{t("Notes")}</label>
            </h2>
            <textarea id="task-notes" className="input input--area" rows={4} value={draft.notes ?? ""} onChange={(e) => update({ notes: e.target.value })} maxLength={5000} />
            <p className="small muted">{t("Notes are private and stored encrypted.")}</p>
          </section>
          {task && <TaskCaptures taskId={task.id} />}
          {task && (
            <div className="row">
              {task.status !== "letGo" && (
                <Button
                  onClick={async () => {
                    await change.mutateAsync({ id: task.id, status: "letGo" });
                    toast(t("Let go for now. You can bring it back from Tasks."));
                    navigate("/tasks");
                  }}
                >
                  {t("Let it go for now")}
                </Button>
              )}
              <button type="button" className="link-button link-button--danger" onClick={() => setConfirmDelete(true)}>
                {t("Delete task")}
              </button>
              <p className="small muted">{t('"Let it go" hides it from plans without deleting it.')}</p>
            </div>
          )}
        </div>

        <aside className="card stack details-side" aria-label={t("Task settings")}>
          <div className="field">
            <label className="field__label" htmlFor="td-list">
              {t("List")}
            </label>
            <select id="td-list" className="input input--select" value={draft.listId ?? ""} onChange={(e) => update({ listId: e.target.value || null })}>
              <option value="">{t("No list")}</option>
              {lists?.map((l) => (
                <option key={l.id} value={l.id}>
                  {t(l.name)}
                </option>
              ))}
            </select>
          </div>
          <ColourIconPicker colour={draft.colour} icon={draft.icon} onChange={update} />
          <TagEditor tags={draft.tags} onChange={(tags) => update({ tags })} />
          <Segmented<Priority>
            legend={t("Priority")}
            value={draft.priority}
            onChange={(priority) => update({ priority })}
            options={[
              { value: "high", label: t("High") },
              { value: "medium", label: t("Medium") },
              { value: "low", label: t("Low") },
            ]}
            hint={
              suggestion
                ? t("Boost suggested {level} because {reason} You can change it.", { level: t(suggestion.value === "high" ? "High" : suggestion.value === "low" ? "Low" : "Medium"), reason: suggestion.reason })
                : undefined
            }
          />
          <fieldset className="fieldset">
            <legend className="field__label">{t("When")}</legend>
            <div className="seg" role="group">
              {(
                [
                  ["timed", t("Timed")],
                  ["allDay", t("All day")],
                  ["anytime", t("Anytime")],
                ] as const
              ).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={draft.when === value} onClick={() => setWhen(value)}>
                  {label}
                </button>
              ))}
            </div>
            {draft.when === "inbox" && <p className="field__hint">{t("Not scheduled yet. It waits in your Inbox until you pick one of these.")}</p>}
            <div className={`when-grid${draft.when === "timed" ? " when-grid--three" : ""}`}>
              {draft.when !== "inbox" && (
                <PickerField
                  label={draft.when === "anytime" ? t("Day (optional)") : t("Day")}
                  type="date"
                  min={today || undefined}
                  value={draft.day ?? ""}
                  display={draft.day ? dayShort(draft.day) : t("Pick a day")}
                  onChange={(v) => update({ day: v || null })}
                />
              )}
              {draft.when === "timed" && (
                <PickerField
                  label={t("Start")}
                  type="time"
                  value={toTimeInput(draft.startMinute)}
                  display={draft.startMinute != null ? clock(draft.startMinute) : t("Pick a time")}
                  onChange={(v) => update({ startMinute: fromTimeInput(v) })}
                />
              )}
              <MinutesField label={t("Takes")} value={draft.minutes} placeholder={minutesTotal} onChange={(minutes) => update({ minutes })} />
            </div>
            <div className="row small">
              {draft.day && <Link to={`/calendar?day=${draft.day}`}>{t("See it on the calendar")}</Link>}
              {draft.when !== "inbox" && (
                <button type="button" className="link-button" onClick={() => setWhen("inbox")}>
                  {t("Move back to Inbox")}
                </button>
              )}
            </div>
          </fieldset>
          <div className="field">
            <label className="field__label" htmlFor="td-repeat">
              {t("Repeat")}
            </label>
            <select id="td-repeat" className="input input--select" value={draft.repeat.rule} onChange={(e) => update({ repeat: { rule: e.target.value as Repeat["rule"], weekdays: [] } })}>
              {(Object.keys(REPEAT_LABEL) as Repeat["rule"][]).map((rule) => (
                <option key={rule} value={rule}>
                  {t(REPEAT_LABEL[rule])}
                </option>
              ))}
            </select>
            {draft.repeat.rule !== "none" && <p className="field__hint">{t("When you finish it, the next one is added for you.")}</p>}
          </div>
          <fieldset className="fieldset">
            <legend className="field__label">{t("Deadline and reminders")}</legend>
            <div className="row deadline-row">
              <PickerField label={t("Deadline")} hideLabel type="datetime-local" value={toLocalInput(draft.deadline)} display={deadlineText(t, draft.deadline)} onChange={(v) => update({ deadline: fromLocalInput(v) })} />
              {draft.deadline && <IconButton icon="close" label={t("Remove the deadline")} onClick={() => update({ deadline: null })} />}
            </div>
            <ReminderChips
              reminders={draft.reminders}
              onChange={(reminders) => update({ reminders })}
              at={remindAt}
              email={draft.emailReminders}
              onEmail={(emailReminders) => update({ emailReminders })}
              canRemind={Boolean(draft.deadline) || (draft.when === "timed" && draft.startMinute != null)}
            />
          </fieldset>
          <Segmented<Difficulty>
            legend={t("How hard does it feel?")}
            value={draft.difficulty}
            onChange={(difficulty) => update({ difficulty })}
            options={[
              { value: "easy", label: t("Easy") },
              { value: "medium", label: t("Medium") },
              { value: "hard", label: t("Hard") },
            ]}
          />
        </aside>
      </div>

      <Dialog
        open={confirmDelete}
        title={t("Delete this task?")}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>{t("Keep it")}</Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              busyLabel={t("Deleting…")}
              onClick={async () => {
                if (!task) return;
                await remove.mutateAsync(task.id);
                toast(t("Task deleted"));
                navigate("/tasks", { replace: true });
              }}
            >
              {t("Delete task")}
            </Button>
          </>
        }
      >
        <p>{t('This removes the task and its steps. If you only want it out of your plans, use "Let it go for now" instead.')}</p>
      </Dialog>
    </form>
  );
}
