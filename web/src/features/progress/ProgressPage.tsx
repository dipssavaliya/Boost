import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router";
import { Button, Checkbox, ErrorState, Icon, IconButton, LinkButton, LoadingState, Notice, PageHeader, StatusNote, useToast, type IconName } from "../../components/ui";
import { errorMessage, fieldError, saveBlob } from "../../lib/api";
import { asDate, clock, currentLocale, duration } from "../../lib/format";
import { useT, type Translate } from "../../lib/i18n";
import { useProgressAction, useProgressOverview, useReportData, type Milestone, type ProgressOverview, type Range, type ReportData, type SharedReport } from "../../lib/progress";

const RANGES: { value: Range; label: string }[] = [
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "internship", label: "Whole internship" },
];

const TROPHY_ICON: Record<string, IconName> = { trophy: "star", timer: "timer", message: "envelope", wellbeing: "wellbeing", check: "check", send: "send" };

function shortDate(day: string): string {
  return asDate(day).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" });
}

function barLabel(range: Range, label: string, start: string): string {
  if (range === "week") return asDate(start).toLocaleDateString(currentLocale(), { weekday: "short" });
  return shortDate(start || label);
}

function Bars({ data }: { data: ProgressOverview }) {
  const t = useT();
  const max = Math.max(1, ...data.bars.map((b) => b.value ?? 0));
  const caption = data.range === "week" ? t("Tasks done each day") : data.range === "month" ? t("Tasks done each week") : t("Tasks done every two weeks");
  return (
    <figure className="bars-chart">
      <ol className="bars-chart__cols" aria-label={caption}>
        {data.bars.map((b) => (
          <li key={b.start}>
            <span className="bars-chart__value">{b.value == null ? "–" : b.value}</span>
            <span className="bars-chart__bar" style={{ height: `${b.value == null ? 0 : Math.max(2, (b.value / max) * 100)}%` }} aria-hidden="true" />
            <span className="bars-chart__label">{barLabel(data.range, b.label, b.start)}</span>
            <span className="visually-hidden">: {b.value == null ? t("not yet") : b.value}</span>
          </li>
        ))}
      </ol>
      <figcaption className="small muted">{caption}</figcaption>
    </figure>
  );
}

function insightText(t: Translate, kind: string, v: Record<string, number | string | null>): React.ReactNode {
  if (kind === "totals") {
    const tasks = <strong>{t("{n} tasks done", { n: v.tasks ?? 0 })}</strong>;
    const sessions = <strong>{t("{n} focus sessions", { n: v.sessions ?? 0 })}</strong>;
    const time = v.minutes ? ` (${duration(Number(v.minutes))})` : "";
    const when = v.period === "week" ? t("this week") : v.period === "month" ? t("this month") : t("since {day}", { day: shortDate(String(v.since)) });
    return (
      <>
        {tasks} {t("and")} {sessions}
        {time} {when}.
      </>
    );
  }
  if (kind === "best-hours")
    return (
      <>
        {t("You focus best between")} <strong>{clock(Number(v.from))}</strong> {t("and")} <strong>{clock(Number(v.to))}</strong>.
      </>
    );
  if (kind === "estimates")
    return (
      <>
        {t("Tasks you estimated as {n} min took about", { n: v.planned ?? 0 })} <strong>{t("{n} min", { n: v.actual ?? 0 })}</strong>. {t("Boost will suggest a little more time.")}
      </>
    );
  if (kind === "steady") return t("Your weeks are steady: between {min} and {max} tasks.", { min: v.min ?? 0, max: v.max ?? 0 });
  if (kind === "uneven") return t("Some weeks are busier than others: between {min} and {max} tasks. Lighter weeks after busy ones help.", { min: v.min ?? 0, max: v.max ?? 0 });
  if (kind === "growth") return t("Focus sessions grew from {from} to {to} minutes.", { from: v.from ?? 0, to: v.to ?? 0 });
  if (kind === "milestones")
    return v.next
      ? t("{done} of {total} milestones done. {next} is next.", { done: v.done ?? 0, total: v.total ?? 0, next: String(v.next) })
      : t("{done} of {total} milestones done.", { done: v.done ?? 0, total: v.total ?? 0 });
  return null;
}

