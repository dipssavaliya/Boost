import { useQuery } from "@tanstack/react-query";
import { api, ApiError, authHeaders } from "./api";
import type { CaptureKey } from "./types";

export type CaptureKind = "text" | "screenshot" | "audio" | "video";

export interface Capture {
  id: string;
  kind: CaptureKind;
  note: string | null;
  app: string | null;
  day: string;
  minute: number;
  hasFile: boolean;
  mime: string | null;
  durationSec: number | null;
  transcript: string | null;
  transcribing: boolean;
  /** Writing it down didn't work: it still plays, and "Try again" asks once more. */
  transcribeFailed: boolean;
  taskId: string | null;
  taskTitle: string | null;
  /** "made": a task was made from it. "added": it was added to a task that already existed. */
  taskHow: "made" | "added" | null;
  /** The task whose focus timer was counting when it was captured. */
  focusTaskId: string | null;
  focusTitle: string | null;
  createdAt: string;
}

export interface CaptureDay {
  day: string;
  today: string;
  captures: Capture[];
  earlierDay: string | null;
  laterDay: string | null;
}

export interface CaptureDays {
  start: string;
  end: string;
  today: string;
  days: { day: string; count: number }[];
}

export const captureKeys = {
  all: ["captures"] as const,
  day: (day: string) => ["captures", day] as const,
  days: (start: string, end: string) => ["captures", "days", start, end] as const,
  task: (taskId: string) => ["captures", "task", taskId] as const,
};

/** Days with captures between two days (the end not included), for the calendar. */
export function useCaptureDays(start: string, end: string) {
  return useQuery({ queryKey: captureKeys.days(start, end), queryFn: () => api<CaptureDays>(`/captures/days?start=${start}&end=${end}`) });
}

export function useTaskCaptures(taskId: string | undefined) {
  return useQuery({
    queryKey: captureKeys.task(taskId ?? ""),
    queryFn: () => api<Capture[]>(`/captures/for-task/${taskId}`),
    enabled: Boolean(taskId),
  });
}

export function useCaptureDay(day: string | null) {
  return useQuery({
    queryKey: captureKeys.day(day ?? "today"),
    queryFn: () => api<CaptureDay>(`/captures${day ? `?day=${day}` : ""}`),
    refetchInterval: (q) => (q.state.data?.captures.some((c) => c.transcribing) ? 4000 : false),
  });
}

export const CLIP_SECONDS = 60;

/** What the browser can do here. Phones can't share their screen, so they take a photo instead. */
export function canShareScreen(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia);
}

export function canRecordSound(): boolean {
  return typeof MediaRecorder !== "undefined" && typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

export function canRecordScreen(): boolean {
  return typeof MediaRecorder !== "undefined" && canShareScreen();
}

/** A capture not saved yet. The words survive a reload (this tab only); a recording stays while the page is open. */
export interface Draft {
  note: string;
  file: Blob | null;
  kind: CaptureKind;
  app: string | null;
  duration: number | null;
}

const DRAFT_KEY = "boost.captureDraft";
let kept: Draft | null = null;

export function keepDraft(draft: Draft) {
  kept = draft.note.trim() || draft.file ? draft : null;
  try {
    if (draft.note.trim()) sessionStorage.setItem(DRAFT_KEY, draft.note);
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* still kept while the page is open */
  }
}

export function takeDraft(): Draft | null {
  if (kept) return kept;
  let note = "";
  try {
    note = sessionStorage.getItem(DRAFT_KEY) ?? "";
  } catch {
    /* nothing kept there */
  }
  return note.trim() ? { note, file: null, kind: "text", app: null, duration: null } : null;
}

export function dropDraft() {
  kept = null;
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* nothing kept there */
  }
}

/** Enter saves, unless Shift is held or the person is still typing an accent or another script. */
export function enterSaves(e: { key: string; shiftKey: boolean; isComposing?: boolean; keyCode?: number }): boolean {
  return e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229;
}

/** Mac keyboards call the keys Cmd and Option. Either Ctrl or Cmd works there. */
export const ON_MAC = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || "");

/** The keys written out in words: the arrow-like Shift symbol was read as the Up arrow. */
export function keyLabels(mac: boolean): Record<CaptureKey, string> {
  return mac
    ? { "ctrl+shift+space": "Cmd + Shift + Space", "ctrl+alt+space": "Cmd + Option + Space", "ctrl+shift+k": "Cmd + Shift + K" }
    : { "ctrl+shift+space": "Ctrl + Shift + Space", "ctrl+alt+space": "Ctrl + Alt + Space", "ctrl+shift+k": "Ctrl + Shift + K" };
}

