export type Role = "student" | "mentor";
export type Accent = "teal" | "blue" | "purple" | "green" | "orange" | "slate" | "navy" | "ocean";
export type AppIcon = "navy" | "ocean" | "oceanSoft" | "night" | "paper" | "sunrise";
export type Font = "atkinson" | "lexend" | "opendyslexic" | "device";
export type Language = "en" | "fr";
export type CaptureKey = "ctrl+shift+space" | "ctrl+alt+space" | "ctrl+shift+k";
export type SoundName = "none" | "soft-chime" | "gentle-bell" | "wood-block" | "two-notes" | "rising";

export interface Preferences {
  theme: "system" | "light" | "dark";
  accent: Accent;
  textSize: number;
  highContrast: boolean;
  reduceMotion: boolean;
  font: Font;
  relaxedSpacing: boolean;
  fewerThings: boolean;
  appIcon: AppIcon;
  language: Language;
  captureKey: CaptureKey;
}

export interface Sounds {
  notification: SoundName;
  taskDone: SoundName;
  timerEnd: SoundName;
  volume: number;
}

export interface EveryReminder {
  on: boolean;
  every: number;
}

export interface BodyReminders {
  water: EveryReminder;
  eat: { on: boolean; times: string[] };
  move: EveryReminder;
  bathroom: EveryReminder;
  rest: EveryReminder;
  quietDuringFocus: boolean;
  activeFrom: string;
  activeTo: string;
  days: number[];
}

export interface NotificationSettings {
  deadlines: boolean;
  headsUp: boolean;
  meetingNotes: boolean;
  checkin: boolean;
  mentor: boolean;
  email: boolean;
  quietFrom: string;
  quietTo: string;
  quietWeekends: boolean;
}

export interface Privacy {
  checkinsDays: 30 | 90 | 180 | 365;
  transcriptsDays: 7 | 30 | 90 | 365;
  capturesDays: 7 | 30 | 90;
}

export interface FocusSettings {
  autoStart: boolean;
  autoNext: boolean;
  headsUp: number;
  floating: boolean;
  maxExtra: number;
}

export interface TodayCards {
  water: boolean;
  checkin: boolean;
  captures: boolean;
  notices: boolean;
}

export interface Profile {
  id: string;
  name: string;
  email: string;
  role: Role;
  jobTitle: string | null;
  timeZone: string;
  welcomeDone: boolean;
  tourDone: boolean;
  preferences: Preferences;
  sounds: Sounds;
  bodyReminders: BodyReminders;
  notifications: NotificationSettings;
  privacy: Privacy;
  todayCards: TodayCards;
  focus: FocusSettings;
  aiHelper: boolean;
  aiHelperChangedAt: string | null;
  passwordChangedAt: string | null;
  /** How a mentor account was confirmed: "code" (Sapphire's mentor code) or "invite" (an intern asked them). */
  mentorVerified?: string | null;
  mentor: { id: string; name: string; email: string | null } | null;
  createdAt: string;
}

export interface Device {
  id: string;
  label: string;
  lastSeen: string;
  createdAt: string;
  current: boolean;
}