function DaysCard({ data }: { data: ProgressOverview }) {
  const t = useT();
  return (
    <section className="card stack-sm" aria-labelledby="days-title">
      <h2 id="days-title">{t("Days you used Boost")}</h2>
      <p>
        <span className="streak">{data.streak === 1 ? t("1 day") : t("{n} days", { n: data.streak })}</span> {t("in a row")}
      </p>
      <ol className="day-dots" aria-label={t("The last 14 days")}>
        {data.days.map((d) => (
          <li key={d.day} className={d.used ? "is-used" : d.weekend ? "is-weekend" : undefined} title={shortDate(d.day)}>
            <span className="visually-hidden">
              {shortDate(d.day)}: {d.used ? t("used") : t("not used")}
            </span>
          </li>
        ))}
      </ol>
      <p className="small muted">{t("Missing a day never takes away trophies or progress. Weekends don't count unless you want them to.")}</p>
      <h3 className="h3">{t("Trophies")}</h3>
      <ul className="trophies">
        {data.trophies.map((tr) => (
          <li key={tr.key} className={`trophy${tr.earned ? "" : " trophy--next"}`}>
            <Icon name={TROPHY_ICON[tr.icon] ?? "flag"} size={26} />
            <span className="strong small">{t(tr.title)}</span>
            {!tr.earned && tr.count != null && <span className="small muted">{t("{n} so far", { n: tr.count })}</span>}
          </li>
        ))}
        {data.trophies.length === 0 && <li className="small muted">{t("Your first trophy comes with your first check-in.")}</li>}
      </ul>
    </section>
  );
}

