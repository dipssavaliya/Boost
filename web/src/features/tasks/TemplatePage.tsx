import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useReorder } from "../../components/tasks/useReorder";
import { Button, Dialog, ErrorState, Icon, IconButton, LoadingState, Notice, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { clock, clockLong, duration, fromTimeInput, toTimeInput } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { useLists, type Difficulty, type Priority } from "../../lib/tasks";
import { daysLabel, repeatDaysLabel, useTemplate, useTemplateMutations, type Template, type TemplateDraft, type TemplateKind, type TemplateWhen } from "../../lib/templates";
import { StepSuggestions } from "./StepSuggestions";
import { ColourIconPicker, MinutesField, PickerField, ReminderChips, Segmented, TagEditor } from "./TaskFields";

type DraftStep = TemplateDraft["steps"][number] & { key: string };

const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: "Easy", medium: "Medium", hard: "Hard" };
const SHORT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

let stepKey = 1;

function emptyDraft(kind: TemplateKind): TemplateDraft {
  return {
    kind,
    name: "",
    notes: "",
    listId: null,
    colour: null,
    icon: null,
    tags: [],
    priority: "medium",
    difficulty: null,
    when: kind === "routine" ? "timed" : "anytime",
    weekdays: kind === "routine" ? [0, 1, 2, 3, 4] : [],
    startMinute: kind === "routine" ? 9 * 60 : null,
    minutes: null,
    repeat: kind === "routine",
    deadlineMinute: null,
    reminders: [],
    emailReminders: false,
    steps: [],
  };
}

function fromTemplate(t: Template): TemplateDraft {
  const { kind, name, notes, listId, colour, icon, tags, priority, difficulty, when, weekdays, startMinute, minutes, repeat, deadlineMinute, reminders, emailReminders, steps } = t;
  return {
    kind,
    name,
    notes,
    listId,
    colour,
    icon,
    tags,
    priority,
    difficulty,
    when,
    weekdays,
    startMinute,
    minutes,
    repeat,
    deadlineMinute,
    reminders,
    emailReminders,
    steps: steps.map(({ title, minutes: m, difficulty: d }) => ({ title, minutes: m, difficulty: d })),
  };
}

