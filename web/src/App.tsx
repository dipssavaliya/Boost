import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { AppShell } from "./components/layout/AppShell";
import { LoadingState } from "./components/ui";
import { useSession } from "./lib/session";
import { CreateAccountPage, ResetPasswordPage, SignInPage } from "./features/auth/AuthPages";
import { WelcomePage } from "./features/welcome/WelcomePage";
import { MorePage } from "./features/settings/MorePage";
import { AccountSettings } from "./features/settings/AccountSettings";
import { CalendarsSettings } from "./features/settings/CalendarsSettings";
import { ComfortSettings } from "./features/settings/ComfortSettings";
import { LanguageSettings, TimeZoneSettings } from "./features/settings/LanguageSettings";
import { PrivacySettings } from "./features/settings/PrivacySettings";
import { RemindersSettings } from "./features/settings/RemindersSettings";
import { SettingsLayout } from "./features/settings/SettingsLayout";
import { SoundsSettings } from "./features/settings/SoundsSettings";
import { PAGES } from "./pages";
import { CaptureProvider } from "./features/capture/CaptureOverlay";
import { FloatingTimerProvider } from "./features/focus/FloatingTimer";
import { FocusPage } from "./features/focus/FocusPage";
import { QuickAccessPage } from "./features/quick/QuickAccessPage";
import { IdleGuard } from "./features/auth/IdleGuard";
import { FocusAlerts } from "./features/focus/FocusAlerts";
import { tr } from "./lib/format";
import type { Role } from "./lib/types";

function Starting() {
  return (
    <div className="starting">
      <LoadingState label={tr("Opening Boost")} />
    </div>
  );
}

function SignedIn({ children }: { children: ReactNode }) {
  const { status, profile } = useSession();
  const location = useLocation();
  if (status === "loading") return <Starting />;
  if (status === "signedOut") return <Navigate to="/signin" replace state={{ from: location.pathname + location.search }} />;
  // The welcome steps are about an intern's own work, so mentors go straight to their students.
  if (profile && !profile.welcomeDone && profile.role !== "mentor" && location.pathname !== "/welcome") return <Navigate to="/welcome" replace />;
  return (
    <FloatingTimerProvider>
      <CaptureProvider>
        {children}
        <FocusAlerts />
      </CaptureProvider>
      <IdleGuard />
    </FloatingTimerProvider>
  );
}

/** A page that belongs to interns or to mentors only. Anyone else who lands on it (an old link, or the page
 * the last person was on before signing out on this computer) goes to their own home page instead. */
function OnlyFor({ role, children }: { role: Role; children: ReactNode }) {
  const { profile } = useSession();
  if (profile && profile.role !== role) return <Navigate to={profile.role === "mentor" ? "/mentor" : "/today"} replace />;
  return <>{children}</>;
}

function SignedOut({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const location = useLocation();
  if (status === "loading") return <Starting />;
  if (status === "signedIn") {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from && from !== "/signin" ? from : "/"} replace />;
  }
  return <>{children}</>;
}

function Home() {
  const { profile } = useSession();
  return <Navigate to={profile?.role === "mentor" ? "/mentor" : "/today"} replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/signin" element={<SignedOut><SignInPage /></SignedOut>} />
      <Route path="/create-account" element={<SignedOut><CreateAccountPage /></SignedOut>} />
      <Route path="/reset-password" element={<SignedOut><ResetPasswordPage /></SignedOut>} />
      <Route path="/welcome" element={<SignedIn><OnlyFor role="student"><WelcomePage /></OnlyFor></SignedIn>} />
      <Route path="/focus" element={<SignedIn><OnlyFor role="student"><FocusPage /></OnlyFor></SignedIn>} />
      <Route path="/now" element={<SignedIn><OnlyFor role="student"><QuickAccessPage /></OnlyFor></SignedIn>} />
      <Route element={<SignedIn><AppShell /></SignedIn>}>
        <Route index element={<Home />} />
        <Route path="/settings" element={<SettingsLayout />}>
          <Route index element={<Navigate to="/settings/comfort" replace />} />
          <Route path="comfort" element={<ComfortSettings />} />
          <Route path="sounds" element={<SoundsSettings />} />
          <Route
            path="language"
            element={
              <>
                <LanguageSettings />
                <TimeZoneSettings />
              </>
            }
          />
          <Route path="reminders" element={<RemindersSettings />} />
          <Route path="calendars" element={<CalendarsSettings />} />
          <Route path="privacy" element={<PrivacySettings />} />
          <Route path="account" element={<AccountSettings />} />
        </Route>
        <Route path="/more" element={<MorePage />} />
        {PAGES.map(({ path, element, role }) => (
          <Route key={path} path={path} element={role ? <OnlyFor role={role}>{element}</OnlyFor> : element} />
        ))}
        <Route path="*" element={<Home />} />
      </Route>
    </Routes>
  );
}
