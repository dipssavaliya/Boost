import { Link } from "react-router";
import { Button } from "../../components/ui";
import { duration } from "../../lib/format";
import { plural, useT } from "../../lib/i18n";
import { useTodayAction, type TodayInfo } from "../../lib/today";

/** Top of Today: what happened yesterday, in one calm line. Never "overdue". */
export function MorningReview({ info }: { info: TodayInfo | undefined }) {
  const t = useT();
  const action = useTodayAction();
  if (!info) return null;
  const r = info.review;
  if (r.hidden) {
    return (
      <div className="review-hidden">
        <p className="small muted">{t("Morning review is hidden for today.")}</p>
        <button type="button" className="link-button small strong" onClick={() => action.mutate({ path: "/today/review/show" })}>
          {t("Show it again")}
        </button>
      </div>
    );
  }
  return (
    <section className="card review-strip" aria-labelledby="review-title">
      <div className="review-strip__text">
        <h2 id="review-title" className="h3">
          {t("Your morning review")}
        </h2>
        <p className="review-strip__facts">
          <span>
            {t("Yesterday:")} <strong>{plural(t, r.yesterdayDone, "{n} task done", "{n} tasks done")}</strong>
          </span>
          {r.focusMinutes > 0 && (
            <span>
              {t("Focus time:")} <strong>{duration(r.focusMinutes)}</strong>
            </span>
          )}
          <span>
            {r.movedCount > 0 ? (
              <>
                <strong>{plural(t, r.movedCount, "{n} task", "{n} tasks")}</strong> {t("moved to today, nothing missed")}
              </>
            ) : (
              t("Nothing moved over. A fresh start.")
            )}
          </span>
        </p>
        {r.note && (
          <p className="small review-strip__note">
            <strong>{t("You wanted to get ready for:")}</strong> {r.note}
          </p>
        )}
      </div>
      <div className="row">
        <Link to={`/calendar?mode=day&day=${r.yesterday}`} className="strong">
          {t("See yesterday")}
        </Link>
        <Button onClick={() => action.mutate({ path: "/today/review/hide" })}>{t("Hide for today")}</Button>
      </div>
    </section>
  );
}
