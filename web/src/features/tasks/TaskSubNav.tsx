import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { Button, Checkbox, Dialog, IconButton, Notice, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { keys, useLists, useSummary, type Colour, type TaskList, type View } from "../../lib/tasks";
import { useTemplates } from "../../lib/templates";

export const VIEWS: { id: View; label: string }[] = [
  { id: "inbox", label: "Inbox" },
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Upcoming" },
  { id: "anytime", label: "Anytime" },
  { id: "done", label: "Done" },
];

const COLOUR_ORDER: Colour[] = ["work", "school", "personal", "health", "grey"];

/** A new list takes the colour used least so far, so lists stay easy to tell apart. */
function nextColour(lists: TaskList[] | undefined): Colour {
  const used = new Map<Colour, number>(COLOUR_ORDER.map((c) => [c, 0]));
  for (const l of lists ?? []) used.set(l.colour, (used.get(l.colour) ?? 0) + 1);
  return [...COLOUR_ORDER].sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0))[0];
}

function NewListForm({ lists, onDone }: { lists: TaskList[] | undefined; onDone: (list?: TaskList) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState("");
  const add = useMutation({
    mutationFn: () => api<TaskList>("/lists", { method: "POST", body: { name: name.trim(), colour: nextColour(lists) } }),
    onSuccess: (list) => {
      void qc.invalidateQueries({ queryKey: keys.lists });
      onDone(list);
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });
  return (
    <form
      className="new-list"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) add.mutate();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone();
      }}
    >
      <label className="visually-hidden" htmlFor="new-list-name">
        {t("List name")}
      </label>
      <input id="new-list-name" className="input input--sm" value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={40} placeholder={t("List name")} />
      <div className="row" style={{ gap: "0.4rem" }}>
        <Button type="submit" size="sm" variant="primary" busy={add.isPending} busyLabel={t("Adding…")}>
          {t("Add list")}
        </Button>
        <Button size="sm" onClick={() => onDone()}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Rename or delete the list that is open. Its tasks are kept unless the student chooses to delete them too. */
export function ListActions({ list, onDeleted }: { list: TaskList; onDeleted: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const rename = useMutation({
    mutationFn: () => api<TaskList>(`/lists/${list.id}`, { method: "PATCH", body: { name: name.trim() } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: keys.lists });
      await qc.invalidateQueries({ queryKey: keys.all });
      setRenaming(false);
      toast(t("List renamed"));
    },
    onError: (err) => setProblem(errorMessage(err)),
  });

  return (
    <>
      {renaming ? (
        <form
          className="new-list list-rename"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return setProblem(t("Please give the list a name."));
            rename.mutate();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setRenaming(false);
          }}
        >
          <label className="field__label" htmlFor="rename-list">
            {t("List name")}
          </label>
          <input
            id="rename-list"
            className="input input--sm"
            value={name}
            onChange={(e) => (setName(e.target.value), setProblem(null))}
            autoFocus
            maxLength={40}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? "rename-list-problem" : undefined}
          />
          {problem && (
            <Notice tone="error">
              <span id="rename-list-problem">{problem}</span>
            </Notice>
          )}
          <div className="row" style={{ gap: "0.4rem" }}>
            <Button type="submit" size="sm" variant="primary" busy={rename.isPending} busyLabel={t("Saving…")}>
              {t("Save name")}
            </Button>
            <Button size="sm" onClick={() => setRenaming(false)}>
              {t("Cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <div className="row list-actions">
          <Button size="sm" icon="edit" onClick={() => (setName(t(list.name)), setProblem(null), setRenaming(true))}>
            {t("Rename list")}
          </Button>
          <button type="button" className="link-button link-button--danger" onClick={() => setConfirm(true)}>
            {t("Delete list")}
          </button>
        </div>
      )}
      <DeleteListDialog list={list} open={confirm} onClose={() => setConfirm(false)} onDeleted={onDeleted} />
    </>
  );
}

