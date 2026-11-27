import { Navigate } from "react-router";
import type { ReactElement } from "react";
import { CalendarPage } from "./features/calendar/CalendarPage";
import { ContextAnchorPage } from "./features/capture/ContextAnchorPage";
import { NotificationsPage } from "./features/notifications/NotificationsPage";
import { BreakPage } from "./features/focus/BreakPage";
import { MeetingNotesPage } from "./features/meetings/MeetingNotesPage";
import { MeetingsPage } from "./features/meetings/MeetingsPage";
import { MentorHomePage, MentorReportPage, MentorReportsPage, MentorRequestsPage } from "./features/mentor/MentorPages";
import { MyMentorPage } from "./features/mentor/MyMentorPage";
import { PlanMyDayPage } from "./features/planning/PlanMyDayPage";
import { GuidePage } from "./features/guide/GuidePage";
import { EveningReviewPage } from "./features/progress/EveningReviewPage";
import { ProgressPage } from "./features/progress/ProgressPage";
import { BrainDumpPage } from "./features/tasks/BrainDumpPage";
import { TaskDetailsPage } from "./features/tasks/TaskDetailsPage";
import { TasksPage } from "./features/tasks/TasksPage";
import { TemplatePage } from "./features/tasks/TemplatePage";
import { AddFilePage, FilePage, ResourcePage } from "./features/support/SupportDetails";
import { SupportPage } from "./features/support/SupportPage";
import { TodayPage } from "./features/today/TodayPage";
import { CheckinPage } from "./features/wellbeing/CheckinPage";
import { WellbeingPage } from "./features/wellbeing/WellbeingPage";
import { WritePage } from "./features/write/WritePage";
import type { Role } from "./lib/types";

/** Every signed-in page, in one list. "role" marks a page that belongs to interns or to mentors only;
 * pages without it (notifications, support, mentor requests) are for everyone. */
export const PAGES: { path: string; element: ReactElement; role?: Role }[] = [
  { path: "/today", role: "student", element: <TodayPage /> },
  { path: "/plan", role: "student", element: <PlanMyDayPage /> },
  { path: "/tasks", role: "student", element: <TasksPage /> },
  { path: "/tasks/new", role: "student", element: <TaskDetailsPage /> },
  { path: "/tasks/templates/new", role: "student", element: <TemplatePage /> },
  { path: "/tasks/templates/:id", role: "student", element: <TemplatePage /> },
  { path: "/tasks/:id", role: "student", element: <TaskDetailsPage /> },
  { path: "/calendar", role: "student", element: <CalendarPage /> },
  { path: "/brain-dump", role: "student", element: <BrainDumpPage /> },
  { path: "/break", role: "student", element: <BreakPage /> },
  { path: "/notifications", element: <NotificationsPage /> },
  { path: "/meetings", role: "student", element: <MeetingsPage /> },
  { path: "/meetings/:id", role: "student", element: <MeetingNotesPage /> },
  { path: "/write", role: "student", element: <WritePage /> },
  { path: "/wellbeing", role: "student", element: <WellbeingPage /> },
  { path: "/wellbeing/check-in", role: "student", element: <CheckinPage /> },
  { path: "/support", element: <SupportPage /> },
  { path: "/support/calm-kit/:situation", element: <SupportPage /> },
  { path: "/support/resources/:slug", element: <ResourcePage /> },
  // Pages that were removed: old links land somewhere sensible.
  { path: "/support/learning/*", element: <Navigate to="/support" replace /> },
  { path: "/support/files/new", element: <AddFilePage /> },
  { path: "/support/files/:id", element: <FilePage /> },
  { path: "/support/:section", element: <SupportPage /> },
  { path: "/progress", role: "student", element: <ProgressPage /> },
  { path: "/my-mentor", role: "student", element: <MyMentorPage /> },
  { path: "/guide", role: "student", element: <GuidePage /> },
  { path: "/guide/:slug", role: "student", element: <GuidePage /> },
  { path: "/progress/evening", role: "student", element: <EveningReviewPage /> },
  { path: "/capture", role: "student", element: <ContextAnchorPage /> },
  { path: "/mentor", role: "mentor", element: <MentorHomePage /> },
  { path: "/mentor/requests", element: <MentorRequestsPage /> },
  { path: "/mentor/reports", role: "mentor", element: <MentorReportsPage /> },
  { path: "/mentor/reports/:id", role: "mentor", element: <MentorReportPage /> },
];
