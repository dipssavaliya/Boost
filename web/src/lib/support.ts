import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export type FileKind = "routine" | "script" | "project" | "notes" | "other";

export interface MyFile {
  id: string;
  name: string;
  original: string;
  kind: FileKind;
  typeName: string;
  ext: string;
  size: number;
  mime: string | null;
  tags: string[];
  starred: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FilePreview {
  kind: "pdf" | "image" | "blocks" | "table" | "none";
  blocks: { type: "p" | "h" | "li"; text: string }[];
  rows: string[][];
}

/** The part of Boost a problem is about. */
export type SupportArea = "signing-in" | "today-tasks" | "calendar" | "meetings" | "writing" | "focus" | "files" | "settings" | "other";

/** A problem with Boost itself, sent to the support team. */
export interface SupportRequest {
  id: string;
  reference: string;
  area: SupportArea;
  summary: string;
  details: string;
  tried: string | null;
  status: "sent" | "in-progress" | "solved";
  /** False when Boost couldn't email the support team (email isn't set up on this server). */
  emailed: boolean | null;
  createdAt: string;
}

/** The last page someone was on before Ask for help, for the support team. Kept only in this browser tab. */
export const LAST_PAGE_KEY = "boost-last-page";

export function rememberPage(pathname: string) {
  if (pathname.startsWith("/support/help")) return;
  try {
    sessionStorage.setItem(LAST_PAGE_KEY, pathname);
  } catch {
    // Private windows may block storage; the page is then simply not sent.
  }
}

export const supportKeys = {
  files: ["support", "files"] as const,
  file: (id: string) => ["support", "files", id] as const,
  preview: (id: string) => ["support", "files", id, "preview"] as const,
  requests: ["support", "requests"] as const,
};

export function useFiles() {
  return useQuery({ queryKey: supportKeys.files, queryFn: () => api<MyFile[]>("/support/files") });
}

export function useFile(id: string | undefined) {
  return useQuery({ queryKey: supportKeys.file(id ?? ""), queryFn: () => api<MyFile>(`/support/files/${id}`), enabled: Boolean(id) });
}

export function useFilePreview(id: string | undefined) {
  return useQuery({ queryKey: supportKeys.preview(id ?? ""), queryFn: () => api<FilePreview>(`/support/files/${id}/preview`), enabled: Boolean(id) });
}

export function useSupportRequests() {
  return useQuery({ queryKey: supportKeys.requests, queryFn: () => api<SupportRequest[]>("/support/requests") });
}

export function useSupportAction<T = unknown>(refresh: readonly unknown[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = "PUT", body }: { path: string; method?: "PUT" | "POST" | "PATCH" | "DELETE"; body?: Record<string, unknown> | FormData }) =>
      api<T>(`/support${path}`, { method, body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: refresh }),
  });
}

/** "48 KB", "1.2 MB" */
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
