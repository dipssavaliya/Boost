import { useEffect } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { Button, PageHeader } from "../../components/ui";
import { useT } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { useTour } from "../tour/SiteTour";

export const SETTINGS_SECTIONS = [
  { to: "/settings/comfort", label: "Comfort" },
  { to: "/settings/sounds", label: "Sounds" },
  { to: "/settings/language", label: "Language and time zone" },
  { to: "/settings/reminders", label: "Reminders and notifications" },
  { to: "/settings/calendars", label: "Calendars and apps" },
  { to: "/settings/privacy", label: "Privacy" },
  { to: "/settings/account", label: "Account and security" },
];

/** Settings: a short list of sections on the left, the chosen one on the right. */
export function SettingsLayout() {
  const t = useT();
  const navigate = useNavigate();
  const { profile } = useSession();
  const tour = useTour();
  useJumpToPart();
  return (
    <div className="stack">
      <PageHeader
        title={t("Settings")}
        description={t("Changes save by themselves and show straight away.")}
        actions={
          <>
            {profile?.role !== "mentor" && (
              <>
                <Button onClick={tour.start}>{t("Take the tour")}</Button>
                <Button onClick={() => navigate("/welcome?replay=1")}>{t("Replay the welcome steps")}</Button>
              </>
            )}
          </>
        }
      />
      <div className="settings-layout">
        <nav className="card subnav settings-nav" aria-label={t("Settings sections")}>
          <ul>
            {SETTINGS_SECTIONS.map((s) => (
              <li key={s.to}>
                <NavLink to={s.to} className="subnav__link">
                  {t(s.label)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="stack">
          <Outlet />
        </div>
      </div>
    </div>
  );
}

/** One white card per settings section, with its title. */
export function SettingsCard({ title, children, id }: { title: string; children: React.ReactNode; id?: string }) {
  return (
    <section className="card settings-card stack" aria-labelledby={id ? `${id}-title` : undefined} id={id}>
      <h2 id={id ? `${id}-title` : undefined}>{title}</h2>
      {children}
    </section>
  );
}

/**
 * A link such as /settings/privacy#ai lands on that part of the page (the AI and speech box), marked
 * for a moment so it is easy to see. The part may appear a little after the page, once its data is in.
 */
function useJumpToPart() {
  const { hash, pathname } = useLocation();
  useEffect(() => {
    if (!hash) return;
    let tries = 0;
    let timer = 0;
    const find = () => {
      const part = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (!part) {
        if (tries++ < 30) timer = window.setTimeout(find, 100);
        return;
      }
      part.scrollIntoView({ block: "start" });
      if (!part.hasAttribute("tabindex")) part.setAttribute("tabindex", "-1");
      part.focus({ preventScroll: true });
      part.classList.add("is-jump-target");
      timer = window.setTimeout(() => part.classList.remove("is-jump-target"), 2500);
    };
    find();
    return () => window.clearTimeout(timer);
  }, [hash, pathname]);
}
