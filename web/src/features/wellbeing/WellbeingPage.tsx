import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button, ErrorState, IconButton, LinkButton, LoadingState, PageHeader, StatusNote, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { focusKey, type FocusState } from "../../lib/focus";
import { addDays, asDate, currentLocale, dayLong, timeOfDay } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import { MOOD_LABEL, MOODS, QUESTIONS, useWellbeing, useWellbeingAction, type Checkin, type MoodEntry, type Mood, type Overview } from "../../lib/wellbeing";

const MOOD_LEVEL: Record<Mood, number> = { great: 4, good: 3, okay: 2, struggling: 1, overwhelmed: 0 };

function MoodPicker({ current, onDone, onCancel }: { current: Mood | null; onDone: (entry: MoodEntry) => void; onCancel: () => void }) {
  const t = useT();
  const log = useWellbeingAction<MoodEntry>();
  const toast = useToast();
  return (
    <section className="card stack-sm mood-picker" aria-labelledby="mood-q">
      <div className="card-head">
        <h2 id="mood-q" className="h3">
          {current ? t("Change today's mood") : t("How do you feel right now?")}
        </h2>
        <button type="button" className="link-button strong" onClick={onCancel}>
          {t("Cancel")}
        </button>
      </div>
      <p className="small muted">
        {current
          ? t("You log one mood a day. Today you picked {mood}. Pick another one to change it.", { mood: t(MOOD_LABEL[current]) })
          : t("Pick one. You log one mood a day, and it is added to your mood log. Only you can see it.")}
      </p>
      <div className="row" role="group" aria-label={t("Moods")}>
        {MOODS.map((m) => (
          <Button
            key={m}
            aria-pressed={current === m}
            disabled={log.isPending || current === m}
            onClick={async () => {
              try {
                onDone(await log.mutateAsync({ path: "/moods", method: "POST", body: { mood: m } }));
              } catch (err) {
                toast(errorMessage(err), "error");
              }
            }}
          >
            {t(MOOD_LABEL[m])}
          </Button>
        ))}
      </div>
    </section>
  );
}

