import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, sendWhileLeaving } from "./api";
import { useSession } from "./session";
import type { Colour, Step } from "./tasks";

export type TimerState = "running" | "paused" | "aside" | "finished";
/** Why a timer paused. "away": no Boost screen showed it. "idle": long past its time, nothing done. */
export type PauseReason = "you" | "switch" | "break" | "away" | "idle" | "midnight";

export interface FocusTimer {
  id: string;
  taskId: string | null;
  title: string;
  listId: string | null;
  listName: string | null;
  colour: Colour;
  when: string;
  startedHow: "auto" | "manual";
  startedAt: string;
  plannedMinutes: number;
  extraMinutes: number;
  elapsedSeconds: number;
  resumedAt: string | null;
  state: TimerState;
  pauseReason: PauseReason | null;
  pausedAt: string | null;
  stepIndex: number;
  stepCount: number;
  steps: Step[];
  openEnded: boolean;
  outcome: "done" | "early" | "stopped" | null;
  finishedAt: string | null;
  canExtend: boolean;
}

export interface NextUp {
  key: string;
  title: string;
  start: number;
  taskId: string | null;
  event: boolean;
  fixed: boolean;
  minutes: number;
  minutesAway: number;
  listName: string | null;
  colour: Colour;
  stepCount: number;
}

export interface BreakState {
  startedAt: string;
  minutes: number;
  finishedTitle: string;
  next: NextUp | null;
}

export interface FocusState {
  current: FocusTimer | null;
  others: FocusTimer[];
  /** "Stop for now": kept with their time, to carry on later today. */
  aside: FocusTimer[];
  next: NextUp | null;
  /** A planned task whose time has come ("Time to start"). */
  due: NextUp | null;
  autoStart: boolean;
  headsUp: boolean;
  floating: boolean;
  notificationsPaused: boolean;
  soundOn: boolean;
  rest: BreakState | null;
  change: { id: string; message: string } | null;
  anytime: { id: string; title: string; minutes: number | null }[];
}

export const focusKey = ["focus"] as const;

/** A timer may run this long past its time before Boost pauses it when nothing is done (same on the server). */
export const OVERRUN_GRACE_MINUTES = 10;
/** How often a screen showing a running timer checks in. */
export const CHECK_IN_MS = 30_000;

/** Seconds used so far, counting the part since the timer was last started. */
export function secondsUsed(timer: FocusTimer, now = Date.now()): number {
  const running = timer.state === "running" && timer.resumedAt ? (now - new Date(timer.resumedAt).getTime()) / 1000 : 0;
  return Math.max(0, timer.elapsedSeconds + running);
}

export function totalSeconds(timer: FocusTimer): number {
  return (timer.plannedMinutes + timer.extraMinutes) * 60;
}

export function secondsLeft(timer: FocusTimer, now = Date.now()): number {
  return totalSeconds(timer) - secondsUsed(timer, now);
}

export function minutesLeft(timer: FocusTimer, now = Date.now()): number {
  return Math.max(0, Math.ceil(secondsLeft(timer, now) / 60));
}

/** More than the ten-minute grace past its time. Open-ended timers never run over. */
export function runOverTooLong(timer: FocusTimer, now = Date.now()): boolean {
  return !timer.openEnded && secondsUsed(timer, now) > totalSeconds(timer) + OVERRUN_GRACE_MINUTES * 60;
}

type Translate = (text: string, vars?: Record<string, string | number>) => string;

/** One way to say a timer's time everywhere: "12 min left", "3 min over", "25 min so far". */
export function timeLabel(t: Translate, timer: FocusTimer, now = Date.now()): string {
  if (timer.openEnded) return t("{n} min so far", { n: Math.floor(secondsUsed(timer, now) / 60) });
  const left = secondsLeft(timer, now);
  if (left < 0) return t("{n} min over", { n: Math.max(1, Math.floor(-left / 60)) });
  return t("{n} min left", { n: Math.ceil(left / 60) });
}

export function breakSecondsLeft(rest: BreakState, now = Date.now()): number {
  return rest.minutes * 60 - (now - new Date(rest.startedAt).getTime()) / 1000;
}

