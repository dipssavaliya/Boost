import { useEffect, useRef } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { FocusMenuCard } from "../../features/focus/FocusMenuCard";
import { NoticeWatcher } from "../../features/notifications/NotificationsPage";
import { usePauseKey } from "../../features/quick/usePauseKey";
import { TourProvider, useTour } from "../../features/tour/SiteTour";
import { KEY_LABEL } from "../../lib/capture";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import { useUnreadCount } from "../../lib/notices";
import { useSession } from "../../lib/session";
import { rememberPage } from "../../lib/support";
import type { Profile } from "../../lib/types";
import { Icon, type IconName } from "../ui";
import { SignOutButton } from "./SignOutButton";

interface Place {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
}

/** Same places, same order, same words on every screen. */
const STUDENT_PLACES: Place[] = [
  { to: "/today", label: "Today", icon: "today" },
  { to: "/tasks", label: "Tasks", icon: "tasks" },
  { to: "/calendar", label: "Calendar", icon: "calendar" },
  { to: "/meetings", label: "Meetings", icon: "meetings" },
  { to: "/wellbeing", label: "Wellbeing", icon: "wellbeing" },
  { to: "/support", label: "Support", icon: "support" },
  { to: "/progress", label: "Progress", icon: "progress" },
];

const MENTOR_PLACES: Place[] = [
  { to: "/mentor", label: "Students", icon: "people", end: true },
  { to: "/mentor/reports", label: "Reports", icon: "document" },
];

/** Phones get five places at the bottom; the rest sit under "More". */
const STUDENT_TABS: Place[] = [
  { to: "/today", label: "Today", icon: "today" },
  { to: "/tasks", label: "Tasks", icon: "tasks" },
  { to: "/capture", label: "Capture", icon: "plus" },
  { to: "/calendar", label: "Calendar", icon: "calendar" },
  { to: "/more", label: "More", icon: "more" },
];

const MENTOR_TABS: Place[] = [
  { to: "/mentor", label: "Students", icon: "people", end: true },
  { to: "/mentor/reports", label: "Reports", icon: "document" },
  { to: "/support/help", label: "Help", icon: "help" },
  { to: "/notifications", label: "Notifications", icon: "bell" },
  { to: "/settings", label: "Settings", icon: "settings" },
];

/** After moving to another page, put focus on its heading (for keyboard and screen reader users). */
function useFocusOnNavigate() {
  const { pathname, hash } = useLocation();
  const first = useRef(true);
  useEffect(() => rememberPage(pathname), [pathname]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // A link to one part of a page (/settings/privacy#ai) lands on that part instead.
    if (hash) return;
    const t = window.setTimeout(() => {
      document.getElementById("page-title")?.focus();
      window.scrollTo({ top: 0 });
    }, 0);
    return () => window.clearTimeout(t);
  }, [pathname, hash]);
}

export function BrandMark() {
  return (
    <span className="brand__mark" aria-hidden="true">
      <Icon name="logo" size={24} strokeWidth={2} />
    </span>
  );
}

function initials(name: string) {
  return name.trim().charAt(0).toUpperCase() || "?";
}

/** "Intern · Mentor: Priya" */
export function useRoleLine(profile: Profile | null): string {
  const t = useT();
  if (!profile) return "";
  if (profile.role === "mentor") return profile.jobTitle || t("Mentor");
  const role = profile.jobTitle || t("Intern");
  return profile.mentor ? `${role} · ${t("Mentor: {name}", { name: profile.mentor.name.split(" ")[0] })}` : role;
}

