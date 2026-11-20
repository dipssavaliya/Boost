import { auth } from "./firebase";
import { localStore } from "./storage";
import { tr } from "./format";

/** This browser's id in "Settings → Account and security → Signed in on". */
export function deviceId(): string | null {
  const uid = auth.currentUser?.uid;
  return uid ? localStore.get<string>(`boost.device.${uid}`) : null;
}

export function setDeviceId(uid: string, id: string) {
  localStore.set(`boost.device.${uid}`, id);
}

/** The last headers used, for a request that must leave as the page closes (no time to wait). */
let lastHeaders: Record<string, string> = {};

/** Headers every call to the API carries. Also used for uploads and downloads. */
export async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const token = await auth.currentUser?.getIdToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const device = deviceId();
  if (device) headers["X-Boost-Device"] = device;
  lastHeaders = headers;
  return headers;
}

/** This tab, as a screen that shows the focus timer: "focus:<id>" on the Focus page, else "app:<id>". */
export function watcherHeader(): string {
  let id = "";
  try {
    id = sessionStorage.getItem("boost.tab") ?? "";
    if (!id) {
      id = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
      sessionStorage.setItem("boost.tab", id);
    }
  } catch {
    id ||= "nostorage";
  }
  return `${window.location.pathname.startsWith("/focus") ? "focus" : "app"}:${id}`;
}

/** Sends a small request while the page is closing or reloading; the browser finishes it alone. */
export function sendWhileLeaving(path: string) {
  if (!lastHeaders.Authorization) return;
  try {
    void fetch(`/api${path}`, { method: "POST", keepalive: true, headers: { ...lastHeaders, "X-Boost-Watcher": watcherHeader() } });
  } catch {
    /* the page is going away anyway */
  }
}

export class ApiError extends Error {
  status: number;
  code: string;
  fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

type Body = Record<string, unknown> | unknown[] | FormData | undefined;

interface Options {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: Body;
  signal?: AbortSignal;
}

/** Calls the Boost API with the student's sign-in token. Errors come back in plain words. */
export async function api<T = unknown>(path: string, { method = "GET", body, signal }: Options = {}): Promise<T> {
  const headers = await authHeaders();
  if (path.startsWith("/focus")) headers["X-Boost-Watcher"] = watcherHeader();
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: payload, signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "offline", "We can't reach Boost right now. Check your internet connection and try again.");
  }

  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const error = data?.error;
    if (res.status === 401 && error?.code === "signed_out") window.dispatchEvent(new CustomEvent("boost:signed-out"));
    throw new ApiError(res.status, error?.code ?? "error", error?.message ?? "Something went wrong. Please try again.", error?.fields);
  }
  return data as T;
}

/** The problem in plain words, in the student's language when Boost knows the sentence. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return tr(err.message);
  if (err instanceof Error && err.message) return tr(err.message);
  return tr("Something went wrong. Please try again.");
}

/** First validation message for a field, if any. */
export function fieldError(err: unknown, field: string): string | undefined {
  return err instanceof ApiError ? err.fields?.[field] : undefined;
}

/** Downloads a file from the API with the student's sign-in, using the name the server gives it. */
export async function downloadFile(path: string, fallbackName: string) {
  const res = await fetch(`/api${path}`, { headers: await authHeaders() });
  if (!res.ok) throw new ApiError(res.status, "error", "The download didn't work. Please try again.");
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = /filename\*=UTF-8''([^;]+)/.exec(disposition) ?? /filename="([^"]+)"/.exec(disposition);
  const name = match ? decodeURIComponent(match[1]) : fallbackName;
  saveBlob(await res.blob(), name);
}

/** Hands a file to the browser's download, e.g. a report made on this page. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A file from the API (a screenshot, a voice note) as a local address the page can show or play. */
export async function fileUrl(path: string): Promise<string> {
  const res = await fetch(`/api${path}`, { headers: await authHeaders() });
  if (!res.ok) throw new ApiError(res.status, "error", "This file couldn't be opened.");
  return URL.createObjectURL(await res.blob());
}