/** "18:42" (or "-2:10" when the time is used up). */
export function countdown(seconds: number): string {
  const sign = seconds < 0 ? "-" : "";
  const s = Math.abs(Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${sign}${h}:${String(m).padStart(2, "0")}:${sec}` : `${sign}${m}:${sec}`;
}

/** Re-renders every second while something is counting down. */
export function useNow(active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

export function useFocus() {
  const { status, profile } = useSession();
  return useQuery({
    queryKey: focusKey,
    queryFn: () => api<FocusState>("/focus"),
    enabled: status === "signedIn" && profile?.role !== "mentor",
    // A running timer counts down on the screen by itself, and this tab checks in for it every 30
    // seconds, so the full state is asked for less often then.
    refetchInterval: (q) => (q.state.data?.current?.state === "running" ? 90_000 : 30_000),
  });
}

const TOUCHED_KEY = "boost.lastTouched";

/** The last time someone really clicked, typed or scrolled in any Boost tab. */
export function lastActive(): number {
  try {
    return Number(localStorage.getItem(TOUCHED_KEY)) || 0;
  } catch {
    return 0;
  }
}

/**
 * Keeps lastActive() up to date for every Boost tab. Only real use counts here: a running timer
 * keeping the sign-out away is not someone using Boost.
 */
export function useActivityMark() {
  useEffect(() => {
    let written = 0;
    const mark = () => {
      const now = Date.now();
      if (now - written < 5000) return;
      written = now;
      try {
        localStorage.setItem(TOUCHED_KEY, String(now));
      } catch {
        /* private windows may block storage */
      }
    };
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;
    mark();
    events.forEach((name) => window.addEventListener(name, mark, { passive: true, capture: true }));
    return () => events.forEach((name) => window.removeEventListener(name, mark, { capture: true }));
  }, []);
}

/**
 * While a timer runs, this screen tells Boost it is showing it, about every 30 seconds. The timer
 * counts only while a screen does. Closing or reloading the page says so; a reload comes right
 * back, so it never pauses the timer.
 */
export function useFocusCheckIn(running: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!running) return;
    let last = Date.now();
    const checkIn = () => {
      const now = Date.now();
      const slept = now - last > 75_000; // the computer slept, or the tab was frozen
      last = now;
      const active = lastActive();
      api("/focus/watch", { method: "POST", body: { activeAt: active ? new Date(active).toISOString() : null } })
        .then(() => {
          if (slept) void qc.invalidateQueries({ queryKey: focusKey });
        })
        .catch(() => undefined);
    };
    checkIn();
    const timer = window.setInterval(checkIn, CHECK_IN_MS);
    const leaving = () => sendWhileLeaving("/focus/unseen");
    const back = () => {
      if (document.visibilityState === "visible" && Date.now() - last > 20_000) checkIn();
    };
    window.addEventListener("pagehide", leaving);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", leaving);
      document.removeEventListener("visibilitychange", back);
    };
  }, [running, qc]);
}

export function useCurrentFocus() {
  const focus = useFocus();
  return { ...focus, data: focus.data?.current ?? null };
}

export type FocusAction =
  | { kind: "start"; taskId?: string | null; title?: string; minutes?: number }
  | { kind: "pause" }
  | { kind: "resume"; id?: string }
  | { kind: "switch"; id: string }
  | { kind: "extend"; minutes: number }
  | { kind: "undo"; id: string }
  | { kind: "next-step" }
  | { kind: "finish"; outcome: "done" | "early" | "stopped" }
  | { kind: "aside" }
  | { kind: "auto-start"; taskId: string }
  | { kind: "not-now"; taskId: string }
  | { kind: "dismiss-heads-up" }
  | { kind: "move-next" }
  | { kind: "floating"; on: boolean }
  | { kind: "break/more"; minutes: number }
  | { kind: "break/move-next" }
  | { kind: "break/start-now" }
  | { kind: "break/end"; startNext?: boolean };

export function useFocusAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (action: FocusAction) => {
      if (action.kind === "undo") return api<FocusState>(`/focus/undo/${action.id}`, { method: "POST" });
      const { kind, ...body } = action;
      return api<FocusState>(`/focus/${kind}`, { method: "POST", body });
    },
    onSuccess: (state) => {
      qc.setQueryData(focusKey, state);
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      void qc.invalidateQueries({ queryKey: ["today"] });
    },
  });
}
