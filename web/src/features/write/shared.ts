import type { Channel, WriteMode } from "../../lib/assist";

/** What a mode hands up to the page, so the Copy button at the top copies the right thing. */
export interface Copyable {
  text: string;
  /** "Copied. Paste it into your email to Sam." */
  note: string;
}

export interface ModeProps {
  aiOn: boolean;
  onCopyable: (mode: WriteMode, value: Copyable | null) => void;
  /** Filled in from a link (a template, a meeting, a wellbeing idea). */
  start?: { goal?: string; audience?: string; text?: string; source?: string } | null;
}

export const AUDIENCES = ["My manager", "My mentor", "A coworker", "My team", "A client", "HR"];

export const CHANNELS: { value: Channel; label: string }[] = [
  { value: "email", label: "Email" },
  { value: "chat", label: "Teams or Slack message" },
  { value: "text", label: "Text message" },
];
