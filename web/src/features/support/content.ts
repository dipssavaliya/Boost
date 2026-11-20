/**
 * Support content written and checked by Sapphire. Kept here so it works offline and can be
 * translated with the rest of the app. "reviewed" is the last day Sapphire read it through.
 */

import type { SupportArea } from "../../lib/support";

export interface CalmCard {
  title: string;
  text: string;
}

export interface Situation {
  slug: string;
  label: string;
  cards: CalmCard[];
}

export const SITUATIONS: Situation[] = [
  {
    slug: "conversation",
    label: "A difficult conversation",
    cards: [
      { title: "Slow breathing", text: "Breathe in for 4, out for 6. Do it 3 times." },
      { title: "Plan your first sentence", text: "Write it down. Reading it out is fine." },
      { title: "A pause you can ask for", text: '"Can I take a minute to think about that?"' },
      { title: "Ground yourself", text: "Name 5 things you see, 4 you hear, 3 you can touch." },
    ],
  },
  {
    slug: "noise",
    label: "Loud noise",
    cards: [
      { title: "Put on headphones", text: "Noise-cancelling, or music you know well." },
      { title: "Find a quieter spot", text: "Book a quiet room or move away from the noise." },
      { title: "Ask for less noise", text: '"Could we keep it down a little? Thanks."' },
      { title: "Take a short break", text: "Step outside for 2 minutes, then come back." },
    ],
  },
  {
    slug: "sensory",
    label: "Too much sensory input",
    cards: [
      { title: "Dim the light", text: "Lower screen brightness or move away from the window." },
      { title: "Rest your eyes", text: "Close them for 30 seconds. Breathe slowly." },
      { title: "Fewer things on screen", text: 'Close extra tabs or turn on "Show fewer things" in Settings.' },
      { title: "Step away", text: "Take 5 minutes somewhere calm." },
    ],
  },
  {
    slug: "change",
    label: "A sudden change of plan",
    cards: [
      { title: "Write down what changed", text: "One line is enough. It helps to see it." },
      { title: "Ask what stays the same", text: "Knowing what has not changed can help." },
      { title: "Pick one next step", text: "Just the next small thing, not the whole day." },
      { title: "Ask for it in writing", text: '"Could you send me the new plan?"' },
    ],
  },
  {
    slug: "time",
    label: "Time pressure",
    cards: [
      { title: "List the must-dos", text: "Only today's. Everything else can wait." },
      { title: "Ask what matters most", text: '"Which of these should I do first?"' },
      { title: "Ask for more time", text: "It is OK to ask. Write with Boost can help you word it." },
      { title: "Three slow breaths", text: "Then start with the smallest task." },
    ],
  },
  {
    slug: "social",
    label: "Social situations",
    cards: [
      { title: "Plan one thing to say", text: "A question or comment you can start with." },
      { title: "Find a familiar face", text: "Stand or sit near someone you know." },
      { title: "Leaving early is fine", text: '"I need to head off now. See you tomorrow."' },
      { title: "Rest before and after", text: "Leave a quiet gap in your calendar." },
    ],
  },
];

/** The 2-minute reset: four short steps, 30 seconds each. */
export const RESET_STEPS = [
  { title: "Breathe slowly", text: "In for 4, out for 6. Let your shoulders drop." },
  { title: "Look around", text: "Name 5 things you can see." },
  { title: "Listen", text: "Name 3 things you can hear." },
  { title: "Feel your feet", text: "Press them into the floor. You are here, and this will pass." },
];

export interface MessageTemplate {
  slug: string;
  title: string;
  hint: string;
  /** What Write with Boost starts with. */
  goal: string;
  audience: string;
}

export const TEMPLATES: MessageTemplate[] = [
  {
    slug: "accommodation",
    title: "Ask for an accommodation",
    hint: "For example headphones, written instructions, a quiet desk",
    goal: "Ask for a change that helps me work well: ",
    audience: "My manager",
  },
  {
    slug: "disclosure",
    title: "Talk about disclosure",
    hint: "With your manager or HR, only if and when you choose",
    goal: "Tell them something about how I work best, and what would help: ",
    audience: "My manager",
  },
  {
    slug: "instructions",
    title: "Ask for clearer instructions",
    hint: "When a task is vague",
    goal: "Ask for clearer instructions for this task, with what done looks like and the due date: ",
    audience: "My manager",
  },
  {
    slug: "sick-day",
    title: "Take a sick or recovery day",
    hint: "Short, no extra detail needed",
    goal: "Say I am taking a sick day today and will be back tomorrow. Keep it short, no details.",
    audience: "My manager",
  },
];

export type Block = { type: "p" | "h" | "li" | "note"; text: string } | { type: "table"; head: string[]; rows: string[][] };

export interface Resource {
  slug: string;
  title: string;
  kind: string;
  length: string;
  reviewed: string;
  blocks: Block[];
}

