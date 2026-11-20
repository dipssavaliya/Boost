import { Link } from "react-router";
import { Button, Icon, LinkButton } from "../../components/ui";
import { clock, timeOfDay } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { noticeDetail, noticeTitle, useNoticeActions } from "../../lib/notices";
import { usePreferences } from "../../lib/preferences";
import { BODY_TEXT, useTodayAction, type TodayInfo } from "../../lib/today";

function NoticesCard({ info }: { info: TodayInfo }) {
  const t = useT();
  const { markRead, markAllRead } = useNoticeActions();
  const action = useTodayAction();
  if (!info.notices.length) return null;
  return (
    <section className="card stack-sm side-card" aria-labelledby="today-notices">
      <div className="card-head">
        <h2 id="today-notices" className="h3">
          {t("Notifications")} <Link to="/notifications" className="small strong">{t("See all")}</Link>
        </h2>
        {info.unread > 0 && (
          <button type="button" className="link-button small strong" onClick={() => markAllRead.mutate(undefined, { onSuccess: () => action.reset() })}>
            {t("Mark all read")}
          </button>
        )}
      </div>
      <ul className="side-list">
        {info.notices.map((n) => (
          <li key={n.id}>
            {n.link && !n.linkLabel ? (
              <Link to={n.link} className="strong" onClick={() => markRead.mutate(n.id)}>
                {noticeTitle(t, n)}
              </Link>
            ) : (
              <p className="strong">{noticeTitle(t, n)}</p>
            )}
            {n.detail && <p className="small muted">{noticeDetail(t, n)}</p>}
            {n.link && n.linkLabel && (
              <Link to={n.link} className="small strong" onClick={() => markRead.mutate(n.id)}>
                {t(n.linkLabel)}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function CapturesCard({ info }: { info: TodayInfo }) {
  const t = useT();
  if (!info.captures.length) return null;
  return (
    <section className="card stack-sm side-card" aria-labelledby="today-captures">
      <div className="card-head">
        <h2 id="today-captures" className="h3">
          {t("Captured today")}
        </h2>
        <Link to="/capture" className="small strong">
          {t("Timeline")}
        </Link>
      </div>
      <ul className="side-list side-list--times">
        {info.captures.map((c) => (
          <li key={c.id}>
            <span className="small muted">{clock(c.minute)}</span>
            <Link to="/capture" className="small">
              {captureLabel(t, c)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function BodyCard({ info }: { info: TodayInfo }) {
  const t = useT();
  const action = useTodayAction();
  const card = info.body;
  if (!card) return null;
  const text = BODY_TEXT[card.kind];
  const stop = () => action.mutate({ path: "/me/today-cards", method: "PATCH", body: { water: false } });
  if (card.state === "logged" || card.state === "snoozed") {
    return (
      <section className="card stack-sm side-card" aria-live="polite">
        <p className="strong tone-done">
          <Icon name="check" size={18} />{" "}
          {card.state === "logged" ? t(text.done, { time: timeOfDay(card.loggedAt!) }) : t("I will remind you at {time}", { time: timeOfDay(card.snoozedUntil!) })}
        </p>
        <p className="small muted">
          {card.state === "logged"
            ? card.nextAt
              ? t("Next reminder around {time}. It stays quiet during focus and meetings.", { time: timeOfDay(card.nextAt) })
              : t("No more reminders like this today.")
            : t("Nothing else changes. You can turn these reminders off any time.")}
        </p>
        <div className="row small">
          <button
            type="button"
            className="link-button strong"
            disabled={action.isPending}
            onClick={() =>
              card.state === "logged" ? action.mutate({ path: `/today/body/logs/${card.logId}`, method: "DELETE" }) : action.mutate({ path: `/today/body/${card.kind}/snooze`, method: "DELETE" })
            }
          >
            {t("Undo")}
          </button>
          <Link to="/settings/reminders" className="strong">
            {t("Change reminders")}
          </Link>
        </div>
        <button type="button" className="link-button small strong" style={{ justifySelf: "start" }} onClick={stop}>
          {t("Stop seeing this")}
        </button>
      </section>
    );
  }
  return (
    <section className="card stack-sm side-card" aria-labelledby="body-title">
      <h2 id="body-title" className="h3 row" style={{ gap: "var(--space-2)" }}>
        <Icon name={text.icon} /> {t(text.ask)}
      </h2>
      <p className="small muted">{t("A gentle reminder you chose. It goes quiet during focus and meetings.")}</p>
      <div className="row">
        <Button disabled={action.isPending} onClick={() => action.mutate({ path: `/today/body/${card.kind}/log` })}>
          {t("Done")}
        </Button>
        <Button disabled={action.isPending} onClick={() => action.mutate({ path: `/today/body/${card.kind}/snooze`, body: { minutes: 15 } })}>
          {t("In 15 min")}
        </Button>
      </div>
      <div className="row small">
        <Link to="/settings/reminders" className="strong">
          {t("Change reminders")}
        </Link>
        <button type="button" className="link-button strong" onClick={stop}>
          {t("Stop seeing this")}
        </button>
      </div>
    </section>
  );
}

function CheckinCard({ info }: { info: TodayInfo }) {
  const t = useT();
  const action = useTodayAction();
  if (!info.checkin.show) return null;
  return (
    <section className="card stack-sm side-card" aria-labelledby="checkin-title">
      <h2 id="checkin-title" className="h3">
        {t("How is your energy today?")}
      </h2>
      <p className="small muted">{t("Daily check-in · about 2 minutes · only you see it")}</p>
      <div className="row">
        <LinkButton to="/wellbeing/check-in" className="btn--accent-outline">
          {t("Start check-in")}
        </LinkButton>
        <button type="button" className="link-button strong" onClick={() => action.mutate({ path: "/me/today-cards", method: "PATCH", body: { checkin: false } })}>
          {t("Stop seeing this")}
        </button>
      </div>
    </section>
  );
}

/** "Screenshot: …", "Voice note · 0:42", in the reader's language. */
function captureLabel(t: ReturnType<typeof useT>, c: TodayInfo["captures"][number]): string {
  const time = c.seconds != null ? `${Math.floor(c.seconds / 60)}:${String(c.seconds % 60).padStart(2, "0")}` : "";
  if (c.kind === "screenshot") return c.note ? t("Screenshot: {note}", { note: c.note }) : t("Screenshot");
  if (c.kind === "audio") return t("Voice note · {time}", { time });
  if (c.kind === "video") return t("Screen clip · {time}", { time });
  return c.note || t("Note");
}

/** Right-hand column on Today: notices, captures, a body reminder and the check-in prompt. */
export function TodaySide({ info }: { info: TodayInfo | undefined }) {
  const { preferences } = usePreferences();
  if (!info) return <div />;
  return (
    <div className="stack">
      <NoticesCard info={info} />
      {!preferences.fewerThings && <CapturesCard info={info} />}
      <BodyCard info={info} />
      {!preferences.fewerThings && <CheckinCard info={info} />}
    </div>
  );
}
