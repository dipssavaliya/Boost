import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { clock, tr } from "./format";
import type { Translate } from "./i18n";

export type Colour = "work" | "school" | "personal" | "health" | "grey";
export type Priority = "high" | "medium" | "low";
export type Difficulty = "easy" | "medium" | "hard";
export type Status = "todo" | "doing" | "done" | "letGo";
export type When = "inbox" | "timed" | "allDay" | "anytime";
export type View = "inbox" | "today" | "upcoming" | "anytime" | "done" | "letGo" | "all";

export interface Step {
  id: string;
  title: string;
  minutes: number | null;
  difficulty: Difficulty | null;
  done: boolean;
}

export interface Repeat {
  rule: "none" | "daily" | "weekdays" | "weekly" | "monthly";
  weekdays: number[];
}

export interface Task {
  id: string;
  title: string;
  notes: string | null;
  listId: string | null;
  when: When;
  day: string | null;
  startMinute: number | null;
  minutes: number | null;
  priority: Priority;
  prioritySuggestion: { value: Priority; reason: string } | null;
  difficulty: Difficulty | null;
  status: Status;
  tags: string[];
  colour: Colour | null;
  icon: string | null;
  steps: Step[];
  repeat: Repeat;
  deadline: string | null;
  reminders: number[];
  emailReminders: boolean;
  movedFrom: string | null;
  order: number;
  source: string;
  meetingId: string | null;
  templateId: string | null;
  createdAt: string;
  updatedAt: string;
  doneAt: string | null;
}

export interface TaskList {
  id: string;
  name: string;
  colour: Colour;
  order: number;
  builtIn: boolean;
}

export interface Summary {
  today: string;
  views: Record<string, number>;
  lists: Record<string, number>;
  /** Monday of this week, for "23 this week". */
  weekStart: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  /** The day it is shown on. */
  day: string | null;
  description: string | null;
  /** Other web addresses in the description or place (the join link is joinUrl). */
  links: string[];
  /** Added in Boost, so it can be changed or deleted here. */
  editable: boolean;
  start: number;
  end: number;
  allDay: boolean;
  provider: string;
  source: string;
  calendar: string | null;
  location: string | null;
  joinUrl: string | null;
  icon: string | null;
  tags: string[];
  colour: Colour | null;
  steps: { id: string; title: string; done: boolean }[];
}

/** The latest change Boost made to the plan by itself, shown once on Calendar. */
export interface ReshuffleNote {
  id: string;
  kind: "extend" | "later" | "tomorrow";
  title: string;
  minutes: number;
  was: number;
  moved: number;
  createdAt: string;
}

export interface Block {
  key: string;
  kind: "task" | "break" | "rest" | "gap" | "event";
  start: number;
  end: number;
  minutes: number;
  fixed: boolean;
  afterFinish: boolean;
  label: string | null;
  task: Task | null;
  event: CalendarEvent | null;
}

export interface PlanSettings {
  start: number;
  finish: number;
  buffer: number;
  restEvery: number;
  restMinutes: number;
}

export interface Plan {
  day: string;
  today: string;
  isToday: boolean;
  settings: PlanSettings;
  blocks: Block[];
  anytime: Task[];
  workload: {
    workMinutes: number;
    breakMinutes: number;
    windowMinutes: number;
    freeMinutes: number;
    level: "comfortable" | "full" | "too_much";
    endsAt: number;
    message: string;
  };
  saved: boolean;
  movedCount: number;
  allDayEvents: CalendarEvent[];
}

export interface Reshuffle {
  id: string;
  message: string;
  /** The same sentence as a template, for showing it in the student's language. "time" is a minute of the day. */
  template?: string;
  values?: Record<string, string | number>;
}

/** A change Boost made to the plan, in the student's language. */
export function reshuffleMessage(t: Translate, change: Reshuffle): string {
  if (!change.template) return t(change.message);
  const values = Object.fromEntries(Object.entries(change.values ?? {}).map(([k, v]) => [k, k === "time" && typeof v === "number" ? clock(v) : v]));
  return t(change.template, values);
}

export interface Candidates {
  day: string;
  moved: Task[];
  planned: Task[];
  dueSoon: Task[];
  inboxAndAnytime: Task[];
  settings: PlanSettings;
}

export interface CalendarDay {
  day: string;
  blocks: Block[];
  allDay: Task[];
  allDayEvents: CalendarEvent[];
}

export interface CalendarData {
  start: string;
  days: CalendarDay[];
  unscheduled: Task[];
}

/** Total time: the task's own length, or the sum of its steps. */
export function taskMinutes(task: Task): number | null {
  if (task.minutes) return task.minutes;
  const steps = task.steps.filter((s) => s.minutes);
  return steps.length ? steps.reduce((sum, s) => sum + (s.minutes ?? 0), 0) : null;
}

