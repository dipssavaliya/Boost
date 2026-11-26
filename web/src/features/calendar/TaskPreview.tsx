import { useEffect, useState } from "react";
import { Button, Dialog, Icon, LinkButton, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { listName, useLists, useTaskMutations, type Task } from "../../lib/tasks";
import { useConnections } from "../settings/CalendarsSettings";

export interface TaskPick {
  task: Task;
  /** "Wednesday, November 25 · 10:00 – 10:45 AM" */
  when: string;
}

/**
 * A task picked on the calendar: open it, take it off the calendar (back to the Inbox, nothing lost),
 * or delete it. With Google Calendar or Outlook connected, both reach that calendar at the next update.
 */
export function TaskPreview({ pick, onClose }: { pick: TaskPick | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { change, remove } = useTaskMutations();
  const { data: lists } = useLists();
  const { data: connections } = useConnections();
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setConfirm(false), [pick]);

  const task = pick?.task;
  const list = task ? listName(lists, task.listId) : null;
  const linked = (connections ?? []).filter((c) => c.status === "connected" && c.mode === "two-way").map((c) => c.name);

  async function takeOff() {
    if (!task) return;
    try {
      await change.mutateAsync({ id: task.id, when: "inbox", day: null, startMinute: null });
      toast(t("Taken off the calendar. It's in your Inbox."));
      onClose();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function deleteTask() {
    if (!task) return;
    try {
      await remove.mutateAsync(task.id);
      toast(t("Task deleted"));
      onClose();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  const footer = !task ? null : confirm ? (
    <>
      <Button onClick={() => setConfirm(false)}>{t("Keep it")}</Button>
      <Button variant="danger" busy={remove.isPending} busyLabel={t("Deleting…")} onClick={deleteTask}>
        {t("Delete task")}
      </Button>
    </>
  ) : (
    <>
      <LinkButton to={`/tasks/${task.id}`}>{t("Open task")}</LinkButton>
      {task.status !== "done" && (
        <Button busy={change.isPending} busyLabel={t("Saving…")} onClick={takeOff}>
          {t("Take off the calendar")}
        </Button>
      )}
      <Button icon="trash" onClick={() => setConfirm(true)}>
        {t("Delete")}
      </Button>
    </>
  );

  return (
    <Dialog open={Boolean(pick)} title={task?.title ?? ""} onClose={onClose} footer={footer}>
      {task &&
        (confirm ? (
          <p>{t('Delete "{title}"? If Google Calendar or Outlook is connected, it is deleted there too.', { title: task.title })}</p>
        ) : (
          <div className="stack-sm">
            <p className="event-preview__line strong">
              <Icon name="clock" size={18} /> {pick.when}
            </p>
            {list && (
              <p className="event-preview__line small muted">
                <Icon name="tasks" size={18} /> {t(list)}
              </p>
            )}
            {task.status !== "done" && <p className="small muted">{t("It comes off this day and your calendar. You can schedule it from the Inbox at any time.")}</p>}
            {linked.length > 0 && <p className="small muted">{t("Taking it off or deleting it here also removes it from {names}.", { names: linked.join(t(" and ")) })}</p>}
          </div>
        ))}
    </Dialog>
  );
}
