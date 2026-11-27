import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import fr from "./locales/fr";

/** Screens whose every sentence must have a French version. Add a new screen file here. */
const SCREENS = [
  "features/focus/FocusPage.tsx",
  "features/focus/FocusAlerts.tsx",
  "features/focus/BreakPage.tsx",
  "features/focus/FocusMenuCard.tsx",
  "features/focus/FloatingTimer.tsx",
  "features/focus/AddTime.tsx",
  "features/planning/Timeline.tsx",
  "features/planning/PlanMyDayPage.tsx",
  "features/wellbeing/WellbeingPage.tsx",
  "features/today/TodayPage.tsx",
  "features/today/TodaySide.tsx",
  "features/capture/CaptureOverlay.tsx",
  "features/capture/ContextAnchorPage.tsx",
  "features/capture/TaskCaptures.tsx",
  "lib/focus.ts",
  "components/layout/SignOutButton.tsx",
  "features/mentor/MentorPages.tsx",
  "features/settings/PrivacySettings.tsx",
  "features/tour/SiteTour.tsx",
  "features/tasks/TasksPage.tsx",
  "features/tasks/TaskSubNav.tsx",
  "features/quick/QuickAccessPage.tsx",
  "features/calendar/TaskPreview.tsx",
  "features/tasks/NotesFiles.tsx",
  "features/tasks/BrainDumpPage.tsx",
  "features/focus/StartFocusDialog.tsx",
  "features/mentor/MyMentorPage.tsx",
  "features/write/WriteFiles.tsx",
  "features/auth/AuthPages.tsx",
  "features/guide/GuidePage.tsx",
];

function sentences(file: string): string[] {
  const src = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const found: string[] = [];
  for (const m of src.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) found.push(m[1].replace(/\\"/g, '"'));
  return found;
}

describe("French on the focus, plan and capture screens", () => {
  for (const file of SCREENS) {
    it(file, () => {
      const missing = sentences(file).filter((s) => !(s in fr));
      expect(missing).toEqual([]);
    });
  }
});