export const RESOURCES: Resource[] = [
  {
    slug: "autistic-burnout",
    title: "Understanding autistic burnout",
    kind: "Guide",
    length: "8 min read",
    reviewed: "2026-10-15",
    blocks: [
      { type: "p", text: "Autistic burnout is a long period of deep tiredness. It can follow months of pushing through demands that cost more energy than you have. It is not laziness and it is not your fault." },
      { type: "h", text: "Signs people often notice" },
      { type: "li", text: "Feeling exhausted even after rest" },
      { type: "li", text: "Things you could do before now take much more effort" },
      { type: "li", text: "Lights, sounds and busy places feel harder to handle" },
      { type: "li", text: "Needing more time alone than usual" },
      { type: "h", text: "What can help" },
      { type: "li", text: "Cut back on demands where you can, even for a short time" },
      { type: "li", text: "Take breaks before you feel empty, not after" },
      { type: "li", text: "Mask less when it is safe to" },
      { type: "li", text: "Ask for a change at work, like a quieter space or clearer instructions" },
      { type: "note", text: "This guide is general information, not a diagnosis. If you feel this way for a long time, talk to your mentor, Sapphire or a health professional." },
    ],
  },
  {
    slug: "workplace-guide",
    title: "Neurodiversity workplace guide",
    kind: "PDF",
    length: "12 pages",
    reviewed: "2026-10-15",
    blocks: [
      { type: "p", text: "A short guide for interns and the people they work with. It covers the first weeks, meetings, and how to ask for what helps." },
      { type: "h", text: "Before you start" },
      { type: "li", text: "Ask how your team prefers to talk: chat, email or calls." },
      { type: "li", text: "Find out where written instructions and shared files are kept." },
      { type: "li", text: "Agree on a regular time to check in with your manager or mentor." },
      { type: "h", text: "In meetings" },
      { type: "li", text: "Ask for the agenda before the meeting." },
      { type: "li", text: "Taking notes or keeping your camera off is fine. Say so if it helps." },
      { type: "li", text: "Ask for action items in writing afterwards." },
      { type: "h", text: "Sharing what you need" },
      { type: "p", text: "You decide what to share and when. Many people share what helps them work well, without giving a reason or a diagnosis. For example: \"I work best with written instructions.\"" },
    ],
  },
  {
    slug: "sensory-toolkit",
    title: "Sensory regulation toolkit",
    kind: "Worksheet",
    length: "1 page",
    reviewed: "2026-10-15",
    blocks: [
      { type: "p", text: "Fill this in on a calm day. Then use it when things feel like too much." },
      {
        type: "table",
        head: ["Situation", "What I notice", "What helps me"],
        rows: [
          ["Open office noise", "Hard to focus, tense shoulders", "Noise-cancelling headphones, book a quiet room"],
          ["Bright lights", "Headache by mid-afternoon", "Seat away from the window, dim the screen"],
          ["Back-to-back meetings", "Words get harder to find", "10-minute break between meetings"],
          ["Crowded lunch room", "Wanting to leave right away", "Eat earlier or outside"],
        ],
      },
      { type: "h", text: "My quick resets" },
      { type: "li", text: "Slow breathing: in for 4, out for 6" },
      { type: "li", text: "Step outside for 2 minutes" },
      { type: "li", text: "Hold a fidget toy or stress ball" },
    ],
  },
  {
    slug: "rights-ontario",
    title: "Your rights at work in Ontario",
    kind: "Web page",
    length: "5 min read",
    reviewed: "2026-10-15",
    blocks: [
      { type: "p", text: "In Ontario, the Human Rights Code protects people with disabilities at work, including autistic and other neurodivergent people. This covers interns and students on placements too." },
      { type: "h", text: "What this means for you" },
      { type: "li", text: "You can ask your employer for accommodations, like a quieter desk, written instructions or flexible breaks." },
      { type: "li", text: "Your employer must work with you to find something that works, unless it would cause undue hardship." },
      { type: "li", text: "You usually do not have to share your diagnosis. You can share what you need instead." },
      { type: "li", text: "What you share about your needs should be kept private." },
      { type: "h", text: "If something goes wrong" },
      { type: "p", text: "Write down what happened and when. Talk to Sapphire or your school's placement office. They can help you with the next step." },
      { type: "note", text: "This is general information, not legal advice." },
    ],
  },
];

export const FILE_KINDS: { value: "routine" | "script" | "project" | "notes" | "other"; label: string }[] = [
  { value: "routine", label: "Routine" },
  { value: "script", label: "Script" },
  { value: "project", label: "Project file" },
  { value: "notes", label: "Notes" },
  { value: "other", label: "Other" },
];

/** The parts of Boost a support request can be about. */
export const SUPPORT_AREAS: { value: SupportArea; label: string }[] = [
  { value: "signing-in", label: "Signing in or my account" },
  { value: "today-tasks", label: "Today, tasks or planning" },
  { value: "calendar", label: "Calendar or calendar connections" },
  { value: "meetings", label: "Meetings and recordings" },
  { value: "writing", label: "Write with Boost" },
  { value: "focus", label: "Focus timer or Capture" },
  { value: "files", label: "My files" },
  { value: "settings", label: "Settings" },
  { value: "other", label: "Something else" },
];