export const KEY_LABEL = keyLabels(ON_MAC);

export function matchesKey(e: KeyboardEvent, key: CaptureKey): boolean {
  const ctrl = e.ctrlKey || e.metaKey;
  if (!ctrl || e.repeat) return false;
  // Some keyboards and typing tools (for example when a second language is installed) report the
  // key differently, so both the key's place and its name are checked.
  const space = e.code === "Space" || e.key === " " || e.key === "Spacebar";
  if (key === "ctrl+shift+space") return e.shiftKey && !e.altKey && space;
  if (key === "ctrl+alt+space") return e.altKey && space;
  return e.shiftKey && (e.code === "KeyK" || e.key.toLowerCase() === "k");
}

/** One picture of a screen or window the student picks. Returns the image and the window's name. */
export async function takeScreenshot(): Promise<{ blob: Blob; app: string | null }> {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("This browser can't take screenshots. Try Chrome, Edge or Firefox.");
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  try {
    const track = stream.getVideoTracks()[0];
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((r) => window.setTimeout(r, 250));
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")!.drawImage(video, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The screenshot didn't work."))), "image/png"));
    return { blob, app: appName(track) };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

/** The name of a shared window ("Visual Studio Code"), when the browser tells us. */
export function appName(track: MediaStreamTrack | undefined): string | null {
  if (!track) return null;
  const surface = (track.getSettings() as { displaySurface?: string }).displaySurface;
  if (surface === "window" && track.label && !/^(window|screen):/.test(track.label)) return track.label.slice(0, 80);
  return null;
}

export async function saveCapture(data: { kind: CaptureKind; note: string; app: string | null; file?: Blob | null; duration?: number | null }): Promise<Capture> {
  const form = new FormData();
  form.append("kind", data.kind);
  if (data.note.trim()) form.append("note", data.note.trim());
  if (data.app) form.append("app", data.app);
  if (data.duration) form.append("duration", String(Math.round(data.duration)));
  if (data.file) {
    // A file picked from the computer keeps its own name, so it keeps its own ending (.mp3, .jpg...).
    const own = data.file instanceof File && /\.[a-z0-9]{2,5}$/i.test(data.file.name) ? data.file.name.slice(data.file.name.lastIndexOf(".")) : null;
    const type = data.file.type || "application/octet-stream";
    const ext = type.includes("png") ? "png" : type.includes("jpeg") ? "jpg" : type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : "webm";
    form.append("file", data.file, `capture${own ?? `.${ext}`}`);
  }
  return api<Capture>("/captures", { method: "POST", body: form });
}

/** Files that can be added from the computer, by kind. The server accepts the same ones. */
export const UPLOAD_TYPES: Record<Exclude<CaptureKind, "text">, string[]> = {
  screenshot: ["image/png", "image/jpeg", "image/webp"],
  audio: ["audio/webm", "audio/ogg", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/mpeg", "audio/wav", "audio/x-wav"],
  video: ["video/webm", "video/mp4"],
};
export const UPLOAD_LIMIT_MB = 60;

/** Which kind a picked file is, or null when it can't be used. */
export function uploadKind(file: File): Exclude<CaptureKind, "text"> | null {
  const type = file.type.split(";")[0];
  for (const [kind, types] of Object.entries(UPLOAD_TYPES)) {
    if (types.includes(type)) return kind as Exclude<CaptureKind, "text">;
  }
  return null;
}

/** How long a sound or video file plays, in seconds (null when the browser can't tell). */
export function playLength(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    if (!file.type.startsWith("audio/") && !file.type.startsWith("video/")) return resolve(null);
    const url = URL.createObjectURL(file);
    const media = document.createElement(file.type.startsWith("video/") ? "video" : "audio");
    const done = (value: number | null) => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    media.preload = "metadata";
    media.onloadedmetadata = () => done(Number.isFinite(media.duration) ? media.duration : null);
    media.onerror = () => done(null);
    setTimeout(() => done(null), 4000);
    media.src = url;
  });
}

export async function captureBlob(id: string): Promise<Blob> {
  const res = await fetch(`/api/captures/${id}/file`, { headers: await authHeaders() });
  if (!res.ok) throw new ApiError(res.status, "error", "This file couldn't be opened.");
  return res.blob();
}
