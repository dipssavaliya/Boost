import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, authHeaders } from "./api";
import { working } from "./meetingFormat";
import { tr } from "./format";
import { holdAwake } from "./idle";

export type MeetingStatus = "uploading" | "uploaded" | "transcribing" | "paused" | "notes" | "ready" | "failed";
export type ToneLabel = "directive" | "constructive" | "joking" | "supportive" | "information";
export type ActionStatus = "todo" | "doing" | "done";

export interface Tone {
  label: ToneLabel;
  sure: boolean;
  why: string;
}

export interface Paragraph {
  id: string;
  start: number;
  end: number;
  text: string;
  speaker: string | null;
  tone: Tone | null;
}

export interface ActionItem {
  id: string;
  text: string;
  owner: string | null;
  due: string | null;
  status: ActionStatus;
  taskId: string | null;
}

export interface MeetingSummary {
  id: string;
  title: string;
  description: string | null;
  date: string;
  status: MeetingStatus;
  progress: number;
  /** Pause was pressed; Boost stops after the part it is on. */
  pauseRequested: boolean;
  /** Where a paused recording carries on from, in seconds. */
  resumeFrom: number | null;
  error: string | null;
  durationSec: number | null;
  peopleCount: number | null;
  actionCount: number;
  actionsForYou: number;
  audioKept: boolean;
  startedAt: string | null;
  readyAt: string | null;
  createdAt: string;
}

export interface Meeting extends MeetingSummary {
  options: { notes: boolean; tone: boolean; keepAudio: boolean };
  fileName: string | null;
  language: string | null;
  summary: string[];
  paragraphs: Paragraph[];
  actions: ActionItem[];
  madeBy: "ai" | "rules" | null;
  toneAvailable: boolean;
}

export { lengthLabel, stamp, timeLeft, TONES, working } from "./meetingFormat";

export const meetingKeys = {
  all: ["meetings"] as const,
  list: (q: string) => ["meetings", "list", q] as const,
  one: (id: string) => ["meetings", "one", id] as const,
};

export function useMeetings(q: string) {
  return useQuery({
    queryKey: meetingKeys.list(q),
    queryFn: () => api<MeetingSummary[]>(`/meetings${q ? `?q=${encodeURIComponent(q)}` : ""}`),
    refetchInterval: (query) => (query.state.data?.some((m) => working(m.status)) ? 3000 : false),
  });
}

export function useMeeting(id: string | undefined) {
  return useQuery({
    queryKey: meetingKeys.one(id ?? ""),
    queryFn: () => api<Meeting>(`/meetings/${id}`),
    enabled: Boolean(id),
    refetchInterval: (query) => (query.state.data && working(query.state.data.status) ? 3000 : false),
  });
}

/** Every change to a meeting returns the whole meeting, so the page updates from the answer. */
export function useMeetingChange(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path = "", method = "PATCH", body }: { path?: string; method?: "POST" | "PATCH" | "PUT" | "DELETE"; body?: Record<string, unknown> }) =>
      api<Meeting>(`/meetings/${id}${path}`, { method, body }),
    onSuccess: (meeting) => {
      qc.setQueryData(meetingKeys.one(id), meeting);
      qc.invalidateQueries({ queryKey: ["meetings", "list"] });
    },
  });
}

export interface NewRecording {
  file: Blob;
  fileName: string;
  title: string;
  description?: string;
  date: string;
  notes: boolean;
  tone: boolean;
  keepAudio: boolean;
  consent: boolean;
}

interface UploadStart {
  meeting: Meeting;
  upload: { url: string; method: string; headers: Record<string, string>; direct: boolean };
}

/** Sends the file with a progress bar (fetch can't report upload progress, so this uses XMLHttpRequest). */
function sendFile(target: UploadStart["upload"], file: Blob, headers: Record<string, string>, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(target.method, target.url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let data: { error?: { code?: string; message?: string } } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (xhr.status === 413 && !data?.error) reject(new ApiError(413, "too_big", tr("This file is too big. Try a shorter recording, or an audio-only file (MP3 or M4A).")));
      else reject(new ApiError(xhr.status, data?.error?.code ?? "error", data?.error?.message ?? tr("The upload didn't work. Please try again.")));
    };
    xhr.onerror = () => reject(new ApiError(0, "offline", tr("We can't reach Boost right now. Check your connection and try again.")));
    xhr.send(file);
  });
}

/**
 * Sends a recording in three steps: say what it is, send the file (straight to cloud storage when
 * Boost is hosted, so big recordings work), then tell Boost to start.
 */
export async function uploadMeeting(rec: NewRecording, onProgress: (percent: number) => void): Promise<Meeting> {
  // A long upload must not be cut off by "signed out when not used".
  const release = holdAwake();
  try {
    return await sendMeeting(rec, onProgress);
  } finally {
    release();
  }
}

async function sendMeeting(rec: NewRecording, onProgress: (percent: number) => void): Promise<Meeting> {
  const contentType = rec.file.type || "application/octet-stream";
  const start = await api<UploadStart>("/meetings/uploads", {
    method: "POST",
    body: {
      fileName: rec.fileName,
      size: rec.file.size,
      contentType,
      title: rec.title,
      description: rec.description?.trim() || null,
      date: rec.date,
      notes: rec.notes,
      tone: rec.tone,
      keepAudio: rec.keepAudio,
      consent: rec.consent,
    },
  });
  try {
    const headers = start.upload.direct ? start.upload.headers : { ...(await authHeaders()), ...start.upload.headers };
    await sendFile(start.upload, rec.file, headers, onProgress);
    return await api<Meeting>(`/meetings/${start.meeting.id}/uploaded`, { method: "POST" });
  } catch (err) {
    // Don't leave a half-sent recording in the list.
    await api(`/meetings/${start.meeting.id}`, { method: "DELETE" }).catch(() => undefined);
    throw err;
  }
}

export { downloadFile as downloadFrom } from "./api";
