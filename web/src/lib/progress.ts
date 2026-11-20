import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export type Feeling = "great" | "good" | "okay" | "hard" | "very-hard";
export type Range = "week" | "month" | "internship";

export interface StepsLeft {
  id: string;
  title: string;
  stepsDone: number;
  steps: number;
  /** Set for a task with a set time. */
  startMinute?: number | null;
}

export interface EveningReview {
  day: string;
  tasksDone: number;
  focusMinutes: number;
  breaksTaken: number;
  breaksPlanned: number;
  done: string[];
  inProgress: StepsLeft[];
  moving: StepsLeft[];
  reflection: { feeling: Feeling | null; wentWell: string | null; hard: string | null; tomorrowNote: string | null; finishedAt: string | null };
  tomorrow: { day: string; events: { start: number; title: string; source: string }[]; tasks: number; minutes: number };
  streak: number;
  hasMentor: boolean;
  mentorName: string | null;
}

export interface Milestone {
  id: string;
  title: string;
  day: string;
  done: boolean;
}

export interface Trophy {
  key: string;
  title: string;
  icon: string;
  earned: boolean;
  count: number | null;
  goal: number | null;
}

export interface ProgressOverview {
  range: Range;
  today: string;
  bars: { label: string; start: string; value: number | null }[];
  insights: { kind: string; values: Record<string, number | string | null> }[];
  streak: number;
  days: { day: string; used: boolean; weekend: boolean }[];
  trophies: Trophy[];
  milestones: Milestone[];
}

export interface ReportData {
  student: string;
  weekStart: string;
  done: string[];
  inProgress: StepsLeft[];
  nextWeek: { title: string; due: string | null; day?: string }[];
  help: string[];
  wellbeing: { checkins: number; energy: "good" | "steady" | "low" | null } | null;
  mentorName: string | null;
}

export interface SharedReport {
  id: string;
  weekStart: string;
  sentAt: string;
  readAt: string | null;
  toName: string;
}

export const progressKeys = {
  all: ["progress"] as const,
  overview: (range: Range) => ["progress", "overview", range] as const,
  evening: ["progress", "evening"] as const,
  report: ["progress", "report"] as const,
  shared: ["progress", "shared"] as const,
};

export function useProgressOverview(range: Range) {
  return useQuery({ queryKey: progressKeys.overview(range), queryFn: () => api<ProgressOverview>(`/progress?range=${range}`) });
}

export function useEvening() {
  return useQuery({ queryKey: progressKeys.evening, queryFn: () => api<EveningReview>("/progress/evening") });
}

export function useReportData() {
  return useQuery({ queryKey: progressKeys.report, queryFn: () => api<ReportData>("/progress/report") });
}

export function useSharedReports() {
  return useQuery({ queryKey: progressKeys.shared, queryFn: () => api<SharedReport[]>("/progress/reports") });
}

export function useProgressAction<T = unknown>() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = "POST", body }: { path: string; method?: "POST" | "PUT" | "PATCH" | "DELETE"; body?: Record<string, unknown> }) =>
      api<T>(`/progress${path}`, { method, body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: progressKeys.all }),
  });
}
