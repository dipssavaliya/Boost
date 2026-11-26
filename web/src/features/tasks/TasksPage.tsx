import { useState, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { ScheduleDialog } from "../../components/tasks/ScheduleDialog";
import { TaskMeta } from "../../components/tasks/TaskMeta";
import { useReorder } from "../../components/tasks/useReorder";
import { Button, Dialog, EmptyState, ErrorState, Icon, IconButton, LinkButton, LoadingState, MenuButton, PageHeader, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { countdown, secondsLeft, useFocus } from "../../lib/focus";
import { addDays, asDate, currentLocale, dayLong, duration, timeOfDay, todayString, zoneDay } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { listColour, listName, taskMinutes, useLists, useSummary, useTaskMutations, useTasks, type Status, type Task, type TaskList, type View } from "../../lib/tasks";
import { SuggestionCards } from "./SuggestionCards";
import { ListActions, TaskSubNav } from "./TaskSubNav";

type Sort = "mine" | "due" | "short";

const SORT_LABEL: Record<Sort, string> = { mine: "My order", due: "Due date", short: "Shortest first" };

function sortTasks(tasks: Task[], sort: Sort): Task[] {
  if (sort === "mine") return tasks;
  const copy = [...tasks];
  if (sort === "due") {
    const key = (t: Task) => t.deadline ?? (t.day ? `${t.day}T23:59` : "9999");
    return copy.sort((a, b) => key(a).localeCompare(key(b)));
  }
  return copy.sort((a, b) => (taskMinutes(a) ?? 9999) - (taskMinutes(b) ?? 9999));
}

function QuickAdd({ listId }: { listId: string | null }) {
  const t = useT();
  const { create } = useTaskMutations();
  const toast = useToast();
  const [title, setTitle] = useState("");
  const { data: lists } = useLists();
  const list = listName(lists, listId);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const clean = title.trim();
    if (!clean) return;
    try {
      await create.mutateAsync({ title: clean, ...(listId ? { listId } : {}) });
      setTitle("");
      toast(list ? t("Added to your {list} list", { list: t(list) }) : t("Added to your Inbox"));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  const placeholder = list ? t("Add a task to your {list} list, then press Enter", { list: t(list) }) : t("Add a task to your Inbox, then press Enter");
  return (
    <form className="quick-add card" onSubmit={submit}>
      <label htmlFor="quick-add" className="visually-hidden">
        {placeholder}
      </label>
      <input id="quick-add" className="input quick-add__input" placeholder={placeholder} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
      <LinkButton to="/brain-dump?speak=1" size="sm" icon="mic" className="quick-add__mic" aria-label={t("Say a task out loud")}>
        <span className="visually-hidden">{t("Speak")}</span>
      </LinkButton>
      <LinkButton to={`/tasks/new?breakdown=1${title.trim() ? `&title=${encodeURIComponent(title.trim())}` : ""}`} size="sm">
        {t("Break it down")}
      </LinkButton>
    </form>
  );
}

/** One task: drag handle, tick box, name and its facts, and a bin to delete it. Ticks show straight away. */
function TaskRows({
  tasks,
  lists,
  today,
  sortable,
  compact,
  onSchedule,
  paused,
  bare = false,
}: {
  tasks: Task[];
  lists: TaskList[] | undefined;
  today: string;
  sortable: boolean;
  compact: boolean;
  onSchedule: (t: Task) => void;
  paused: Record<string, string>;
  /** Only the names (the Inbox box under Today). */
  bare?: boolean;
}) {
  const t = useT();
  const { change, order, remove } = useTaskMutations();
  const toast = useToast();
  const reorder = useReorder(tasks, (ids) => order.mutate(ids));
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState<Task | null>(null);

  async function confirmDelete() {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      setDeleting(null);
      toast(t("Task deleted"));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function toggle(task: Task) {
    const status: Status = task.status === "done" ? "todo" : "done";
    setPending((p) => ({ ...p, [task.id]: status === "done" }));
    try {
      const result = await change.mutateAsync({ id: task.id, status });
      const nextDay = result.next?.day;
      const when = nextDay ? (nextDay === addDays(today, 1) ? t("tomorrow") : t("on {day}", { day: dayLong(nextDay) })) : null;
      if (status === "done") toast(when ? t("Done. The next one is {when}.", { when }) : t("Done. Nice work."));
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setPending((p) => {
        const next = { ...p };
        delete next[task.id];
        return next;
      });
    }
  }

  return (
    <>
      <ul className="task-list">
        {tasks.map((task) => {
          const done = pending[task.id] ?? task.status === "done";
          const inbox = task.when === "inbox" && task.status !== "done";
          const fromCapture = task.source === "capture";
          return (
            <li key={task.id} className={`task-row${task.status === "done" ? " is-done" : ""}${inbox ? " task-row--inbox" : ""}`} {...(sortable ? reorder.rowProps(task.id) : {})}>
              {sortable ? (
                <button type="button" className="drag-handle" {...reorder.handleProps(task.id, task.title)}>
                  <Icon name="drag" size={16} />
                </button>
              ) : !inbox ? (
                <span className="drag-handle drag-handle--empty" aria-hidden="true" />
              ) : null}
              {task.status === "letGo" ? (
                <span className="task-row__check" aria-hidden="true" />
              ) : (
                <input
                  type="checkbox"
                  className="task-row__check"
                  checked={done}
                  onChange={() => toggle(task)}
                  aria-label={task.status === "done" ? t("Done: {title}. Untick to bring it back.", { title: task.title }) : t("Mark done: {title}", { title: task.title })}
                />
              )}
              <div className="task-row__body">
                <span>
                  {task.status === "done" ? (
                    <span className="task-row__title">{task.title}</span>
                  ) : (
                    <Link to={`/tasks/${task.id}`} className="task-row__title">
                      {task.title}
                    </Link>
                  )}
                  {inbox && fromCapture && <span className="small muted"> · {t("from a capture at {time}", { time: timeOfDay(task.createdAt) })}</span>}
                </span>
                {!bare && <TaskMeta task={task} lists={lists} today={today} compact={compact} paused={paused[task.id]} />}
              </div>
              {inbox && (
                <Button size="sm" onClick={() => onSchedule(task)}>
                  {t("Schedule")}
                </Button>
              )}
              {task.status === "letGo" && (
                <Button size="sm" onClick={() => change.mutate({ id: task.id, status: "todo" })}>
                  {t("Bring it back")}
                </Button>
              )}
              {!bare && <IconButton icon="trash" label={t("Delete {title}", { title: task.title })} className="task-row__delete" onClick={() => setDeleting(task)} />}
            </li>
          );
        })}
      </ul>
      <Dialog
        open={deleting !== null}
        title={t("Delete this task?")}
        onClose={() => setDeleting(null)}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>{t("Keep it")}</Button>
            <Button variant="danger" busy={remove.isPending} busyLabel={t("Deleting…")} onClick={confirmDelete}>
              {t("Delete task")}
            </Button>
          </>
        }
      >
        <div className="stack-sm">
          <p className="strong">{deleting?.title}</p>
          <p>{t('This removes the task and its steps. If you only want it out of your plans, use "Let it go for now" instead.')}</p>
        </div>
      </Dialog>
    </>
  );
}

const COLUMNS: { status: Status; label: string }[] = [
  { status: "todo", label: "To do" },
  { status: "doing", label: "In progress" },
  { status: "done", label: "Done" },
];

function Board({ tasks, lists }: { tasks: Task[]; lists: TaskList[] | undefined }) {
  const t = useT();
  const { change } = useTaskMutations();
  const toast = useToast();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<Status | null>(null);

  function moveTo(task: Task, status: Status) {
    if (task.status === status) return;
    change.mutate(
      { id: task.id, status },
      { onSuccess: () => toast(t("Moved to {column}", { column: t(COLUMNS.find((c) => c.status === status)?.label ?? "") })), onError: (err) => toast(errorMessage(err), "error") },
    );
  }

  function onKey(e: KeyboardEvent, task: Task) {
    const index = COLUMNS.findIndex((c) => c.status === task.status);
    if (e.key === "ArrowRight" && index < COLUMNS.length - 1) moveTo(task, COLUMNS[index + 1].status);
    if (e.key === "ArrowLeft" && index > 0) moveTo(task, COLUMNS[index - 1].status);
  }

  return (
    <section aria-labelledby="board-title" className="stack-sm">
      <h2 id="board-title" className="section-line board-heading">
        <span className="strong">{t("Board view")}</span> <span className="small muted">· {t("the same tasks as columns, drag between them")}</span>
      </h2>
      <div className="board">
        {COLUMNS.map((col) => {
          const items = tasks.filter((x) => x.status === col.status);
          return (
            <section
              key={col.status}
              className="board__col"
              aria-label={`${t(col.label)}, ${items.length}`}
              data-drop-target={over === col.status ? "true" : undefined}
              onDragOver={(e: DragEvent) => {
                if (!dragging) return;
                e.preventDefault();
                setOver(col.status);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                const task = tasks.find((x) => x.id === dragging);
                if (task) moveTo(task, col.status);
                setDragging(null);
                setOver(null);
              }}
            >
              <h3 className="board__title">
                {t(col.label)} · {items.length}
              </h3>
              <ul className="stack-sm">
                {items.map((task) => {
                  const done = task.status === "done";
                  const name = listName(lists, task.listId);
                  const minutes = taskMinutes(task);
                  return (
                    <li key={task.id}>
                      <div
                        className={`board__card${done ? " is-done" : ""}`}
                        draggable
                        tabIndex={0}
                        aria-label={t("{title}. Use the left and right arrow keys to move it between columns.", { title: task.title })}
                        onDragStart={(e) => {
                          setDragging(task.id);
                          e.dataTransfer.setData("text/plain", task.id);
                        }}
                        onDragEnd={() => setDragging(null)}
                        onKeyDown={(e) => onKey(e, task)}
                      >
                        {done ? <span>{task.title}</span> : <Link to={`/tasks/${task.id}`}>{task.title}</Link>}
                        {!done && (name || minutes) && (
                          <span className={`board__meta cat-text--${listColour(lists, task)}`}>
                            {[name ? t(name) : null, task.steps.length ? t("{done} of {n} steps", { done: task.steps.filter((s) => s.done).length, n: task.steps.length }) : minutes ? duration(minutes) : null]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </section>
  );
}

/** Upcoming and Done show their tasks under small day headings. */
function Grouped({ groups, children }: { groups: { key: string; label: string; tasks: Task[] }[]; children: (tasks: Task[]) => ReactNode }) {
  return (
    <>
      {groups.map((g) => (
        <div key={g.key} className="task-group">
          <h3 className="eyebrow task-group__title">{g.label}</h3>
          {children(g.tasks)}
        </div>
      ))}
    </>
  );
}

function SectionTitle({ id, title, note }: { id: string; title: string; note?: string }) {
  return (
    <h2 id={id} className="card__title section-line">
      {title}
      {note && <span className="small muted section-line__note"> · {note}</span>}
    </h2>
  );
}

export function TasksPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const listId = params.get("list");
  const view: View = listId ? "all" : ((params.get("view") as View) || "today");
  const filterList = params.get("filter");
  const mode = params.get("mode") === "board" ? "board" : "list";
  const tag = params.get("tag");
  const sort = (params.get("sort") as Sort) || "mine";
  const suggestion = params.get("suggestion");
  const { data: summary } = useSummary();
  const { data: lists } = useLists();
  const tasksQuery = useTasks(view, listId ?? filterList, null);
  const inboxQuery = useTasks("inbox", filterList, null);
  const focus = useFocus();
  const [scheduling, setScheduling] = useState<Task | null>(null);
  const today = summary?.today ?? todayString();

  function set(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  }

  const all = tasksQuery.data ?? [];
  const tags = Array.from(new Set(all.flatMap((x) => x.tags))).sort();
  const shown = sortTasks(tag ? all.filter((x) => x.tags.includes(tag)) : all, sort);
  const open = shown.filter((x) => x.status !== "done");
  const done = shown.filter((x) => x.status === "done");
  const sortable = sort === "mine" && !tag && view !== "done" && view !== "upcoming";

  // Paused focus timers show on their task: "Paused · 12:10 left".
  const paused: Record<string, string> = {};
  for (const timer of [focus.data?.current, ...(focus.data?.others ?? [])]) {
    if (timer?.taskId && timer.state === "paused") paused[timer.taskId] = countdown(Math.max(0, Math.round(secondsLeft(timer))));
  }

  const listTitle = listId ? listName(lists, listId) : null;
  const filterName = filterList ? listName(lists, filterList) : null;
  const inboxTasks = sortTasks(tag ? (inboxQuery.data ?? []).filter((x) => x.tags.includes(tag)) : (inboxQuery.data ?? []), sort);

  function upcomingGroups() {
    const byDay = new Map<string, Task[]>();
    for (const task of shown) byDay.set(task.day ?? "", [...(byDay.get(task.day ?? "") ?? []), task]);
    // Tomorrow, then the days of the coming week by name, then later days with their month.
    const label = (day: string) =>
      day === addDays(today, 1)
        ? t("Tomorrow")
        : day < addDays(today, 7)
          ? asDate(day).toLocaleDateString(currentLocale(), { weekday: "long", day: "numeric" })
          : dayLong(day);
    return [...byDay.entries()].map(([day, items]) => ({ key: day, label: label(day), tasks: items }));
  }

  function doneGroups() {
    const weekStart = summary?.weekStart ?? addDays(today, -6);
    const named = [
      { key: "today", label: t("Today"), tasks: [] as Task[] },
      { key: "yesterday", label: t("Yesterday"), tasks: [] as Task[] },
      { key: "week", label: t("Earlier this week"), tasks: [] as Task[] },
      { key: "older", label: t("Before this week"), tasks: [] as Task[] },
    ];
    for (const task of shown) {
      const day = task.doneAt ? zoneDay(task.doneAt) : today;
      const group = day === today ? 0 : day === addDays(today, -1) ? 1 : day >= weekStart ? 2 : 3;
      named[group].tasks.push(task);
    }
    return named.filter((g) => g.tasks.length);
  }

  const rows = (items: Task[], opts: { compact?: boolean; sortable?: boolean; bare?: boolean } = {}) => (
    <TaskRows tasks={items} lists={lists} today={today} sortable={opts.sortable ?? sortable} compact={opts.compact ?? true} bare={opts.bare} onSchedule={setScheduling} paused={paused} />
  );

  function body() {
    if (tasksQuery.isLoading) return <LoadingState label={t("Loading your tasks")} />;
    if (tasksQuery.isError) return <ErrorState error={tasksQuery.error} onRetry={() => tasksQuery.refetch()} />;
    if (mode === "board") return <Board tasks={shown.filter((x) => x.status !== "letGo")} lists={lists} />;

    if (listId) {
      const list = lists?.find((l) => l.id === listId);
      return (
        <section className="card" aria-labelledby="task-section-title">
          <div className="list-head">
            <SectionTitle id="task-section-title" title={t("{list} list", { list: t(listTitle ?? "") })} note={open.length ? (open.length === 1 ? t("1 task") : t("{n} tasks", { n: open.length })) : t("new list")} />
            {list && <ListActions key={list.id} list={list} onDeleted={() => set({ list: null })} />}
          </div>
          {open.length ? (
            rows(open)
          ) : (
            <EmptyState title={t("Nothing here yet.")}>
              <p>{t("Type a task in the box above and press Enter. It goes into this list.")}</p>
            </EmptyState>
          )}
        </section>
      );
    }

    if (view === "today") {
      return (
        <>
          <section className="card" aria-labelledby="task-section-title">
            <SectionTitle id="task-section-title" title={t("Today")} note={filterName ? t("{list} only", { list: t(filterName) }) : undefined} />
            {shown.length ? (
              <>
                {rows(open, { compact: false })}
                {done.length > 0 && rows(done, { compact: false, sortable: false })}
              </>
            ) : (
              <EmptyState title={t("Nothing on today yet")}>
                <p>
                  {t("Add a task above, or use Plan My Day to pick what fits.")} <Link to="/plan">{t("Plan My Day")}</Link>
                </p>
              </EmptyState>
            )}
          </section>
          {inboxTasks.length > 0 && (
            <section className="card" aria-labelledby="inbox-section-title">
              <SectionTitle id="inbox-section-title" title={t("Inbox")} note={t("not scheduled yet")} />
              {rows(inboxTasks, { sortable: false, bare: true })}
            </section>
          )}
        </>
      );
    }

    const notes: Record<string, string> = {
      inbox: t("not scheduled yet"),
      upcoming: t("every day after today"),
      anytime: t("no set time, do them when it suits you"),
      done: t("{n} this week", { n: summary?.views.done ?? 0 }),
      letGo: t("hidden from your plans"),
    };
    const titles: Record<string, string> = { inbox: "Inbox", upcoming: "Upcoming", anytime: "Anytime", done: "Done", letGo: "Let go for now" };
    return (
      <section className="card" aria-labelledby="task-section-title">
        <SectionTitle id="task-section-title" title={t(titles[view] ?? "Tasks")} note={notes[view]} />
        {shown.length === 0 ? (
          <EmptyState title={t("Nothing here")}>
            <p>{view === "inbox" ? t("New tasks land here until you give them a day.") : t("Tasks will show here when there are some.")}</p>
          </EmptyState>
        ) : view === "upcoming" ? (
          <Grouped groups={upcomingGroups()}>{(items) => rows(items, { sortable: false })}</Grouped>
        ) : view === "done" ? (
          <>
            <Grouped groups={doneGroups()}>{(items) => rows(items, { sortable: false })}</Grouped>
            <p className="small muted done-note">{t("Nothing is ever marked late. Unfinished tasks move forward by themselves.")}</p>
          </>
        ) : (
          rows(shown)
        )}
      </section>
    );
  }

  const listOptions = [{ value: "", label: t("All lists") }, ...(lists ?? []).map((l) => ({ value: l.id, label: t(l.name), swatch: l.colour }))];
  const tagOptions = [{ value: "", label: t("Any tag") }, ...tags.map((x) => ({ value: x, label: `#${x}` }))];
  const sortOptions = (Object.keys(SORT_LABEL) as Sort[]).map((s) => ({ value: s, label: t(SORT_LABEL[s]) }));

  return (
    <div className="stack">
      <PageHeader
        title={t("Tasks")}
        description={t("Everything you need to do, in one place. Drag to change the order.")}
        actions={
          <>
            <LinkButton to="/brain-dump">{t("Brain dump")}</LinkButton>
            <LinkButton to={listId ? `/tasks/new?list=${listId}` : "/tasks/new"} variant="primary" icon="plus">
              {t("Add task")}
            </LinkButton>
          </>
        }
      />
      <div className="tasks-layout">
        <TaskSubNav view={view} listId={listId} onPick={(v, l) => set({ view: l ? null : v === "today" ? null : v, list: l, tag: null, filter: null, suggestion: null })} />
        <div className="stack tasks-main">
          <div className="tasks-toolbar">
            <div className="seg" role="group" aria-label={t("Show as")}>
              <button type="button" aria-pressed={mode === "list"} onClick={() => set({ mode: null })}>
                {t("List")}
              </button>
              <button type="button" aria-pressed={mode === "board"} onClick={() => set({ mode: "board" })}>
                {t("Board")}
              </button>
            </div>
            <div className="tasks-toolbar__filters">
              {!listId && (
                <MenuButton menuLabel={t("Show one list")} label={filterName ? t(filterName) : t("All lists")} value={filterList ?? ""} options={listOptions} onChange={(v) => set({ filter: v || null })} className={filterList ? "is-on" : undefined} />
              )}
              <MenuButton menuLabel={t("Show one tag")} label={tag ? `#${tag}` : t("Any tag")} value={tag ?? ""} options={tagOptions} onChange={(v) => set({ tag: v || null })} className={tag ? "is-on" : undefined} />
              <MenuButton menuLabel={t("Sort")} label={t("Sort: {how}", { how: t(SORT_LABEL[sort]).toLowerCase() })} value={sort} options={sortOptions} onChange={(v) => set({ sort: v === "mine" ? null : v })} className={sort !== "mine" ? "is-on" : undefined} />
            </div>
          </div>
          {view !== "done" && view !== "letGo" && <QuickAdd listId={listId} />}
          {mode === "list" && (view === "today" || suggestion) && !listId && <SuggestionCards include={suggestion} today={today} />}
          {body()}
        </div>
      </div>
      <ScheduleDialog key={scheduling?.id ?? "none"} task={scheduling} today={today} onClose={() => setScheduling(null)} />
    </div>
  );
}
