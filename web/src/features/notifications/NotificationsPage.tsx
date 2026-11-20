import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Button, ErrorState, LinkButton, LoadingState, PageHeader } from "../../components/ui";
import { todayString, weekdayIndex, whenItHappened, zoneDay, zoneMinute } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { noticeDetail, noticeTitle, useNoticeActions, useNotices, type Notice } from "../../lib/notices";
import { useSession } from "../../lib/session";
import { claimOnce, notifyIfHidden } from "../../lib/alerts";
import { playSound } from "../../lib/sounds";
import { QuietHours } from "../settings/RemindersSettings";

function NoticeRow({ notice, unread }: { notice: Notice; unread: boolean }) {
  const t = useT();
  const { markRead } = useNoticeActions();
  return (
    <li className={`notice-row${unread ? " is-new" : ""}`}>
      {unread && <span className="notice-row__dot" aria-label={t("New")} />}
      <div className="notice-row__body">
        <p className="strong">{noticeTitle(t, notice)}</p>
        {notice.detail && <p className="small muted">{noticeDetail(t, notice)}</p>}
        {notice.link && (
          <Link to={notice.link} className="small strong" onClick={() => !notice.read && markRead.mutate(notice.id)}>
            {t(notice.linkLabel ?? "Open")}
          </Link>
        )}
      </div>
      <span className="small muted notice-row__time">{whenItHappened(notice.createdAt, todayString())}</span>
    </li>
  );
}

export function NotificationsPage() {
  const t = useT();
  const { profile } = useSession();
  const notices = useNotices();
  const { markAllRead } = useNoticeActions();
  const [permission, setPermission] = useState(() => (typeof Notification === "undefined" ? "unsupported" : Notification.permission));

  if (notices.isPending) return <LoadingState />;
  if (notices.isError) return <ErrorState error={notices.error} onRetry={() => notices.refetch()} />;
  const fresh = notices.data.filter((n) => !n.read);
  const earlier = notices.data.filter((n) => n.read);

  return (
    <div className="stack">
      <PageHeader
        title={t("Notifications")}
        description={t("Reminders and updates from Boost. You choose which ones you get.")}
        actions={
          <>
            <LinkButton to="/settings/reminders" className="btn--accent-outline">
              {t("Notification settings")}
            </LinkButton>
            <Button className="btn--accent-outline" disabled={!fresh.length} onClick={() => markAllRead.mutate()}>
              {t("Mark all read")}
            </Button>
          </>
        }
      />
      <section className="card stack-sm" aria-labelledby="notices-new">
        <h2 id="notices-new">{t("New")}</h2>
        {fresh.length ? (
          <ul className="notice-list">
            {fresh.map((n) => (
              <NoticeRow key={n.id} notice={n} unread />
            ))}
          </ul>
        ) : (
          <p className="muted">{t("You're all caught up.")}</p>
        )}
      </section>
      {earlier.length > 0 && (
        <section className="card stack-sm" aria-labelledby="notices-earlier">
          <h2 id="notices-earlier">{t("Earlier")}</h2>
          <ul className="notice-list">
            {earlier.map((n) => (
              <NoticeRow key={n.id} notice={n} unread={false} />
            ))}
          </ul>
        </section>
      )}
      {profile && (
        <p className="small">
          <QuietHours settings={profile.notifications} /> {t("Boost stays silent during focus and meetings.")}{" "}
          <Link to="/settings/reminders" className="strong">
            {t("Change")}
          </Link>
        </p>
      )}
      {permission === "default" && (
        <p className="small muted">
          {t("Want reminders to pop up on this computer, even when Boost is in the background?")}{" "}
          <button type="button" className="link-button strong" onClick={() => void Notification.requestPermission().then(setPermission)}>
            {t("Turn on pop-ups")}
          </button>
        </p>
      )}
    </div>
  );
}

/** Quiet hours, as minutes since midnight, and whether "now" is inside them. */
function inQuietHours(from: string, to: string, weekends: boolean, now = new Date()): boolean {
  if (weekends && weekdayIndex(zoneDay(now)) >= 5) return true;
  const toMin = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  const minute = zoneMinute(now);
  const a = toMin(from);
  const b = toMin(to);
  return a <= b ? minute >= a && minute < b : minute >= a || minute < b;
}

/**
 * Plays the notification sound and shows a system pop-up for new notices, outside quiet hours.
 * Lives in the app shell so it works on every screen.
 */
export function NoticeWatcher() {
  const { profile } = useSession();
  const notices = useNotices();
  const seen = useRef<Set<string> | null>(null);
  const t = useT();
  useEffect(() => {
    if (!notices.data || !profile) return;
    const ids = new Set(notices.data.map((n) => n.id));
    if (seen.current === null) {
      seen.current = ids;
      return;
    }
    const fresh = notices.data.filter((n) => !n.read && !seen.current!.has(n.id));
    seen.current = ids;
    if (!fresh.length) return;
    const quiet = inQuietHours(profile.notifications.quietFrom, profile.notifications.quietTo, profile.notifications.quietWeekends);
    if (quiet) return;
    const sounds = profile.sounds;
    // One sound however many Boost windows are open; a system notification only when Boost is hidden.
    void claimOnce(`notice-${fresh[0].id}`).then((mine) => {
      if (!mine) return;
      playSound(sounds.notification, sounds.volume);
      for (const n of fresh.slice(0, 3)) notifyIfHidden(noticeTitle(t, n), noticeDetail(t, n) ?? "", n.id);
    });
  }, [notices.data, profile, t]);
  return null;
}
