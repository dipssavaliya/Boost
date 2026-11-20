import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { keys as taskKeys, type Colour, type Difficulty, type Priority, type Task } from "./tasks";

export type TemplateKind = "template" | "routine";
export type TemplateWhen = "timed" | "allDay" | "anytime";

export interface TemplateStep {
  id: string;
  title: string;
  minutes: number | null;
  difficulty: Difficulty | null;
}

export interface Template {
  id: string;
  kind: TemplateKind;
  name: string;
  notes: string | null;
  listId: string | null;
  colour: Colour | null;
  icon: string | null;
  tags: string[];
  priority: Priority;
  difficulty: Difficulty | null;
  when: TemplateWhen;
  /** 0 = Monday ... 6 = Sunday. Empty means any day. */
  weekdays: number[];
  startMinute: number | null;
  minutes: number | null;
  repeat: boolean;
  deadlineMinute: number | null;
  reminders: number[];
  emailReminders: boolean;
  steps: TemplateStep[];
  lastMadeFor: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TemplateDraft = Omit<Template, "id" | "steps" | "lastMadeFor" | "createdAt" | "updatedAt"> & {
  steps: { title: string; minutes: number | null; difficulty: Difficulty | null }[];
};

export const templateKeys = {
  all: ["templates"] as const,
  one: (id: string) => ["templates", id] as const,
};

export function useTemplates() {
  return useQuery({ queryKey: templateKeys.all, queryFn: () => api<Template[]>("/templates"), staleTime: 30_000 });
}

export function useTemplate(id: string | undefined) {
  return useQuery({ queryKey: templateKeys.one(id ?? ""), queryFn: () => api<Template>(`/templates/${id}`), enabled: Boolean(id) });
}

export function useTemplateMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: templateKeys.all });
  return {
    create: useMutation({
      mutationFn: (body: TemplateDraft) => api<Template>("/templates", { method: "POST", body }),
      onSuccess: refresh,
    }),
    change: useMutation({
      mutationFn: ({ id, ...body }: Partial<TemplateDraft> & { id: string }) => api<Template>(`/templates/${id}`, { method: "PATCH", body }),
      onSuccess: (t) => {
        qc.setQueryData(templateKeys.one(t.id), t);
        void refresh();
      },
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/templates/${id}`, { method: "DELETE" }),
      onSuccess: refresh,
    }),
    use: useMutation({
      mutationFn: ({ id, day }: { id: string; day?: string }) => api<{ template: Template; task: Task }>(`/templates/${id}/use`, { method: "POST", body: { day } }),
      onSuccess: () => {
        void refresh();
        void qc.invalidateQueries({ queryKey: taskKeys.all });
      },
    }),
  };
}

const DAY_NAMES = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
const DAY_ONE = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "Fridays", "Weekdays", "Every day", "Mondays and Thursdays" (English source text, translated by the caller). */
export function daysLabel(days: number[]): { text: string; vars?: Record<string, string> } {
  const sorted = [...days].sort();
  if (!sorted.length || sorted.length === 7) return { text: "Any day" };
  if (sorted.join() === "0,1,2,3,4") return { text: "Weekdays" };
  if (sorted.join() === "5,6") return { text: "Weekends" };
  if (sorted.length === 1) return { text: DAY_NAMES[sorted[0]] };
  return { text: "{days}", vars: { days: sorted.map((d) => DAY_NAMES[d]).join(", ") } };
}

/** What "Repeat" says for these days: "Every week on Friday", "Every weekday", "Every day". */
export function repeatDaysLabel(days: number[]): { text: string; vars?: Record<string, string> } {
  const sorted = [...days].sort();
  if (!sorted.length || sorted.length === 7) return { text: "Every day" };
  if (sorted.join() === "0,1,2,3,4") return { text: "Every weekday" };
  if (sorted.length === 1) return { text: "Every week on {day}", vars: { day: DAY_ONE[sorted[0]] } };
  return { text: "Every week on {day}", vars: { day: sorted.map((d) => DAY_ONE[d]).join(", ") } };
}
