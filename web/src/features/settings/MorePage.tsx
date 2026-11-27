import { useEffect } from "react";
import { Link } from "react-router";
import { Icon, PageHeader, type IconName } from "../../components/ui";
import { useT } from "../../lib/i18n";
import { useUnreadCount } from "../../lib/notices";

const PLACES: { to: string; label: string; icon: IconName }[] = [
  { to: "/meetings", label: "Meetings", icon: "meetings" },
  { to: "/write", label: "Write with Boost", icon: "write" },
  { to: "/wellbeing", label: "Wellbeing", icon: "wellbeing" },
  { to: "/support", label: "Support", icon: "support" },
  { to: "/progress", label: "Progress", icon: "progress" },
  { to: "/guide", label: "Platform guide", icon: "book" },
  { to: "/support/help", label: "Ask for help", icon: "help" },
  { to: "/my-mentor", label: "My mentor", icon: "people" },
  { to: "/now", label: "Quick access", icon: "timer" },
  { to: "/notifications", label: "Notifications", icon: "bell" },
  { to: "/settings", label: "Settings", icon: "settings" },
];

/** Phones: everything that doesn't fit in the bottom bar, in the same order as the desktop menu. */
export function MorePage() {
  const t = useT();
  const unread = useUnreadCount();
  useEffect(() => {
    document.title = `${t("More")} · Boost`;
  }, [t]);
  return (
    <div className="stack">
      <PageHeader title={t("More")} />
      <ul className="more-list">
        {PLACES.map((place) => (
          <li key={place.to}>
            <Link to={place.to} className="more-link">
              <span>
                <Icon name={place.icon} />
                {t(place.label)}
              </span>
              {place.to === "/notifications" && unread > 0 ? <span className="menu-badge">{t("{n} new", { n: unread })}</span> : <Icon name="forward" size={18} />}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
