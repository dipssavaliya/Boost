import { useEffect, useId, useState, type FormEvent } from "react";
import { Button, Dialog, Notice, SelectField, TextField, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { clock, dayLong, duration, fromTimeInput, isPast, todayString, toTimeInput } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { useLists, useTaskMutations } from "../../lib/tasks";

const LENGTHS = [15, 30, 45, 60, 90, 120, 180];

/**
 * A task at the time someone clicked on the calendar. Only a name is needed; the day, time, length
 * and list can be changed here, and everything else later on the task's own page.
 */
export function QuickTaskDialog({
  slot,
  onClose,
  onEventInstead,
}: {
  slot: { day: string; minute: number } | null;
  onClose: () => void;
  /** Opens the event form at the same time, keeping the name typed so far. */
  onEventInstead: (title: string) => void;
}) {
  const t = useT();
  const toast = useToast();
  const formId = useId();
  const { data: lists } = useLists();
  const { create } = useTaskMutations();
  const [title, setTitle] = useState("");
  const [day, setDay] = useState("");
  const [time, setTime] = useState("");
  const [minutes, setMinutes] = useState("30");
  const [listId, setListId] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!slot) return;
    setTitle("");
    setDay(slot.day);
    setTime(toTimeInput(slot.minute));
    setMinutes("30");
    setProblem(null);
    create.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slot]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const name = title.replace(/\s+/g, " ").trim();
    const start = fromTimeInput(time);
    if (!name) return setProblem(t("Please write what the task is."));
    if (!day || start === null) return setProblem(t("Pick a day and a time."));
    if (isPast(day, start)) return setProblem(t("That time has already passed. Pick a later time."));
    try {
      await create.mutateAsync({ title: name, listId: listId || null, minutes: Number(minutes), when: "timed", day, startMinute: start });
      toast(t("{title} added at {time}", { title: name, time: clock(start) }));
      onClose();
    } catch (err) {
      setProblem(errorMessage(err));
    }
  }

  const start = fromTimeInput(time);
  return (
    <Dialog
      open={Boolean(slot)}
      title={t("Add a task")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={() => onEventInstead(title.trim())}>{t("Add an event instead")}</Button>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button type="submit" form={formId} variant="primary" busy={create.isPending} busyLabel={t("Adding…")}>
            {t("Add task")}
          </Button>
        </>
      }
    >
      <form id={formId} className="stack-sm" onSubmit={save} noValidate>
        {slot && start !== null && (
          <p className="strong">
            {dayLong(day || slot.day)} · {clock(start)}
            {Number(minutes) ? ` · ${duration(Number(minutes))}` : ""}
          </p>
        )}
        <TextField label={t("Task name")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus required placeholder={t("For example: Prepare the demo slides")} />
        <div className="quick-task__grid">
          <TextField label={t("Day")} type="date" value={day} min={todayString()} onChange={(e) => setDay(e.target.value)} required />
          <TextField label={t("Time")} type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} required />
          <SelectField label={t("How long")} value={minutes} onChange={(e) => setMinutes(e.target.value)} options={LENGTHS.map((m) => ({ value: String(m), label: duration(m) }))} />
          <SelectField
            label={t("List")}
            value={listId}
            onChange={(e) => setListId(e.target.value)}
            options={[{ value: "", label: t("No list") }, ...(lists ?? []).map((l) => ({ value: l.id, label: t(l.name) }))]}
          />
        </div>
        {problem && <Notice tone="error">{problem}</Notice>}
      </form>
    </Dialog>
  );
}
