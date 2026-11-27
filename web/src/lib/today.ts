import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { NoticeText } from "./notices";
import { useSession } from "./session";
import type { Profile, TodayCards } from "./types";

export type BodyKind = "water" | "eat" | "move" | "bathroom" | "rest";

export interface TodayInfo {
  day: string;
  review: { hidden: boolean; yesterday: string; yesterdayDone: number; focusMinutes: number; movedCount: number; note: string | null };
  body: { kind: BodyKind; state: "due" | "logged" | "snoozed"; loggedAt: string | null; logId: string | null; nextAt: string | null; snoozedUntil: string | null } | null;
  checkin: { show: boolean; done: boolean };
  captures: { id: string; minute: number; kind: string; label: string; note: string | null; seconds: number | null }[];
  notices: { id: string; title: string; detail: string | null; link: string | null; linkLabel: string | null; read: boolean; text?: NoticeText | null }[];
  unread: number;
  cards: { water: boolean; checkin: boolean; captures: boolean; notices: boolean };
}

export const todayKey = ["today"] as const;

export function useToday() {
  return useQuery({ queryKey: todayKey, queryFn: () => api<TodayInfo>("/today"), refetchInterval: 60_000 });
}

export function useTodayAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = "POST", body }: { path: string; method?: "POST" | "DELETE" | "PATCH"; body?: Record<string, unknown> }) => api(path, { method, body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: todayKey });
      void qc.invalidateQueries({ queryKey: ["notices"] });
    },
  });
}

/** Hides a card on Today ("Stop seeing this") or shows it again, here or in Settings. */
export function useTodayCards() {
  const qc = useQueryClient();
  const { setProfile } = useSession();
  return useMutation({
    mutationFn: (change: Partial<TodayCards>) => api<Profile>("/me/today-cards", { method: "PATCH", body: change }),
    onSuccess: (profile) => {
      setProfile(profile);
      void qc.invalidateQueries({ queryKey: todayKey });
    },
  });
}

export const BODY_TEXT: Record<BodyKind, { ask: string; done: string; icon: "water" | "coffee" | "leaf" | "home" | "moon" }> = {
  water: { ask: "Time for some water?", done: "Water logged at {time}", icon: "water" },
  eat: { ask: "Time to eat something?", done: "Meal logged at {time}", icon: "coffee" },
  move: { ask: "Time to move or stretch?", done: "Stretch logged at {time}", icon: "leaf" },
  bathroom: { ask: "Time for a bathroom break?", done: "Break logged at {time}", icon: "home" },
  rest: { ask: "Time for a short rest?", done: "Rest logged at {time}", icon: "moon" },
};