/** Asks before a list goes. Its tasks stay in Tasks, without a list, unless the box is ticked. */
function DeleteListDialog({ list, open, onClose, onDeleted }: { list: TaskList; open: boolean; onClose: () => void; onDeleted: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [withTasks, setWithTasks] = useState(false);
  const remove = useMutation({
    mutationFn: () => api(`/lists/${list.id}${withTasks ? "?withTasks=true" : ""}`, { method: "DELETE" }),
    onSuccess: async () => {
      onClose();
      onDeleted();
      await qc.invalidateQueries({ queryKey: keys.lists });
      await qc.invalidateQueries({ queryKey: keys.all });
      toast(withTasks ? t("List and its tasks deleted.") : t("List deleted. Its tasks are still in Tasks."));
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });
  return (
    <Dialog
      open={open}
      title={t('Delete the "{list}" list?', { list: t(list.name) })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("Keep it")}</Button>
          <Button variant="danger" busy={remove.isPending} busyLabel={t("Deleting…")} onClick={() => remove.mutate()}>
            {t("Delete list")}
          </Button>
        </>
      }
    >
      <div className="stack-sm">
        <Checkbox label={t("Also delete the tasks in this list")} checked={withTasks} onChange={setWithTasks} />
        <p>{withTasks ? t("Its tasks are deleted too. This can't be undone.") : t("Its tasks are not deleted. They stay in Tasks, without a list.")}</p>
      </div>
    </Dialog>
  );
}

/** Left column on Tasks: the views, your lists, and your routines and templates. */
export function TaskSubNav({ view, listId, onPick }: { view: View; listId: string | null; onPick: (view: View, list: string | null) => void }) {
  const t = useT();
  const { data: summary } = useSummary();
  const { data: lists } = useLists();
  const templates = useTemplates();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<TaskList | null>(null);
  const [confirm, setConfirm] = useState(false);
  return (
    <nav className="subnav card" aria-label={t("Task lists")}>
      <ul>
        {VIEWS.map((v) => (
          <li key={v.id}>
            <button type="button" className="subnav__link" aria-current={!listId && view === v.id ? "page" : undefined} onClick={() => onPick(v.id, null)}>
              <span>{t(v.label)}</span>
              <span className="count">{summary?.views[v.id] ?? ""}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="eyebrow subnav__heading">{t("Lists")}</p>
      <ul>
        {lists?.map((list) => (
          <li key={list.id} className="subnav__row">
            <button type="button" className="subnav__link" aria-current={listId === list.id ? "page" : undefined} onClick={() => onPick("all", list.id)}>
              <span className="row" style={{ gap: "0.55rem" }}>
                <span className={`swatch swatch--${list.colour}`} aria-hidden="true" />
                {t(list.name)}
              </span>
              <span className="visually-hidden">{t("{n} open", { n: summary?.lists[list.id] ?? 0 })}</span>
            </button>
            <IconButton icon="trash" label={t("Delete the {list} list", { list: t(list.name) })} className="subnav__delete" onClick={() => (setDeleting(list), setConfirm(true))} />
          </li>
        ))}
      </ul>
      {deleting && (
        <DeleteListDialog
          key={deleting.id}
          list={deleting}
          open={confirm}
          onClose={() => setConfirm(false)}
          onDeleted={() => {
            if (listId === deleting.id) onPick("today", null);
          }}
        />
      )}
      {adding ? (
        <NewListForm
          lists={lists}
          onDone={(list) => {
            setAdding(false);
            if (list) onPick("all", list.id);
          }}
        />
      ) : (
        <button type="button" className="link-button subnav__add" onClick={() => setAdding(true)}>
          + {t("New list")}
        </button>
      )}
      {summary?.views.letGo ? (
        <button type="button" className="subnav__link subnav__quiet" aria-current={view === "letGo" && !listId ? "page" : undefined} onClick={() => onPick("letGo", null)}>
          <span>{t("Let go for now")}</span>
          <span className="count">{summary.views.letGo}</span>
        </button>
      ) : null}
      <p className="eyebrow subnav__heading">{t("Routines and templates")}</p>
      <ul>
        {templates.data?.map((tpl) => (
          <li key={tpl.id}>
            <Link to={`/tasks/templates/${tpl.id}`} className="subnav__link subnav__link--wrap">
              {tpl.name}
            </Link>
          </li>
        ))}
      </ul>
      <Link to="/tasks/templates/new" className="subnav__add small">
        + {t("New routine or template")}
      </Link>
    </nav>
  );
}
