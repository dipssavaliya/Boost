import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { clock, dayLong, timeOfDay, zoneDay } from "./format";
import type { Translate } from "./i18n";
import { useSession } from "./session";

/** The sentence patterns behind a notice ("Notes ready: {title}") and their values. */
export interface NoticeText {
  title: string;
  detail: string | null;
  values: Record<string, string | number | null>;
  translate: string[];
}

export interface Notice {
  id: string;
  kind: string;
  title: string;
  detail: string | null;
  link: string | null;
  linkLabel: string | null;
  read: boolean;
  createdAt: string;
  text?: NoticeText | null;
}

type NoticeLike = Pick<Notice, "title" | "detail" | "text">;

function fillPattern(t: Translate, pattern: string, text: NoticeText): string {
  const values: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(text.values)) {
    if (value === null) values[key] = "";
    else if (key === "time" && typeof value === "number") values[key] = clock(value);
    else if (key === "date" && typeof value === "string") values[key] = dayLong(value.slice(0, 10));
    else if (key === "at" && typeof value === "string") values[key] = `${dayLong(localDay(value))} · ${timeOfDay(value)}`;
    else if (text.translate.includes(key) && typeof value === "string") values[key] = t(value);
    else values[key] = value;
  }
  return t(pattern, values);
}

function localDay(iso: string): string {
  return zoneDay(iso);
}

/** A notice's title in the reader's language. */
export function noticeTitle(t: Translate, n: NoticeLike): string {
  return n.text ? fillPattern(t, n.text.title, n.text) : t(n.title);
}

/** A notice's second line in the reader's language. Someone's own words are shown as written. */
export function noticeDetail(t: Translate, n: NoticeLike): string | null {
  if (!n.detail) return null;
  if (n.text?.detail) return fillPattern(t, n.text.detail, n.text);
  return n.text ? n.detail : t(n.detail);
}

const KEY = ["notices"] as const;

export function useNotices() {
  const { status } = useSession();
  return useQuery({
    queryKey: KEY,
    queryFn: () => api<Notice[]>("/notices"),
    enabled: status === "signedIn",
    refetchInterval: 60_000,
  });
}

export function useUnreadCount(): number {
  const notices = useNotices();
  return (notices.data ?? []).filter((n) => !n.read).length;
}

export function useNoticeActions() {
  const qc = useQueryClient();
  const markRead = useMutation({
    mutationFn: (id: string) => api(`/notices/${id}/read`, { method: "POST" }),
    onMutate: (id) => qc.setQueryData<Notice[]>(KEY, (list) => list?.map((n) => (n.id === id ? { ...n, read: true } : n))),
  });
  const markAllRead = useMutation({
    mutationFn: () => api("/notices/read-all", { method: "POST" }),
    onMutate: () => qc.setQueryData<Notice[]>(KEY, (list) => list?.map((n) => ({ ...n, read: true }))),
  });
  return { markRead, markAllRead };
}
