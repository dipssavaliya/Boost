import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { todayKey } from "./today";

export type Area = "thinking" | "feelings" | "senses" | "everyday" | "people" | "tiredness" | "masking";
export type Mood = "great" | "good" | "okay" | "struggling" | "overwhelmed";

export const AREAS: Area[] = ["thinking", "feelings", "senses", "everyday", "people", "tiredness", "masking"];
export const MOODS: Mood[] = ["great", "good", "okay", "struggling", "overwhelmed"];
export const MOOD_LABEL: Record<Mood, string> = { great: "Great", good: "Good", okay: "Okay", struggling: "Struggling", overwhelmed: "Overwhelmed" };

export interface Question {
  area: Area;
  name: string;
  question: string;
  why: string;
  /** Words for each answer, 0 to 4. */
  answers: string[];
  /** Short words for the summary on Wellbeing. */
  short: string[];
}

const SCALE = ["Not at all", "A little", "Some of the time", "A lot", "Almost all the time"];
const SCALE_SHORT = ["Not at all", "A little", "Some of the time", "A lot", "Almost all the time"];

export const QUESTIONS: Question[] = [
  {
    area: "thinking",
    name: "Thinking",
    question: "Today, how hard is it to think clearly, plan or remember things?",
    why: "Thinking often gets slower or foggier when energy runs low. Noticing it helps you pick easier tasks today.",
    answers: ["Not hard at all", "A little hard", "Somewhat hard", "Very hard", "Almost impossible"],
    short: ["No difficulty", "A little difficulty", "Some difficulty", "A lot of difficulty", "Very hard"],
  },
  {
    area: "feelings",
    name: "Feelings",
    question: "Today, how often do you feel overwhelmed, low or on edge?",
    why: "Big or low feelings can be an early sign that you need more rest or support.",
    answers: SCALE,
    short: SCALE_SHORT,
  },
  {
    area: "senses",
    name: "Senses",
    question: "Today, how much are sounds, lights or textures bothering you?",
    why: "Sensitivity to noise and light often goes up before burnout. Noticing it early helps you plan rest.",
    answers: SCALE,
    short: SCALE_SHORT,
  },
  {
    area: "everyday",
    name: "Everyday tasks",
    question: "Today, how hard are everyday things like eating, washing or getting ready?",
    why: "When everyday things feel hard, your energy is usually going somewhere else. It is worth being gentle with yourself.",
    answers: SCALE,
    short: SCALE_SHORT,
  },
  {
    area: "people",
    name: "Pulling back from people",
    question: "Today, how much do you want to stay away from people or talking?",
    why: "Wanting time alone is a normal way to recover. A lot of it can mean you are running low.",
    answers: SCALE,
    short: SCALE_SHORT,
  },
  {
    area: "tiredness",
    name: "Tiredness",
    question: "Today, how tired do you feel, even after rest?",
    why: "Tiredness that rest doesn't fix is one of the clearest signs of burnout.",
    answers: SCALE,
    short: SCALE_SHORT,
  },
  {
    area: "masking",
    name: "Masking",
    question: "Today, how much are you hiding or changing how you act to fit in?",
    why: "Hiding how you feel or act takes energy. Long stretches of high masking often come before burnout.",
    answers: SCALE,
    short: ["None", "Low", "Some", "High", "Very high"],
  },
];

export interface Checkin {
  day: string;
  answers: Partial<Record<Area, number | null>>;
  notes: Partial<Record<Area, string | null>>;
  finishedAt: string | null;
  updatedAt: string | null;
  aboveUsual: Area[];
  /** Each area's average over the two weeks before (0 to 4), once there are 3 or more answers. */
  usual?: Partial<Record<Area, number>>;
}

export interface MoodEntry {
  id: string;
  mood: Mood;
  at: string;
  day: string;
  /** Set when today's mood was changed (there is one mood a day), with the mood it had before. */
  changed?: boolean;
  was?: Mood | null;
}

export interface Overview {
  today: string;
  checkin: Checkin | null;
  suggestions: { show: boolean; hidden: boolean; reason: string | null; items: { key: string; title: string; detail: string; link: string }[] };
  masking: { day: string; level: "high" | "some" | "low" | null }[];
  maskingStreak: number;
  maskingNoteHidden: boolean;
  moods: MoodEntry[];
  moodPattern: { kind: "meetings"; lower: number; of: number } | null;
  conditions: {
    drainedOptions: string[];
    helpedOptions: string[];
    today: { drained: string[]; helped: string[] };
    monthDrained: [string, number] | null;
    monthHelped: [string, number] | null;
  };
  helps: string[];
  stresses: string[];
  keepDays: number;
}

export const wellbeingKey = ["wellbeing"] as const;

export function useWellbeing() {
  return useQuery({ queryKey: wellbeingKey, queryFn: () => api<Overview>("/wellbeing") });
}

export function useCheckin() {
  return useQuery({ queryKey: ["wellbeing", "checkin"], queryFn: () => api<Checkin | null>("/wellbeing/checkin") });
}

/** Any change on Wellbeing refreshes the page and the Today cards. */
export function useWellbeingAction<T = unknown>() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = "PUT", body }: { path: string; method?: "PUT" | "POST" | "DELETE"; body?: Record<string, unknown> }) => api<T>(`/wellbeing${path}`, { method, body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: wellbeingKey });
      void qc.invalidateQueries({ queryKey: todayKey });
    },
  });
}