export const keys = {
  all: ["tasks"] as const,
  view: (view: View, listId?: string | null, tag?: string | null) => ["tasks", "view", view, listId ?? "", tag ?? ""] as const,
  summary: ["tasks", "summary"] as const,
  lists: ["lists"] as const,
  task: (id: string) => ["tasks", "one", id] as const,
  plan: (day: string) => ["tasks", "plan", day] as const,
  calendar: (start: string, days: number) => ["tasks", "calendar", start, days] as const,
  candidates: (day: string) => ["tasks", "candidates", day] as const,
};

export function useLists() {
  return useQuery({ queryKey: keys.lists, queryFn: () => api<TaskList[]>("/lists"), staleTime: 60_000 });
}

export function useSummary() {
  return useQuery({ queryKey: keys.summary, queryFn: () => api<Summary>("/tasks/summary") });
}

export function useTasks(view: View, listId?: string | null, tag?: string | null) {
  const params = new URLSearchParams({ view });
  if (listId) params.set("listId", listId);
  if (tag) params.set("tag", tag);
  return useQuery({ queryKey: keys.view(view, listId, tag), queryFn: () => api<Task[]>(`/tasks?${params}`) });
}

export function useTask(id: string | undefined) {
  return useQuery({ queryKey: keys.task(id ?? ""), queryFn: () => api<Task>(`/tasks/${id}`), enabled: Boolean(id) });
}

export function usePlan(day: string) {
  return useQuery({ queryKey: keys.plan(day), queryFn: () => api<Plan>(`/plans/${day}`) });
}

/** Everything a task change can affect is under the "tasks" key, so one refresh keeps every screen right. */
export function useTaskMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: keys.all });
  const create = useMutation({
    mutationFn: (body: Omit<Partial<Task>, "steps"> & { title: string; steps?: Partial<Step>[] }) => api<Task>("/tasks", { method: "POST", body }),
    onSuccess: refresh,
  });
  const change = useMutation({
    mutationFn: ({ id, ...body }: Partial<Task> & { id: string }) => api<{ task: Task; next: Task | null }>(`/tasks/${id}`, { method: "PATCH", body }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/tasks/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  const order = useMutation({
    mutationFn: (ids: string[]) => api("/tasks/order", { method: "POST", body: { ids } }),
    onSuccess: refresh,
  });
  return { create, change, remove, order, refresh };
}

export function useStepMutations(taskId: string) {
  const qc = useQueryClient();
  const done = (task: Task) => {
    qc.setQueryData(keys.task(taskId), task);
    void qc.invalidateQueries({ queryKey: keys.all });
  };
  return {
    add: useMutation({
      mutationFn: (steps: { title: string; minutes?: number | null; difficulty?: Difficulty | null }[]) =>
        api<Task>(`/tasks/${taskId}/steps`, { method: "POST", body: { steps } }),
      onSuccess: done,
    }),
    change: useMutation({
      mutationFn: ({ id, ...body }: Partial<Step> & { id: string }) => api<Task>(`/tasks/${taskId}/steps/${id}`, { method: "PATCH", body }),
      // Show the tick straight away; the server's answer replaces it a moment later.
      onMutate: ({ id, ...body }) => {
        const current = qc.getQueryData<Task>(keys.task(taskId));
        if (current) qc.setQueryData(keys.task(taskId), { ...current, steps: current.steps.map((s) => (s.id === id ? { ...s, ...body } : s)) });
        return { current };
      },
      onError: (_err, _vars, ctx) => {
        if (ctx?.current) qc.setQueryData(keys.task(taskId), ctx.current);
      },
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<Task>(`/tasks/${taskId}/steps/${id}`, { method: "DELETE" }),
      onSuccess: done,
    }),
    order: useMutation({
      mutationFn: (ids: string[]) => api<Task>(`/tasks/${taskId}/steps/order`, { method: "POST", body: { ids } }),
      onSuccess: done,
    }),
  };
}

export const COLOURS: { value: Colour; label: string }[] = [
  { value: "work", label: "Blue" },
  { value: "school", label: "Violet" },
  { value: "personal", label: "Green" },
  { value: "health", label: "Clay" },
  { value: "grey", label: "Grey" },
];

export function listColour(lists: TaskList[] | undefined, task: Task): Colour {
  return task.colour ?? lists?.find((l) => l.id === task.listId)?.colour ?? "grey";
}

/** The list's name; the lists Boost starts you with follow the language setting. */
export function listName(lists: TaskList[] | undefined, id: string | null): string | null {
  const name = lists?.find((l) => l.id === id)?.name;
  return name ? tr(name) : null;
}

export const REPEAT_LABEL: Record<Repeat["rule"], string> = {
  none: "Does not repeat",
  daily: "Every day",
  weekdays: "Every weekday",
  weekly: "Every week",
  monthly: "Every month",
};

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function repeatLabel(repeat: Repeat): string {
  if (repeat.rule === "weekly" && repeat.weekdays.length) return `Every ${repeat.weekdays.map((d) => WEEKDAYS[d]).join(", ")}`;
  return REPEAT_LABEL[repeat.rule];
}
