import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";

export interface AssistStatus {
  aiAvailable: boolean;
  aiOn: boolean;
  speech: boolean;
}

/** Whether the AI helper is set up on the server and turned on by this student. */
export function useAssistStatus() {
  return useQuery({ queryKey: ["assist-status"], queryFn: () => api<AssistStatus>("/assist/status"), staleTime: 60_000, refetchOnWindowFocus: true });
}

export interface SuggestedTask {
  title: string;
  list: string | null;
  minutes: number | null;
  day: string | null;
  /** A set time on that day, "15:00". Without one the task waits for a free slot that day. */
  time?: string | null;
  deadline: string | null;
  anytime: boolean;
  note: string | null;
  duplicateOf?: { id: string; title: string } | null;
}

export interface DumpResult {
  tasks: SuggestedTask[];
  madeBy: "ai" | "rules";
}

export interface ReviseResult extends DumpResult {
  reply: string;
}

// ---------- Write with Boost ----------
export type WriteMode = "draft" | "rewrite" | "reply" | "ask" | "prepare";
export type Channel = "email" | "chat" | "text";
export type WriteTone = "direct" | "warm" | "friendly" | "neutral" | "formal" | "softer";
export type WriteLength = "short" | "medium" | "detailed";
export type Tweak = "shorter" | "even-shorter" | "formal" | "clearer" | "softer" | "direct" | "warmer" | "bullets" | "again";
export type Sound = "formal" | "softer" | "direct" | "shorter" | "clearer";
export type ReplyAnswer = "yes" | "yes-but" | "no" | "more-time" | "question";
export type Sure = "sure" | "fairly sure" | "not sure";

export interface WriteRequest {
  mode: WriteMode;
  channel?: Channel;
  audience?: string | null;
  goal?: string | null;
  tone?: WriteTone | null;
  toneWords?: string | null;
  length?: WriteLength | null;
  lengthWords?: string | null;
  text?: string | null;
  /** Words read from photos and PDFs the student added, as background. */
  context?: string | null;
  previous?: string | null;
  tweak?: Tweak | null;
  instruction?: string | null;
  points?: string[] | null;
  sounds?: Sound[] | null;
  keepWords?: boolean;
  answer?: ReplyAnswer | null;
  answerWords?: string | null;
  when?: string | null;
  worries?: string[] | null;
}

export interface Asking {
  request: string;
  when: string | null;
  /** "17:00" when the message wants an answer by a time today. */
  by: string | null;
  kind: "request" | "question" | "information" | "invitation" | "feedback" | "complaint";
  sure: Sure;
  note: string | null;
}

export interface WriteResult {
  mode: WriteMode;
  reply: string | null;
  whatBoostDid: string[];
  madeBy: "ai";
  draft?: string;
  subject?: string | null;
  points?: string[];
  changes?: string[];
  words?: { was: string; now: string }[];
  howItMayRead?: string | null;
  sure?: Sure;
  inPerson?: string[];
  asking?: Asking;
  opening?: string;
  questions?: { q: string; a: string }[];
  pause?: string[];
  firstLine?: string | null;
}

export function writeWithBoost(req: WriteRequest): Promise<WriteResult> {
  return api<WriteResult>("/assist/write", { method: "POST", body: req as unknown as Record<string, unknown> });
}

/** The version the student chose to keep, one per mode. */
export interface SavedDraft {
  mode: WriteMode;
  subject: string | null;
  text: string;
  audience: string | null;
  savedAt: string;
}

export function useSavedDraft(mode: WriteMode, enabled = true) {
  return useQuery({ queryKey: ["saved-draft", mode], queryFn: () => api<SavedDraft | null>(`/assist/drafts/${mode}`), enabled, staleTime: Infinity });
}

export function useDraftKeeper(mode: WriteMode) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: { subject?: string | null; text: string; audience?: string | null }) => api<SavedDraft>(`/assist/drafts/${mode}`, { method: "PUT", body }),
    onSuccess: (saved) => qc.setQueryData(["saved-draft", mode], saved),
  });
  const forget = useMutation({
    mutationFn: () => api<null>(`/assist/drafts/${mode}`, { method: "DELETE" }),
    onSuccess: () => qc.setQueryData(["saved-draft", mode], null),
  });
  return { save, forget };
}

/** Saying a few words instead of typing: the recording is turned into text on Boost's server. */
export async function transcribeVoiceNote(blob: Blob, signal?: AbortSignal): Promise<{ text: string; seconds: number }> {
  const type = blob.type || "audio/webm";
  const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") || type.includes("aac") ? "m4a" : type.includes("wav") ? "wav" : "webm";
  const form = new FormData();
  form.append("file", blob, `voice.${ext}`);
  return api("/assist/transcribe", { method: "POST", body: form, signal });
}

/** The words in a photo of notes, or in a screenshot of a message. The picture isn't kept. */
export async function readPicture(file: File, kind: "notes" | "message" = "notes"): Promise<{ text: string; lines: number; app?: string | null; from?: string | null }> {
  const form = new FormData();
  form.append("file", file);
  return api(`/assist/read-photo?kind=${kind}`, { method: "POST", body: form });
}