function MainMenu() {
  const { profile } = useSession();
  const { preferences } = usePreferences();
  const t = useT();
  const unread = useUnreadCount();
  const roleLine = useRoleLine(profile);
  const mentor = profile?.role === "mentor";
  const places = mentor ? MENTOR_PLACES : STUDENT_PLACES;
  return (
    <nav className="menu-side" aria-label={t("Main menu")}>
      <div className="menu-side__inner">
        <Link to="/" className="brand">
          <BrandMark />
          <span className="brand__text">
            <span className="brand__name">Boost</span>
            {mentor && <span className="brand__sub">{t("Mentor")}</span>}
          </span>
        </Link>

        {!mentor && (
          <div className="menu-actions">
            <Link to="/capture" className="menu-capture" data-tour="capture">
              <span>
                <Icon name="capture" size={20} />
                {t("Capture")}
              </span>
              <kbd>{t(KEY_LABEL[preferences.captureKey])}</kbd>
            </Link>
            <Link to="/write" className="menu-write" data-tour="write">
              <Icon name="write" size={20} />
              {t("Write with Boost")}
            </Link>
          </div>
        )}

        <ul className="menu-list">
          {places.map((place) => (
            <li key={place.to}>
              <NavLink to={place.to} end={place.end} className="menu-link" data-tour={place.to.slice(1)}>
                <span>
                  <Icon name={place.icon} />
                  {t(place.label)}
                </span>
              </NavLink>
            </li>
          ))}
        </ul>

        {!mentor && <FocusMenuCard />}

        <div className="menu-bottom">
          <NavLink to="/notifications" className="menu-link">
            <span>
              <Icon name="bell" />
              {t("Notifications")}
            </span>
            {unread > 0 && (
              <span className="menu-badge" title={t("{n} new", { n: unread })}>
                <span aria-hidden="true">{unread}</span>
                <span className="visually-hidden">{t("{n} new", { n: unread })}</span>
              </span>
            )}
          </NavLink>
          {!mentor && (
            <NavLink to="/guide" className="menu-link" data-tour="guide">
              <span>
                <Icon name="book" />
                {t("Platform guide")}
              </span>
            </NavLink>
          )}
          {!mentor && (
            <NavLink to="/support/help" className="menu-link" data-tour="help">
              <span>
                <Icon name="help" />
                {t("Ask for help")}
              </span>
            </NavLink>
          )}
          {!mentor && (
            <NavLink to="/my-mentor" className="menu-link" data-tour="mentor">
              <span>
                <Icon name="people" />
                {t("My mentor")}
              </span>
            </NavLink>
          )}
          <NavLink to="/settings" className="menu-link" data-tour="settings">
            <span>
              <Icon name="settings" />
              {t("Settings")}
            </span>
          </NavLink>
          {profile && (
            <Link to="/settings/account" className="menu-profile">
              <span className="avatar" aria-hidden="true">
                {initials(profile.name)}
              </span>
              <span className="menu-profile__text">
                <span className="strong">{profile.name.split(" ")[0]}</span>
                <span className="small muted">{roleLine}</span>
              </span>
            </Link>
          )}
        </div>
      </div>
    </nav>
  );
}

function TabBar() {
  const { profile } = useSession();
  const t = useT();
  const tabs = profile?.role === "mentor" ? MENTOR_TABS : STUDENT_TABS;
  return (
    <nav className="tabbar" aria-label={t("Main menu")}>
      <ul>
        {tabs.map((tab) =>
          tab.to === "/capture" ? (
            <li key={tab.to} className="tabbar__capture">
              <NavLink to={tab.to} aria-label={t("Capture a thought")} data-tour="capture">
                <span className="tabbar__plus">
                  <Icon name="plus" size={26} strokeWidth={2.2} />
                </span>
              </NavLink>
            </li>
          ) : (
            <li key={tab.to}>
              <NavLink to={tab.to} end={tab.end} data-tour={tab.to.slice(1)}>
                <Icon name={tab.icon} size={24} />
                <span>{t(tab.label)}</span>
              </NavLink>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}

export function AppShell() {
  return (
    <TourProvider>
      <Shell />
    </TourProvider>
  );
}

/** While the tour is open, the screens behind it can be seen but not used. */
function Shell() {
  useFocusOnNavigate();
  usePauseKey();
  const t = useT();
  const { touring } = useTour();
  return (
    <div className="shell" inert={touring}>
      <a className="skip-link" href="#main">
        {t("Skip to main content")}
      </a>
      <NoticeWatcher />
      <MainMenu />
      <main id="main" className="shell__main" tabIndex={-1}>
        <div className="shell__top">
          <SignOutButton />
        </div>
        <Outlet />
      </main>
      <TabBar />
    </div>
  );
}

export { STUDENT_PLACES };
