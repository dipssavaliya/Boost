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

/** Every signed-in page, in one list. */
export const PAGES: { path: string; element: ReactElement }[] = [
  { path: "/today", element: <TodayPage /> },
  { path: "/plan", element: <PlanMyDayPage /> },
  { path: "/tasks", element: <TasksPage /> },
  { path: "/tasks/new", element: <TaskDetailsPage /> },
  { path: "/tasks/templates/new", element: <TemplatePage /> },
  { path: "/tasks/templates/:id", element: <TemplatePage /> },
  { path: "/tasks/:id", element: <TaskDetailsPage /> },
  { path: "/calendar", element: <CalendarPage /> },
  { path: "/brain-dump", element: <BrainDumpPage /> },
  { path: "/break", element: <BreakPage /> },
  { path: "/notifications", element: <NotificationsPage /> },
  { path: "/meetings", element: <MeetingsPage /> },
  { path: "/meetings/:id", element: <MeetingNotesPage /> },
  { path: "/write", element: <WritePage /> },
  { path: "/wellbeing", element: <WellbeingPage /> },
  { path: "/wellbeing/check-in", element: <CheckinPage /> },
  { path: "/support", element: <SupportPage /> },
  { path: "/support/calm-kit/:situation", element: <SupportPage /> },
  { path: "/support/resources/:slug", element: <ResourcePage /> },
  // Pages that were removed: old links land somewhere sensible.
  { path: "/support/learning/*", element: <Navigate to="/support" replace /> },
  { path: "/support/files/new", element: <AddFilePage /> },
  { path: "/support/files/:id", element: <FilePage /> },
  { path: "/support/:section", element: <SupportPage /> },
  { path: "/progress", element: <ProgressPage /> },
  { path: "/my-mentor", element: <MyMentorPage /> },
  { path: "/progress/evening", element: <EveningReviewPage /> },
  { path: "/capture", element: <ContextAnchorPage /> },
  { path: "/mentor", element: <MentorHomePage /> },
  { path: "/mentor/requests", element: <MentorRequestsPage /> },
  { path: "/mentor/reports", element: <MentorReportsPage /> },
  { path: "/mentor/reports/:id", element: <MentorReportPage /> },
];
