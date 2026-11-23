import { duration, tr } from "./format";
import type { MeetingStatus, MeetingSummary, ToneLabel } from "./meetings";

export const TONES: Record<ToneLabel, { label: string; icon: "forward" | "edit" | "smile" | "wellbeing" | "minus" }> = {
  directive: { label: "Directive", icon: "forward" },
  constructive: { label: "Constructive criticism", icon: "edit" },
  joking: { label: "Joking", icon: "smile" },
  supportive: { label: "Supportive", icon: "wellbeing" },
  information: { label: "Information", icon: "minus" },
};

export const working = (status: MeetingStatus) => status === "uploading" || status === "uploaded" || status === "transcribing" || status === "notes";

/** Rough time left, worked out from how fast this computer has gone so far. */
export function timeLeft(m: MeetingSummary, now = Date.now()): string | null {
  // After a pause, only count what was done since it carried on.
  const before = m.resumeFrom && m.durationSec ? Math.floor((m.resumeFrom / m.durationSec) * 100) : 0;
  const done = m.progress - before;
  if (m.status !== "transcribing" || m.pauseRequested || !m.startedAt || done < 5) return null;
  const spent = (now - new Date(m.startedAt).getTime()) / 1000;
  const left = (spent / done) * (100 - m.progress) + 20;
  if (left < 60) return tr("less than a minute");
  return tr("about {time}", { time: duration(Math.round(left / 60)) });
}

export function lengthLabel(seconds: number | null): string | null {
  if (!seconds) return null;
  return duration(Math.max(1, Math.round(seconds / 60)));
}

export function stamp(seconds: number): string {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