function Milestones({ items, today }: { items: Milestone[]; today: string }) {
  const t = useT();
  const action = useProgressAction<Milestone[]>();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [day, setDay] = useState(today);
  const [problem, setProblem] = useState<{ field: "title" | "day" | null; text: string } | null>(null);
  const next = items.find((m) => !m.done);

  function add(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    if (!title.trim()) return setProblem({ field: "title", text: t("Please name the milestone.") });
    if (!day) return setProblem({ field: "day", text: t("Please pick a date for the milestone.") });
    action.mutate(
      { path: "/milestones", body: { title: title.trim(), day } },
      {
        onSuccess: () => {
          setAdding(false);
          setTitle("");
          setDay(today);
        },
        onError: (err) => {
          const fromServer = (fieldError(err, "day") ?? fieldError(err, "title"))?.replace(/^Value error, /, "");
          setProblem({ field: fieldError(err, "day") ? "day" : fieldError(err, "title") ? "title" : null, text: t(fromServer ?? errorMessage(err)) });
        },
      },
    );
  }

  return (
    <section className="card stack-sm" aria-labelledby="ms-title">
      <div className="card-head">
        <h2 id="ms-title">{t("Internship milestones")}</h2>
        {!adding && (
          <button type="button" className="link-button strong" onClick={() => setAdding(true)}>
            + {t("Add")}
          </button>
        )}
      </div>
      {adding && (
        <form className="stack-sm add-condition" onSubmit={add}>
          <p className="strong">{t("New milestone")}</p>
          <div className="grid-2">
            <div className="field">
              <label className="field__label" htmlFor="ms-name">
                {t("What")}
              </label>
              <input
                id="ms-name"
                className="input"
                value={title}
                maxLength={120}
                autoFocus
                aria-invalid={problem?.field === "title" || undefined}
                aria-describedby={problem ? "ms-problem" : undefined}
                onChange={(e) => (setTitle(e.target.value), setProblem(null))}
              />
            </div>
            <div className="field">
              <label className="field__label" htmlFor="ms-day">
                {t("When")}
              </label>
              <input
                id="ms-day"
                type="date"
                className="input"
                value={day}
                aria-invalid={problem?.field === "day" || undefined}
                aria-describedby={problem ? "ms-problem" : undefined}
                onChange={(e) => (setDay(e.target.value), setProblem(null))}
              />
            </div>
          </div>
          {problem && (
            <Notice tone="error">
              <span id="ms-problem">{problem.text}</span>
            </Notice>
          )}
          <div className="row">
            <Button type="submit" size="sm" variant="primary" busy={action.isPending}>
              {t("Save milestone")}
            </Button>
            <Button size="sm" onClick={() => (setAdding(false), setProblem(null))}>
              {t("Cancel")}
            </Button>
          </div>
        </form>
      )}
      <ul className="milestones">
        {items.map((m) => {
          const isNext = m.id === next?.id;
          const label = m.day === today ? t("Today") : asDate(m.day).getTime() - asDate(today).getTime() === 86_400_000 ? t("Tomorrow") : shortDate(m.day);
          return (
            <li key={m.id} className={`milestone${m.done ? " is-done" : ""}${isNext ? " is-next" : ""}`}>
              <button
                type="button"
                className="milestone__mark"
                aria-pressed={m.done}
                aria-label={m.done ? t("Done: {title}. Mark as not done.", { title: m.title }) : t("Mark done: {title}", { title: m.title })}
                onClick={() => action.mutate({ path: `/milestones/${m.id}`, method: "PATCH", body: { done: !m.done } })}
              >
                {m.done ? <Icon name="check" size={22} strokeWidth={2.6} /> : null}
              </button>
              <span className="milestone__title">{t(m.title)}</span>
              <span className="small milestone__day">{label}</span>
              <IconButton icon="close" className="step-row__remove" label={t("Remove milestone: {title}", { title: m.title })} onClick={() => action.mutate({ path: `/milestones/${m.id}`, method: "DELETE" })} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type Section = "done" | "doing" | "next" | "help" | "wellbeing";
const SECTION_ORDER: Section[] = ["done", "doing", "next", "help", "wellbeing"];
const SECTION_HEAD: Record<Section, string> = { done: "Done", doing: "In progress", next: "Next week", help: "Help I need", wellbeing: "Wellbeing" };

function sectionText(t: Translate, s: Section, d: ReportData): string {
  const lines = (items: string[]) => (items.length ? items.map((x) => `- ${x}`).join("\n") : `- ${t("Nothing to add.")}`);
  if (s === "done") return lines(d.done);
  if (s === "doing") return lines(d.inProgress.map((x) => (x.steps ? `${x.title} (${t("{done} of {n} steps", { done: x.stepsDone, n: x.steps })})` : x.title)));
  if (s === "next") return lines(d.nextWeek.map((x) => (x.due ? `${x.title} (${t("due {day}", { day: shortDate(x.due) })})` : x.title)));
  if (s === "help") return d.help.length ? lines(d.help) : `- ${t("Nothing right now.")}`;
  const w = d.wellbeing;
  if (!w) return `- ${t("No check-ins this week.")}`;
  const energy = w.energy ? t("Energy was mostly {level}.", { level: t(w.energy) }) : "";
  const days = w.checkins === 1 ? t("Checked in on 1 day.") : t("Checked in on {n} days.", { n: w.checkins });
  return `- ${days} ${energy}`.trim();
}

function buildReport(t: Translate, d: ReportData, include: Record<Section, boolean>): string {
  const head = `# ${t("Weekly update: {name}", { name: d.student })}\n${t("Week of {day}", { day: asDate(d.weekStart).toLocaleDateString(currentLocale(), { month: "long", day: "numeric" }) })}`;
  const parts = SECTION_ORDER.filter((s) => include[s]).map((s) => `## ${t(SECTION_HEAD[s])}\n${sectionText(t, s, d)}`);
  return [head, ...parts].join("\n\n") + "\n";
}

/** Turns a section on or off in the text, keeping any edits made to the rest of it. */
function toggleSection(t: Translate, text: string, d: ReportData, s: Section, on: boolean): string {
  const blocks = text.split(/\n(?=## )/);
  const heading = (b: string) => SECTION_ORDER.find((x) => b.startsWith(`## ${t(SECTION_HEAD[x])}`));
  if (!on) return blocks.filter((b) => heading(b) !== s).join("\n").replace(/\n*$/, "\n");
  const fresh = `## ${t(SECTION_HEAD[s])}\n${sectionText(t, s, d)}\n`;
  const at = blocks.findIndex((b) => {
    const h = heading(b);
    return h && SECTION_ORDER.indexOf(h) > SECTION_ORDER.indexOf(s);
  });
  if (at === -1) return `${text.replace(/\n*$/, "\n")}\n${fresh}`;
  blocks.splice(at, 0, fresh);
  return blocks.join("\n");
}

function ReportCard({ onShared }: { onShared: (r: SharedReport) => void }) {
  const t = useT();
  const toast = useToast();
  const data = useReportData();
  const share = useProgressAction<SharedReport>();
  const [include, setInclude] = useState<Record<Section, boolean>>({ done: true, doing: true, next: true, help: true, wellbeing: false });
  const [text, setText] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (data.data && text === null) setText(buildReport(t, data.data, include));
  }, [data.data, text, t, include]);

  if (data.isLoading || text === null) return <LoadingState label={t("Writing your report")} />;
  if (data.isError) return <ErrorState error={data.error} onRetry={() => data.refetch()} />;
  const d = data.data!;
  const mentorFirst = d.mentorName?.split(" ")[0] ?? null;

  function flip(s: Section, on: boolean) {
    const next = { ...include, [s]: on };
    setInclude(next);
    setText((cur) => toggleSection(t, cur ?? "", d, s, on));
    setStatus(on ? (s === "wellbeing" ? t("Wellbeing is added at the end.") : t("{part} is back in the report.", { part: t(SECTION_HEAD[s]) })) : t("{part} is left out of this report.", { part: t(SECTION_HEAD[s]) }));
  }

  return (
    <section className="card stack-sm report-card" id="report" aria-labelledby="report-title">
      <div className="card-head">
        <h2 id="report-title">{t("Weekly report")}</h2>
        <p className="small strong tone-accent">{t("Written by Boost · edit before sharing")}</p>
      </div>
      <fieldset className="fieldset">
        <legend className="field__label">{t("Include")}</legend>
        <div className="row report-toggles">
          {(["done", "doing", "next", "help"] as Section[]).map((s) => (
            <Checkbox key={s} label={t(SECTION_HEAD[s])} checked={include[s]} onChange={(on) => flip(s, on)} />
          ))}
        </div>
        <Checkbox label={t("Wellbeing (private by default)")} checked={include.wellbeing} onChange={(on) => flip("wellbeing", on)} />
      </fieldset>
      <label htmlFor="report-text" className="visually-hidden">
        {t("Report text")}
      </label>
      <textarea id="report-text" className="input input--area report-text" rows={12} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row">
        <Button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setStatus(t("Copied. Paste it into an email or chat."));
            } catch {
              toast(t("Copying didn't work here. Select the text and copy it yourself."), "error");
            }
          }}
        >
          {t("Copy Markdown")}
        </Button>
        <Button
          onClick={() => {
            saveBlob(new Blob([text], { type: "text/markdown" }), `weekly-update-${d.weekStart}.md`);
            setStatus(t("Downloaded. It is in your Downloads folder."));
          }}
        >
          {t("Download .md")}
        </Button>
        {mentorFirst && (
          <Button
            variant="primary"
            busy={share.isPending}
            busyLabel={t("Sending…")}
            onClick={() =>
              share.mutate(
                { path: "/report/share", body: { markdown: text, weekStart: d.weekStart } },
                { onSuccess: (r) => (setStatus(t("Shared with {name}.", { name: r.toName.split(" ")[0] })), onShared(r)), onError: (err) => toast(errorMessage(err), "error") },
              )
            }
          >
            {t("Share with {name}", { name: mentorFirst })}
          </Button>
        )}
      </div>
      {status && <p className="small tone-done" role="status">{status}</p>}
      {!mentorFirst && (
        <p className="small muted">
          {t("To send reports straight to your mentor,")} <Link to="/settings/privacy#mentor">{t("connect them in Settings")}</Link>.
        </p>
      )}
    </section>
  );
}

export function ProgressPage() {
  const t = useT();
  const { hash } = useLocation();
  const [range, setRange] = useState<Range>("week");
  const page = useProgressOverview(range);
  const [shared, setShared] = useState<SharedReport | null>(null);

  useEffect(() => {
    document.title = `${t("Progress")} · Boost`;
  }, [t]);
  useEffect(() => {
    if (hash === "#report" && page.data) document.getElementById("report")?.scrollIntoView();
  }, [hash, page.data]);

  const insights = useMemo(() => page.data?.insights ?? [], [page.data]);

  return (
    <div className="stack">
      <PageHeader
        title={t("Progress")}
        description={t("How your work is going. You choose what to share.")}
        actions={<LinkButton to="/progress/evening">{t("Evening review")}</LinkButton>}
      />
      {shared && (
        <StatusNote onUndo={() => setShared(null)} undoLabel={t("OK")}>
          {t("Report shared with {name}. They can read it now.", { name: shared.toName.split(" ")[0] })}
        </StatusNote>
      )}
      {/* The weekly report comes first: it is what interns come here to do most often. */}
      <ReportCard onShared={setShared} />
      <div className="seg" role="group" aria-label={t("Time range")}>
        {RANGES.map((r) => (
          <button key={r.value} type="button" aria-pressed={range === r.value} onClick={() => setRange(r.value)}>
            {t(r.label)}
          </button>
        ))}
      </div>
      {page.isLoading ? (
        <LoadingState label={t("Adding things up")} />
      ) : page.isError ? (
        <ErrorState error={page.error} onRetry={() => page.refetch()} />
      ) : (
        <div className="two-col">
          <section className="card stack-sm" aria-labelledby="ins-title">
            <h2 id="ins-title">{t("Insights")}</h2>
            <Bars data={page.data!} />
            <ul className="bullets">
              {insights.map((i) => (
                <li key={i.kind}>{insightText(t, i.kind, i.values)}</li>
              ))}
            </ul>
          </section>
          <DaysCard data={page.data!} />
          <Milestones items={page.data!.milestones} today={page.data!.today} />
        </div>
      )}
    </div>
  );
}
