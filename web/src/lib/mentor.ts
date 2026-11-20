import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface MentorOverview {
  students: { id: string; name: string; since: string }[];
  reports: { id: string; studentName: string; weekStart: string; sentAt: string; readAt: string | null }[];
}

export interface MentorReport {
  id: string;
  studentName: string;
  weekStart: string;
  sentAt: string;
  readAt: string | null;
  markdown: string;
}

export const mentorKey = ["mentor"] as const;

export function useMentor(enabled = true) {
  return useQuery({ queryKey: mentorKey, queryFn: () => api<MentorOverview>("/mentor"), enabled, refetchInterval: 60_000 });
}

export function useMentorReport(id: string | undefined) {
  return useQuery({ queryKey: ["mentor", "report", id ?? ""], queryFn: () => api<MentorReport>(`/mentor/reports/${id}`), enabled: Boolean(id) });
}