/** Which days it is for: a button showing "Fridays" that opens seven day toggles. */
function DaysField({ days, onChange }: { days: number[]; onChange: (days: number[]) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const label = daysLabel(days);
  const shown = label.vars ? label.vars.days.split(", ").map((d) => t(d)).join(", ") : t(label.text);
  return (
    <div className="field days-field">
      <span className="field__label" id="tpl-days-label">
        {t("Day")}
      </span>
      <button type="button" className="input picker__button" aria-expanded={open} aria-labelledby="tpl-days-label tpl-days-value" onClick={() => setOpen((o) => !o)}>
        <span id="tpl-days-value">{shown}</span>
      </button>
      {open && (
        <div className="days-field__panel" role="group" aria-label={t("Days it is for")}>
          <div className="row" style={{ gap: "0.3rem" }}>
            {SHORT_DAYS.map((d, i) => (
              <button
                key={d}
                type="button"
                className="day-toggle"
                aria-pressed={days.includes(i)}
                onClick={() => onChange(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())}
              >
                {t(d)}
              </button>
            ))}
          </div>
          <div className="row small">
            <button type="button" className="link-button" onClick={() => onChange([0, 1, 2, 3, 4])}>
              {t("Weekdays")}
            </button>
            <button type="button" className="link-button" onClick={() => onChange([])}>
              {t("Any day")}
            </button>
            <button type="button" className="link-button strong" onClick={() => setOpen(false)}>
              {t("Done")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function StepsCard({ steps, setSteps, name }: { steps: DraftStep[]; setSteps: (s: DraftStep[]) => void; name: string }) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState("");
  const [difficulty, setDifficulty] = useState<Difficulty | "">("");
  const withIds = steps.map((s) => ({ ...s, id: s.key }));
  const reorder = useReorder(withIds, (ids) => setSteps(ids.map((id) => steps.find((s) => s.key === id)!)));
  const total = steps.reduce((sum, s) => sum + (s.minutes ?? 0), 0);

  // Inside the template's own form, so a group, not a second form: Enter in its boxes adds the step.
  function onStepKey(e: KeyboardEvent) {
    if (e.key !== "Enter" || (e.target as HTMLElement).tagName !== "INPUT") return;
    e.preventDefault();
    add();
  }

  function add() {
    if (!title.trim()) return;
    setSteps([...steps, { key: `s${stepKey++}`, title: title.trim(), minutes: minutes ? Number(minutes) : null, difficulty: difficulty || null }]);
    setTitle("");
    setMinutes("");
    setDifficulty("");
  }

  return (
    <section className="card stack" aria-labelledby="tpl-steps">
      <div className="row row--between">
        <h2 id="tpl-steps" className="card__title">
          {t("Steps")}
        </h2>
        {steps.length > 0 && (
          <p className="small muted">
            {steps.length === 1 ? t("1 step") : t("{n} steps", { n: steps.length })}
            {total ? ` · ${t("about {time} in total", { time: duration(total) })}` : ""}
          </p>
        )}
      </div>
      {steps.length === 0 && <p className="muted">{t("Each copy gets these steps, ready to tick.")}</p>}
      <ol className="step-list">
        {withIds.map((step, i) => (
          <li key={step.key} className="step-row" {...reorder.rowProps(step.key)}>
            <button type="button" className="drag-handle" {...reorder.handleProps(step.key, step.title)}>
              <Icon name="drag" size={16} />
            </button>
            <span className="step-row__num" aria-hidden="true">
              {i + 1}
            </span>
            <span className="step-row__title">{step.title}</span>
            <span className="small muted step-row__meta">{[step.minutes ? duration(step.minutes) : null, step.difficulty ? t(DIFFICULTY_LABEL[step.difficulty]) : null].filter(Boolean).join(" · ")}</span>
            <IconButton icon="close" className="step-row__remove" label={t("Remove step: {title}", { title: step.title })} onClick={() => setSteps(steps.filter((s) => s.key !== step.key))} />
          </li>
        ))}
      </ol>
      {adding ? (
        <div className="step-add" role="group" aria-label={t("New step")} onKeyDown={onStepKey}>
          <div className="field" style={{ flex: "1 1 14rem" }}>
            <label className="field__label" htmlFor="tpl-step-title">
              {t("New step")}
            </label>
            <input id="tpl-step-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={200} />
          </div>
          <div className="field" style={{ width: "7rem" }}>
            <label className="field__label" htmlFor="tpl-step-min">
              {t("Minutes")}
            </label>
            <input id="tpl-step-min" className="input" type="number" min={1} max={480} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </div>
          <div className="field" style={{ width: "9rem" }}>
            <label className="field__label" htmlFor="tpl-step-diff">
              {t("Feels")}
            </label>
            <select id="tpl-step-diff" className="input input--select" value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty | "")}>
              <option value="">{t("Not sure")}</option>
              <option value="easy">{t("Easy")}</option>
              <option value="medium">{t("Medium")}</option>
              <option value="hard">{t("Hard")}</option>
            </select>
          </div>
          <div className="row">
            <Button variant="primary" size="sm" onClick={add}>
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
          <StepSuggestions
            taskTitle={name}
            task={null}
            existing={steps.map((s) => ({ id: s.key, title: s.title, minutes: s.minutes, difficulty: s.difficulty, done: false }))}
            onAdd={async (items) => setSteps([...steps, ...items.map((s) => ({ ...s, key: `s${stepKey++}` }))])}
          />
        </div>
      )}
    </section>
  );
}

/** Edit a template or routine, and make a task from it. */
export function TemplatePage() {
  const t = useT();
  const { id } = useParams();
  const creating = !id || id === "new";
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: lists } = useLists();
  const query = useTemplate(creating ? undefined : id);
  const { create, change, remove, use } = useTemplateMutations();
  const [draft, setDraft] = useState<TemplateDraft>(() => emptyDraft(params.get("kind") === "routine" ? "routine" : "template"));
  const [steps, setSteps] = useState<DraftStep[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const template = creating ? null : (query.data ?? null);

  useEffect(() => {
    if (!template) return;
    setDraft(fromTemplate(template));
    setSteps(template.steps.map((s) => ({ key: s.id, title: s.title, minutes: s.minutes, difficulty: s.difficulty })));
    // Only when another template is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template?.id]);

  const update = (changes: Partial<TemplateDraft>) => setDraft((d) => ({ ...d, ...changes }));
  const full: TemplateDraft = { ...draft, steps: steps.map(({ title, minutes, difficulty }) => ({ title, minutes, difficulty })) };
  const dirty = useMemo(() => (template ? JSON.stringify(fromTemplate(template)) !== JSON.stringify(full) : true), [template, full]);
  const routine = draft.kind === "routine";
  const kindWord = routine ? t("routine") : t("template");

  useEffect(() => {
    document.title = `${draft.name || (routine ? t("New routine") : t("New template"))} · Boost`;
  }, [draft.name, routine, t]);

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    if (!full.name.trim()) return setError(t("Please give it a name."));
    try {
      if (creating) {
        const made = await create.mutateAsync({ ...full, notes: full.notes || null });
        toast(routine ? t("Routine saved") : t("Template saved"));
        navigate(`/tasks/templates/${made.id}`, { replace: true });
      } else if (template) {
        await change.mutateAsync({ id: template.id, ...full, notes: full.notes || null });
        toast(t("Changes saved"));
      }
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function makeOne() {
    if (!template) return;
    try {
      if (dirty) await change.mutateAsync({ id: template.id, ...full, notes: full.notes || null });
      const res = await use.mutateAsync({ id: template.id });
      navigate(`/tasks/${res.task.id}?made=${template.kind}`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function setWhen(when: TemplateWhen) {
    update({ when, startMinute: when === "timed" ? (draft.startMinute ?? 9 * 60) : null });
  }

  if (!creating && query.isLoading) return <LoadingState label={t("Opening it")} />;
  if (!creating && query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;

  const totalSteps = steps.reduce((sum, s) => sum + (s.minutes ?? 0), 0);
  const days = daysLabel(draft.weekdays);
  const dayWords = days.vars ? days.vars.days.split(", ").map((d) => t(d)).join(", ") : t(days.text);
  const repeatText = repeatDaysLabel(draft.weekdays);
  const repeatWords = t(repeatText.text, repeatText.vars ? { day: repeatText.vars.day.split(", ").map((d) => t(d)).join(", ") } : undefined);
  const remindAt = draft.deadlineMinute ?? (draft.when === "timed" ? draft.startMinute : null);

  return (
    <form className="stack" onSubmit={save}>
      <div className="details-head">
        <div className="stack-sm" style={{ flex: "1 1 22rem" }}>
          <p>
            <Link to="/tasks" className="small">
              ← {t("Tasks")}
            </Link>
          </p>
          <label htmlFor="tpl-name" className="field__label" style={{ display: "block" }}>
            {routine ? t("Routine name") : t("Template name")}
          </label>
          <input id="tpl-name" className="input input--title" value={draft.name} onChange={(e) => update({ name: e.target.value })} maxLength={200} autoFocus={creating} />
          <h1 id="page-title" tabIndex={-1} className="visually-hidden">
            {draft.name || (routine ? t("New routine") : t("New template"))}
          </h1>
        </div>
        <div className="row details-head__actions">
          {template && (
            <Button busy={use.isPending} busyLabel={t("Adding…")} onClick={makeOne}>
              {routine ? t("Add to tomorrow") : t("Use this template")}
            </Button>
          )}
          <Button type="submit" variant="primary" busy={create.isPending || change.isPending} busyLabel={t("Saving…")} disabled={!creating && !dirty}>
            {creating ? (routine ? t("Save routine") : t("Save template")) : t("Save changes")}
          </Button>
        </div>
      </div>
      {creating && (
        <Segmented<TemplateKind>
          legend={t("What is it?")}
          value={draft.kind}
          onChange={(kind) => setDraft((d) => ({ ...emptyDraft(kind), name: d.name, notes: d.notes, listId: d.listId, tags: d.tags }))}
          options={[
            { value: "template", label: t("A template I use when I choose") },
            { value: "routine", label: t("A routine for part of my day") },
          ]}
        />
      )}
      {error && <Notice tone="error">{error}</Notice>}

      <div className="details-layout">
        <div className="stack">
          <StepsCard steps={steps} setSteps={setSteps} name={draft.name} />
          <section className="card stack-sm">
            <h2 className="card__title">
              <label htmlFor="tpl-notes">{t("Notes")}</label>
            </h2>
            <textarea id="tpl-notes" className="input input--area" rows={4} value={draft.notes ?? ""} onChange={(e) => update({ notes: e.target.value })} maxLength={5000} />
            <p className="small muted">{t("Notes are private and stored encrypted.")}</p>
          </section>
          {template && (
            <div className="row">
              <button type="button" className="link-button link-button--danger" onClick={() => setConfirmDelete(true)}>
                {routine ? t("Delete routine") : t("Delete template")}
              </button>
              <p className="small muted">{t("Tasks already made from it stay.")}</p>
            </div>
          )}
        </div>

        <aside className="card stack details-side" aria-label={t("Settings for this {kind}", { kind: kindWord })}>
          <div className="field">
            <label className="field__label" htmlFor="tpl-list">
              {t("List")}
            </label>
            <select id="tpl-list" className="input input--select" value={draft.listId ?? ""} onChange={(e) => update({ listId: e.target.value || null })}>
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
            hint={t("Each new copy starts as {level}. You can change it on the task.", { level: t(draft.priority === "high" ? "High" : draft.priority === "low" ? "Low" : "Medium") })}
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
            <div className={`when-grid${draft.when === "timed" ? " when-grid--three" : ""}`}>
              <DaysField days={draft.weekdays} onChange={(weekdays) => update({ weekdays })} />
              {draft.when === "timed" && (
                <PickerField
                  label={t("Start")}
                  type="time"
                  value={toTimeInput(draft.startMinute)}
                  display={draft.startMinute != null ? clock(draft.startMinute) : t("Pick a time")}
                  onChange={(v) => update({ startMinute: fromTimeInput(v) })}
                />
              )}
              <MinutesField label={t("Takes")} value={draft.minutes} placeholder={totalSteps || null} onChange={(minutes) => update({ minutes })} />
            </div>
            <Link to="/calendar" className="small">
              {t("See it on the calendar")}
            </Link>
          </fieldset>
          <div className="field">
            <label className="field__label" htmlFor="tpl-repeat">
              {t("Repeat")}
            </label>
            <select id="tpl-repeat" className="input input--select" value={draft.repeat ? "on" : "off"} onChange={(e) => update({ repeat: e.target.value === "on" })}>
              <option value="off">{t("Does not repeat")}</option>
              <option value="on">{repeatWords}</option>
            </select>
            <p className="field__hint">
              {draft.repeat ? t("A copy adds itself the evening before each of its days.") : routine ? t('Use "Add to tomorrow" when you want it.') : t('Use "Use this template" when you want it.')}
            </p>
          </div>
          <fieldset className="fieldset">
            <legend className="field__label">{t("Deadline and reminders")}</legend>
            <div className="row deadline-row">
              <PickerField
                label={t("Deadline")}
                hideLabel
                type="time"
                value={toTimeInput(draft.deadlineMinute)}
                display={draft.deadlineMinute != null ? t("{days} at {time}", { days: dayWords, time: clockLong(draft.deadlineMinute) }) : t("No deadline")}
                onChange={(v) => update({ deadlineMinute: fromTimeInput(v) })}
              />
              {draft.deadlineMinute != null && <IconButton icon="close" label={t("Remove the deadline")} onClick={() => update({ deadlineMinute: null })} />}
            </div>
            <ReminderChips
              reminders={draft.reminders}
              onChange={(reminders) => update({ reminders })}
              at={remindAt}
              email={draft.emailReminders}
              onEmail={(emailReminders) => update({ emailReminders })}
              canRemind={draft.deadlineMinute != null || (draft.when === "timed" && draft.startMinute != null)}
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
        title={routine ? t("Delete this routine?") : t("Delete this template?")}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>{t("Keep it")}</Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              busyLabel={t("Deleting…")}
              onClick={async () => {
                if (!template) return;
                await remove.mutateAsync(template.id);
                toast(routine ? t("Routine deleted") : t("Template deleted"));
                navigate("/tasks", { replace: true });
              }}
            >
              {routine ? t("Delete routine") : t("Delete template")}
            </Button>
          </>
        }
      >
        <p>{t("No new copies will be made. Tasks already made from it stay as they are.")}</p>
      </Dialog>
    </form>
  );
}