function Suggestions({ data }: { data: Overview }) {
  const t = useT();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const hide = useWellbeingAction();
  const s = data.suggestions;
  if (s.hidden) {
    return (
      <StatusNote onUndo={() => hide.mutate({ path: "/suggestions", body: { hidden: false } })} undoLabel={t("Show them again")} busy={hide.isPending}>
        {t("Suggestions are hidden for today.")}
      </StatusNote>
    );
  }
  if (!s.show) return null;

  async function rest() {
    try {
      // The break page reads the break from what Boost already knows, so it is put there first;
      // otherwise the page sees "no break" and goes back to Today.
      const state = await api<FocusState>("/focus/break/rest", { method: "POST", body: { minutes: 10 } });
      qc.setQueryData(focusKey, state);
      navigate("/break");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  return (
    <section className="card stack-sm" aria-labelledby="ideas-title">
      <div className="card-head">
        <h2 id="ideas-title">{t("Would any of these help today?")}</h2>
        <button type="button" className="link-button strong" onClick={() => hide.mutate({ path: "/suggestions", body: { hidden: true } })}>
          {t("Not today")}
        </button>
      </div>
      {s.reason && <p className="muted">{t(s.reason)}</p>}
      <ul className="idea-grid">
        {s.items.map((item) =>
          item.link === "action:rest" ? (
            <li key={item.key}>
              <button type="button" className="idea" onClick={rest}>
                <span className="strong">{t(item.title)}</span>
                <span className="small muted">{t(item.detail)}</span>
              </button>
            </li>
          ) : (
            <li key={item.key}>
              <Link to={item.link} className="idea">
                <span className="strong">{t(item.title)}</span>
                <span className="small muted">{t(item.detail)}</span>
              </Link>
            </li>
          ),
        )}
      </ul>
    </section>
  );
}

function CheckinSummary({ data }: { data: Overview }) {
  const t = useT();
  const c = data.checkin;
  return (
    <section className="card stack-sm" id="todays-checkin" aria-labelledby="checkin-sum">
      <h2 id="checkin-sum" className="h3 section-line">
        {t("Today's check-in")}
        {c?.updatedAt && <span className="small muted section-line__note"> · {timeOfDay(c.updatedAt)}</span>}
      </h2>
      {!c ? (
        <>
          <p className="muted">{t("You haven't checked in today. It takes about 2 minutes.")}</p>
          <LinkButton to="/wellbeing/check-in" className="btn--accent-outline" style={{ justifySelf: "start" }}>
            {t("Start check-in")}
          </LinkButton>
        </>
      ) : (
        <>
          <dl className="checkin-sum">
            {QUESTIONS.map((q) => {
              const v = c.answers[q.area];
              return (
                <div key={q.area}>
                  <dt>{t(q.name)}</dt>
                  <dd className="strong">
                    {v === undefined ? <span className="muted">{t("Not answered")}</span> : v === null ? <span className="muted">{t("Skipped")}</span> : t(q.short[v])}
                    {v != null && c.aboveUsual.includes(q.area) ? ` · ${t("more than usual")}` : ""}
                  </dd>
                </div>
              );
            })}
          </dl>
          {!c.finishedAt && (
            <LinkButton to="/wellbeing/check-in" size="sm" style={{ justifySelf: "start" }}>
              {t("Finish the check-in")}
            </LinkButton>
          )}
        </>
      )}
    </section>
  );
}

function MaskingCard({ data }: { data: Overview }) {
  const t = useT();
  const note = useWellbeingAction();
  const [justHidden, setJustHidden] = useState(false);
  const letter = { high: "H", some: "S", low: "L" } as const;
  const word = { high: t("high"), some: t("some"), low: t("low") } as const;
  return (
    <section className="card stack-sm" aria-labelledby="mask-title">
      <h2 id="mask-title" className="h3">
        {t("Masking, last 14 days")}
      </h2>
      <ol className="mask-days" aria-label={t("Masking each day, oldest first")}>
        {data.masking.map((d) => (
          <li key={d.day} className={`mask-day mask-day--${d.level ?? "none"}`} title={asDate(d.day).toLocaleDateString(currentLocale(), { weekday: "short", month: "short", day: "numeric" })}>
            <span aria-hidden="true">{d.level ? letter[d.level] : "·"}</span>
            <span className="visually-hidden">
              {asDate(d.day).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" })}: {d.level ? word[d.level] : t("no check-in")}
            </span>
          </li>
        ))}
      </ol>
      <p className="small muted">{t("H = high · S = some · L = low · today is on the right")}</p>
      {data.maskingStreak >= 5 && !data.maskingNoteHidden && (
        <div className="tone-box tone-box--attention stack-sm">
          <p className="strong">{t("High masking for {n} days in a row", { n: data.maskingStreak })}</p>
          <p className="small">{t("Long stretches like this often come before burnout. Would a lower-masking day help, like working from home or a quiet room?")}</p>
          <div className="row">
            <LinkButton to="/support/resources/autistic-burnout" size="sm" className="btn--attention-outline">
              {t("See ideas")}
            </LinkButton>
            <button
              type="button"
              className="link-button strong"
              onClick={() => note.mutate({ path: "/masking-note", body: { hidden: true } }, { onSuccess: () => setJustHidden(true) })}
            >
              {t("Dismiss")}
            </button>
          </div>
        </div>
      )}
      {justHidden && data.maskingNoteHidden && (
        <StatusNote
          className="status-note--plain"
          onUndo={() => note.mutate({ path: "/masking-note", body: { hidden: false } }, { onSuccess: () => setJustHidden(false) })}
          busy={note.isPending}
        >
          {t("Hidden for now. Boost will mention it again in a week if the pattern goes on.")}
        </StatusNote>
      )}
      <CheckinChart checkin={data.checkin} />
    </section>
  );
}

/**
 * Today's check-in as a picture: one bar per area, from "Not at all" to "Almost all the time". A thin mark
 * shows the usual level over the two weeks before; an area well above it is drawn in the attention colour.
 * The same facts are listed for screen readers.
 */
function CheckinChart({ checkin }: { checkin: Checkin | null }) {
  const t = useT();
  const answered = QUESTIONS.filter((q) => checkin?.answers[q.area] != null);
  const ROW = 26;
  const LABEL_W = 168;
  const LEFT = LABEL_W + 4;
  const RIGHT = 480;
  const x = (level: number) => LEFT + (level / 4) * (RIGHT - LEFT);
  const height = QUESTIONS.length * ROW + 26;
  const usual = checkin?.usual ?? {};
  return (
    <div className="stack-sm checkin-chart">
      <h3 className="h4">{t("Today's check-in at a glance")}</h3>
      {!checkin || answered.length === 0 ? (
        <p className="small muted">
          {t("Answer today's check-in to see it here.")} <Link to="/wellbeing/check-in">{t("Start today's check-in")}</Link>
        </p>
      ) : (
        <figure className="checkin-chart__figure">
          <svg viewBox={`0 0 488 ${height}`} role="img" aria-label={t("Today's check-in at a glance")}>
            {QUESTIONS.map((q, i) => {
              const value = checkin.answers[q.area];
              const mid = i * ROW + ROW / 2;
              const above = checkin.aboveUsual.includes(q.area);
              const was = usual[q.area];
              return (
                <g key={q.area}>
                  <text x={0} y={mid + 4} className="checkin-chart__label">
                    {t(q.name)}
                  </text>
                  <rect x={LEFT} y={mid - 6} width={RIGHT - LEFT} height={12} rx={6} className="checkin-chart__track" />
                  {value != null && <rect x={LEFT} y={mid - 6} width={Math.max(12, x(value) - LEFT)} height={12} rx={6} className={above ? "checkin-chart__bar checkin-chart__bar--above" : "checkin-chart__bar"} />}
                  {was != null && <line x1={x(was)} x2={x(was)} y1={mid - 10} y2={mid + 10} className="checkin-chart__usual" />}
                </g>
              );
            })}
            <text x={LEFT} y={height - 4} className="checkin-chart__label">
              {t("Not at all")}
            </text>
            <text x={RIGHT} y={height - 4} className="checkin-chart__label" textAnchor="end">
              {t("Almost all the time")}
            </text>
          </svg>
          <figcaption className="visually-hidden">
            <ul>
              {QUESTIONS.map((q) => {
                const value = checkin.answers[q.area];
                const was = usual[q.area];
                return (
                  <li key={q.area}>
                    {t(q.name)}: {value != null ? t(q.short[value]) : t("not answered")}
                    {was != null ? ` (${t("usual: {level}", { level: t(q.short[Math.round(was)]) })})` : ""}
                  </li>
                );
              })}
            </ul>
          </figcaption>
        </figure>
      )}
      {checkin && answered.length > 0 && (
        <p className="small muted checkin-chart__key">
          <span className="checkin-chart__swatch" aria-hidden="true" /> {t("today")}
          {Object.keys(usual).length > 0 ? (
            <>
              {" · "}
              <span className="checkin-chart__swatch checkin-chart__swatch--usual" aria-hidden="true" /> {t("your usual, last 2 weeks")}
              {checkin.aboveUsual.length > 0 && (
                <>
                  {" · "}
                  <span className="checkin-chart__swatch checkin-chart__swatch--above" aria-hidden="true" /> {t("higher than usual")}
                </>
              )}
            </>
          ) : (
            <> · {t("Your usual shows after 3 check-ins.")}</>
          )}
        </p>
      )}
    </div>
  );
}

/** How many days the mood log shows: today only, a week, 15 days or the month the log keeps. */
type MoodRange = 1 | 7 | 15 | 30;
const MOOD_RANGES: { days: MoodRange; label: string }[] = [
  { days: 1, label: "Daily" },
  { days: 7, label: "Weekly" },
  { days: 15, label: "Last 15 days" },
  { days: 30, label: "Last month" },
];
const RANGE_KEY = "boost.moodRange";

function savedRange(): MoodRange {
  try {
    const n = Number(localStorage.getItem(RANGE_KEY));
    return MOOD_RANGES.some((r) => r.days === n) ? (n as MoodRange) : 15;
  } catch {
    return 15;
  }
}

/**
 * Mood over the chosen days, as in the design: the five moods down the side, one point per day joined by a
 * line. A dot marks each day on Daily and Weekly; on the longer ranges, harder days and the latest one. The same
 * facts are listed for screen readers.
 */
function MoodChart({ moods, today, days }: { moods: MoodEntry[]; today: string; days: MoodRange }) {
  const t = useT();
  const first = addDays(today, -(days - 1));
  const byDay = new Map<string, number[]>();
  for (const m of moods) if (m.day >= first && m.day <= today) byDay.set(m.day, [...(byDay.get(m.day) ?? []), MOOD_LEVEL[m.mood]]);
  // Drawn on a 488 × 166 box, the size of the chart in the design; it scales with the card.
  const W = 488;
  const GRID_LEFT = 96;
  const GRID_RIGHT = 485;
  const PLOT_LEFT = 103;
  const PLOT_RIGHT = 476;
  const y = (level: number) => 17 + (4 - level) * 28;
  const x = (day: string) =>
    days === 1 ? (PLOT_LEFT + PLOT_RIGHT) / 2 : PLOT_LEFT + ((asDate(day).getTime() - asDate(first).getTime()) / 86_400_000 / (days - 1)) * (PLOT_RIGHT - PLOT_LEFT);
  const points = [...byDay.entries()].sort().map(([day, levels]) => ({ day, level: levels.reduce((a, b) => a + b, 0) / levels.length }));
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${y(p.level).toFixed(1)}`).join(" ");
  const short = (day: string) => asDate(day).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" });
  const weekday = (day: string) => asDate(day).toLocaleDateString(currentLocale(), { weekday: "short" });
  const dotted = (level: number, i: number) => days <= 7 || level <= 1 || i === points.length - 1;
  return (
    <figure className="mood-chart">
      <svg viewBox={`0 0 ${W} 168`} role="img" aria-label={days === 1 ? t("Today's mood") : t("Mood over the last {n} days", { n: days })}>
        {MOODS.map((m) => (
          <g key={m}>
            <line x1={GRID_LEFT} x2={GRID_RIGHT} y1={y(MOOD_LEVEL[m])} y2={y(MOOD_LEVEL[m])} className="mood-chart__grid" />
            <text x={0} y={y(MOOD_LEVEL[m]) + 4} className="mood-chart__label">
              {t(MOOD_LABEL[m])}
            </text>
          </g>
        ))}
        {points.length > 1 && <path d={path} className="mood-chart__line" />}
        {points.map((p, i) => (dotted(p.level, i) ? <circle key={p.day} cx={x(p.day)} cy={y(p.level)} r={4.5} className="mood-chart__dot" /> : null))}
        {points.length === 0 && (
          <text x={(PLOT_LEFT + PLOT_RIGHT) / 2} y={y(2) - 6} className="mood-chart__empty" textAnchor="middle">
            {days === 1 ? t("No mood logged today yet") : t("Your moods will show here")}
          </text>
        )}
        {days === 1 ? (
          <text x={(PLOT_LEFT + PLOT_RIGHT) / 2} y={160} className="mood-chart__label" textAnchor="middle">
            {t("Today")}
          </text>
        ) : days === 7 ? (
          Array.from({ length: 7 }, (_, i) => addDays(first, i)).map((d) => (
            <text key={d} x={x(d)} y={160} className="mood-chart__label" textAnchor="middle">
              {d === today ? t("Today") : weekday(d)}
            </text>
          ))
        ) : (
          <>
            <text x={GRID_LEFT} y={160} className="mood-chart__label">
              {short(first)}
            </text>
            <text x={GRID_RIGHT - 9} y={160} className="mood-chart__label" textAnchor="end">
              {t("Today")}
            </text>
          </>
        )}
      </svg>
      <figcaption className="visually-hidden">
        <ul>
          {points.map((p) => (
            <li key={p.day}>
              {short(p.day)}: {t(MOOD_LABEL[MOODS[4 - Math.round(p.level)]])}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

/** Fills in a day that was missed: a day in the last month, and how it felt. */
function EarlierMood({ today, onClose }: { today: string; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const log = useWellbeingAction<MoodEntry>();
  const [day, setDay] = useState(addDays(today, -1));
  return (
    <div className="mood-earlier stack-sm">
      <div className="card-head">
        <p className="field__label">{t("Mood for an earlier day")}</p>
        <button type="button" className="link-button strong" onClick={onClose}>
          {t("Cancel")}
        </button>
      </div>
      <div className="field">
        <label className="field__label" htmlFor="mood-day">
          {t("Day")}
        </label>
        <input id="mood-day" type="date" className="input" value={day} min={addDays(today, -29)} max={addDays(today, -1)} onChange={(e) => setDay(e.target.value)} />
      </div>
      <div className="row" role="group" aria-label={t("Moods")}>
        {MOODS.map((m) => (
          <Button
            key={m}
            disabled={log.isPending || !day}
            onClick={async () => {
              try {
                const entry = await log.mutateAsync({ path: "/moods", method: "POST", body: { mood: m, day } });
                toast(t("Mood for {day} saved: {mood}.", { day: dayLong(entry.day), mood: t(MOOD_LABEL[entry.mood]) }));
                onClose();
              } catch (err) {
                toast(errorMessage(err), "error");
              }
            }}
          >
            {t(MOOD_LABEL[m])}
          </Button>
        ))}
      </div>
      <p className="small muted">{t("One mood a day: if that day already has one, it is changed.")}</p>
    </div>
  );
}

function MoodCard({ data }: { data: Overview }) {
  const t = useT();
  const [days, setDays] = useState<MoodRange>(savedRange);
  const [adding, setAdding] = useState(false);
  const todays = data.moods.find((m) => m.day === data.today) ?? null;
  const first = addDays(data.today, -(days - 1));
  const shown = new Set(data.moods.filter((m) => m.day >= first && m.day <= data.today).map((m) => m.day)).size;
  const choose = (n: MoodRange) => {
    setDays(n);
    try {
      localStorage.setItem(RANGE_KEY, String(n));
    } catch {
      // Remembering the choice is only a convenience.
    }
  };
  return (
    <section className="card stack-sm" aria-labelledby="mood-title">
      <div className="card-head">
        <h2 id="mood-title" className="h3">
          {t("Mood log")}
        </h2>
        <div className="seg seg--sm" role="group" aria-label={t("Show mood for")}>
          {MOOD_RANGES.map((r) => (
            <button key={r.days} type="button" aria-pressed={days === r.days} onClick={() => choose(r.days)}>
              {t(r.label)}
            </button>
          ))}
        </div>
      </div>
      <MoodChart moods={data.moods} today={data.today} days={days} />
      {data.moods.length === 0 ? (
        <p className="small muted">{t('Nothing logged yet. Press "Log my mood" once a day. Patterns show up after a week or two.')}</p>
      ) : todays ? (
        <p className="small">
          {t("Today: {mood}, logged at {time}.", { mood: t(MOOD_LABEL[todays.mood]), time: timeOfDay(todays.at) })}
        </p>
      ) : null}
      <p className="small muted">
        {days > 1 && <>{t("Logged on {n} of the last {days} days.", { n: shown, days })} </>}
        {!adding && (
          <button type="button" className="link-button" onClick={() => setAdding(true)}>
            {t("Add a mood for an earlier day")}
          </button>
        )}
      </p>
      {adding && <EarlierMood today={data.today} onClose={() => setAdding(false)} />}
      {data.moodPattern && (
        <p className="tone-box small">
          <strong>{t("Pattern:")}</strong> {t("your mood was lower on days with 3 or more meetings ({n} out of {of} times).", { n: data.moodPattern.lower, of: data.moodPattern.of })}
        </p>
      )}
    </section>
  );
}

function ConditionsCard({ data }: { data: Overview }) {
  const t = useT();
  const action = useWellbeingAction();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"drained" | "helped">("drained");
  const c = data.conditions;

  function toggle(group: "drained" | "helped", item: string) {
    const current = c.today[group];
    const next = current.includes(item) ? current.filter((x) => x !== item) : [...current, item];
    action.mutate({ path: "/conditions", body: { ...c.today, [group]: next } });
  }

  function add(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    action.mutate({ path: "/conditions/options", method: "POST", body: { name: name.trim(), kind } }, { onSuccess: () => (setAdding(false), setName("")) });
  }

  const chips = (group: "drained" | "helped", options: string[]) => (
    <div className="row chip-row" role="group" aria-label={group === "drained" ? t("Drained me") : t("Helped me")}>
      {options.map((item) => (
        <button key={item} type="button" className={`toggle-chip toggle-chip--${group}`} aria-pressed={c.today[group].includes(item)} onClick={() => toggle(group, item)}>
          {t(item)}
        </button>
      ))}
    </div>
  );

  return (
    <section className="card stack-sm" aria-labelledby="cond-title">
      <h2 id="cond-title" className="h3">
        {t("Workplace conditions today")}
      </h2>
      <p className="small muted">{t("Tap what drained you or helped you recover.")}</p>
      <p className="eyebrow">{t("Drained me")}</p>
      {chips("drained", c.drainedOptions)}
      <p className="eyebrow">{t("Helped me")}</p>
      {chips("helped", c.helpedOptions)}
      {adding ? (
        <form className="stack-sm add-condition" onSubmit={add}>
          <label className="field__label" htmlFor="cond-name">
            {t("Add a condition")}
          </label>
          <input id="cond-name" className="input" value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} placeholder={t("For example: strong smells")} />
          <div className="seg" role="group" aria-label={t("It")}>
            <button type="button" aria-pressed={kind === "drained"} onClick={() => setKind("drained")}>
              {t("Drained me")}
            </button>
            <button type="button" aria-pressed={kind === "helped"} onClick={() => setKind("helped")}>
              {t("Helped me")}
            </button>
          </div>
          <div className="row">
            <Button type="submit" size="sm" variant="primary" busy={action.isPending}>
              {t("Add")}
            </Button>
            <Button size="sm" onClick={() => setAdding(false)}>
              {t("Cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <button type="button" className="link-button strong small" style={{ justifySelf: "start" }} onClick={() => setAdding(true)}>
          + {t("Add your own")}
        </button>
      )}
      {(c.monthDrained || c.monthHelped) && (
        <p className="tone-box small">
          {c.monthDrained && t("This month: {thing} drained you on {n} days.", { thing: t(c.monthDrained[0]).toLowerCase(), n: c.monthDrained[1] })}{" "}
          {c.monthHelped && t("{thing} helped on {n}.", { thing: t(c.monthHelped[0]), n: c.monthHelped[1] })}
        </p>
      )}
    </section>
  );
}

type ListKind = "helps" | "stresses";
const MOST_ITEMS = 12;

/** "What I know about myself": add (+) and delete (bin) right in the lists, or change the wording in "Edit my lists". */
function SelfLists({ data }: { data: Overview }) {
  const t = useT();
  const save = useWellbeingAction();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [helps, setHelps] = useState<string[]>([]);
  const [stresses, setStresses] = useState<string[]>([]);
  const [adding, setAdding] = useState<ListKind | null>(null);
  const [newItem, setNewItem] = useState("");
  const [removed, setRemoved] = useState<{ item: string; before: { helps: string[]; stresses: string[] } } | null>(null);
  const focusLast = useRef<ListKind | null>(null);
  const LABEL: Record<ListKind, string> = { helps: t("What helps me"), stresses: t("What stresses me") };

  function store(next: { helps: string[]; stresses: string[] }, then?: () => void) {
    save.mutate({ path: "/lists", body: next }, { onSuccess: then, onError: (err) => toast(errorMessage(err), "error") });
  }

  function add(e: FormEvent, kind: ListKind) {
    e.preventDefault();
    const item = newItem.replace(/\s+/g, " ").trim();
    if (!item) return;
    const lists = { helps: [...data.helps], stresses: [...data.stresses] };
    if (lists[kind].some((x) => x.toLowerCase() === item.toLowerCase())) {
      toast(t("That is already on the list."), "error");
      return;
    }
    lists[kind] = [...lists[kind], item];
    store(lists, () => {
      setNewItem("");
      setAdding(null);
      setRemoved(null);
    });
  }

  function remove(kind: ListKind, item: string) {
    const before = { helps: [...data.helps], stresses: [...data.stresses] };
    const lists = { ...before, [kind]: before[kind].filter((x) => x !== item) };
    store(lists, () => setRemoved({ item, before }));
  }

  function start() {
    setHelps([...data.helps]);
    setStresses([...data.stresses]);
    setRemoved(null);
    setAdding(null);
    setEditing(true);
  }

  function viewColumn(kind: ListKind) {
    const items = kind === "helps" ? data.helps : data.stresses;
    const labelId = `self-${kind}`;
    return (
      <div className="stack-sm">
        <p className="eyebrow" id={labelId}>
          {LABEL[kind]}
        </p>
        {items.length ? (
          <ul className="self-list" aria-labelledby={labelId}>
            {items.map((x) => (
              <li key={x} className="self-list__item">
                <span>{x}</span>
                <IconButton icon="trash" label={t('Delete "{item}"', { item: x })} className="self-list__delete" disabled={save.isPending} onClick={() => remove(kind, x)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">{t("Nothing yet.")}</p>
        )}
        {adding === kind ? (
          <form className="self-list__add" onSubmit={(e) => add(e, kind)}>
            <label className="visually-hidden" htmlFor={`new-${kind}`}>
              {kind === "helps" ? t("Something that helps you") : t("Something that stresses you")}
            </label>
            <input
              id={`new-${kind}`}
              className="input"
              value={newItem}
              maxLength={120}
              autoFocus
              placeholder={kind === "helps" ? t("For example: a short walk outside") : t("For example: loud phone calls")}
              onChange={(e) => setNewItem(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setAdding(null);
              }}
            />
            <Button type="submit" size="sm" variant="primary" busy={save.isPending}>
              {t("Add")}
            </Button>
            <Button size="sm" onClick={() => setAdding(null)}>
              {t("Cancel")}
            </Button>
          </form>
        ) : items.length < MOST_ITEMS ? (
          <Button size="sm" icon="plus" className="self-list__new" onClick={() => (setNewItem(""), setAdding(kind))} aria-label={t("Add to {list}", { list: LABEL[kind] })}>
            {t("Add")}
          </Button>
        ) : (
          <p className="small muted">{t("This list is full (12 things). Delete one to add another.")}</p>
        )}
      </div>
    );
  }

  function editColumn(kind: ListKind, items: string[], set: (v: string[]) => void) {
    const labelId = `edit-${kind}`;
    return (
      <div className="stack-sm">
        <p className="eyebrow" id={labelId}>
          {LABEL[kind]}
        </p>
        {items.map((item, i) => (
          <div key={i} className="self-list__edit-row">
            <input
              className="input"
              aria-label={t("{list}, item {n}", { list: LABEL[kind], n: i + 1 })}
              value={item}
              maxLength={120}
              autoFocus={focusLast.current === kind && i === items.length - 1}
              onChange={(e) => {
                const next = [...items];
                next[i] = e.target.value;
                set(next);
              }}
            />
            <IconButton icon="trash" label={t('Delete "{item}"', { item: item || t("empty line") })} className="self-list__delete" onClick={() => set(items.filter((_, j) => j !== i))} />
          </div>
        ))}
        {items.length < MOST_ITEMS && (
          <Button
            size="sm"
            icon="plus"
            className="self-list__new"
            aria-label={t("Add to {list}", { list: LABEL[kind] })}
            onClick={() => {
              focusLast.current = kind;
              set([...items, ""]);
            }}
          >
            {t("Add")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <section className="card stack" aria-labelledby="self-title">
      <h2 id="self-title" className="h3">
        {t("What I know about myself")}
      </h2>
      {editing ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            store({ helps: helps.filter((x) => x.trim()), stresses: stresses.filter((x) => x.trim()) }, () => setEditing(false));
          }}
        >
          <div className="two-col">
            {editColumn("helps", helps, setHelps)}
            {editColumn("stresses", stresses, setStresses)}
          </div>
          <div className="row">
            <Button type="submit" variant="primary" busy={save.isPending} busyLabel={t("Saving…")}>
              {t("Save lists")}
            </Button>
            <Button onClick={() => setEditing(false)}>{t("Cancel")}</Button>
          </div>
        </form>
      ) : (
        <>
          {removed && (
            <StatusNote onUndo={() => store(removed.before, () => setRemoved(null))} busy={save.isPending}>
              {t('Deleted "{item}".', { item: removed.item })}
            </StatusNote>
          )}
          <div className="two-col">
            {viewColumn("helps")}
            {viewColumn("stresses")}
          </div>
          <Button style={{ justifySelf: "start" }} icon="edit" onClick={start}>
            {t("Edit my lists")}
          </Button>
        </>
      )}
    </section>
  );
}

export function WellbeingPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const { preferences } = usePreferences();
  const page = useWellbeing();
  const remove = useWellbeingAction();
  const [picking, setPicking] = useState(false);
  const [logged, setLogged] = useState<MoodEntry | null>(null);
  const justCheckedIn = params.get("checkin") === "done";

  useEffect(() => {
    document.title = `${t("Wellbeing")} · Boost`;
  }, [t]);

  if (page.isLoading) return <LoadingState label={t("Opening Wellbeing")} />;
  if (page.isError) return <ErrorState error={page.error} onRetry={() => page.refetch()} />;
  const data = page.data!;
  const fewer = preferences.fewerThings;
  // One mood a day: once today's is logged, the button changes it instead of adding another.
  const todaysMood = data.moods.find((m) => m.day === data.today)?.mood ?? null;

  return (
    <div className="stack">
      <PageHeader
        title={t("Wellbeing")}
        description={t("Notice patterns early and recover your way. Only you can see this page.")}
        actions={
          <>
            {data.checkin?.finishedAt ? (
              <Button onClick={() => document.getElementById("todays-checkin")?.scrollIntoView({ behavior: preferences.reduceMotion ? "auto" : "smooth" })}>
                {t("See today's check-in")}
              </Button>
            ) : (
              <LinkButton to="/wellbeing/check-in">{data.checkin ? t("Finish today's check-in") : t("Start today's check-in")}</LinkButton>
            )}
            <Button variant={todaysMood ? "secondary" : "primary"} onClick={() => (setPicking(true), setLogged(null))}>
              {todaysMood ? t("Change today's mood") : t("Log my mood")}
            </Button>
          </>
        }
      />
      {justCheckedIn && (
        <StatusNote onUndo={() => setParams({}, { replace: true })} undoLabel={t("OK")}>
          {t("Check-in saved. Only you can see it.")}
        </StatusNote>
      )}
      {picking && (
        <MoodPicker
          current={todaysMood}
          onCancel={() => setPicking(false)}
          onDone={(entry) => {
            setPicking(false);
            setLogged(entry);
          }}
        />
      )}
      {logged && (
        <StatusNote
          onUndo={() =>
            logged.changed && logged.was
              ? remove.mutate({ path: "/moods", method: "POST", body: { mood: logged.was } }, { onSuccess: () => setLogged(null) })
              : remove.mutate({ path: `/moods/${logged.id}`, method: "DELETE" }, { onSuccess: () => setLogged(null) })
          }
          busy={remove.isPending}
        >
          {logged.changed
            ? t("Today's mood changed to {mood}. You log one mood a day.", { mood: t(MOOD_LABEL[logged.mood]) })
            : t("Mood logged at {time}. It is added to your mood log.", { time: timeOfDay(logged.at) })}
        </StatusNote>
      )}
      <Suggestions data={data} />
      <div className="two-col two-col--cards">
        <CheckinSummary data={data} />
        {!fewer && <MaskingCard data={data} />}
        <MoodCard data={data} />
        {!fewer && <ConditionsCard data={data} />}
      </div>
      <SelfLists data={data} />
      <p className="small muted">
        {t("Check-ins are kept for {n} days.", { n: data.keepDays })} <Link to="/settings/privacy#wellbeing">{t("Change how long, or delete all wellbeing data")}</Link>.
      </p>
    </div>
  );
}
