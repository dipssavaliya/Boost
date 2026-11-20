import { useState } from "react";
import { Link } from "react-router";
import { errorMessage } from "../../lib/api";
import { fromTimeInput, isPast, toTimeInput } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { useTaskMutations, type Task } from "../../lib/tasks";
import { Button, Dialog, useToast } from "../ui";

/** Pick a day (and, if you like, a time) for a task. The keyboard way to do what dragging does. */
export function ScheduleDialog({ task, today, initialDay, initialMinute, onClose, showCalendarLink = true }: { task: Task | null; today: string; initialDay?: string; initialMinute?: number | null; onClose: () => void; showCalendarLink?: boolean }) {
  const t = useT();
  const { change } = useTaskMutations();
  const toast = useToast();
  const [day, setDay] = useState(initialDay ?? task?.day ?? today);
  const [time, setTime] = useState(toTimeInput(initialMinute ?? task?.startMinute ?? null));
  return (
    <Dialog
      open={Boolean(task)}
      title={task ? t('Schedule "{title}"', { title: task.title }) : ""}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button
            variant="primary"
            busy={change.isPending}
            busyLabel={t("Saving…")}
            onClick={async () => {
              if (!task) return;
              const start = fromTimeInput(time);
              if (!day || day < today) {
                toast(t("That day has already passed. Pick today or a later day."), "error");
                return;
              }
              if (start != null && isPast(day, start)) {
                toast(t("That time has already passed. Pick a later time."), "error");
                return;
              }
              try {
                await change.mutateAsync({ id: task.id, day, startMinute: start, when: start == null ? (task.when === "anytime" ? "anytime" : "allDay") : "timed" });
                toast(t("Scheduled"));
                onClose();
              } catch (err) {
                toast(errorMessage(err), "error");
              }
            }}
          >
            {t("Schedule it")}
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="field">
          <label className="field__label" htmlFor="sched-day">
            {t("Day")}
          </label>
          <input id="sched-day" type="date" className="input" value={day} min={today} onChange={(e) => setDay(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="sched-time">
            {t("Start time")} <span className="field__optional">({t("optional")})</span>
          </label>
          <input id="sched-time" type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} />
          <p className="field__hint">{t("Leave it empty to let Plan My Day find a time.")}</p>
        </div>
        {showCalendarLink && (
          <p className="small">
            {t("Or")} <Link to="/calendar">{t("open the calendar")}</Link> {t("and drag it to a time.")}
          </p>
        )}
      </div>
    </Dialog>
  );
}
