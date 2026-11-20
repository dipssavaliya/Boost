import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { Button, Dialog, EmptyState, ErrorState, LinkButton, LoadingState, Notice, PageHeader, Tag, useToast } from "../../components/ui";
import { api, errorMessage, saveBlob } from "../../lib/api";
import { addDays, asDate, clock, currentLocale, currentZone, todayString, zoneDay, zoneMinute } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { useMentor, useMentorReport, type MentorOverview } from "../../lib/mentor";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Suggestion } from "../../lib/suggestions";

/** "today at 2:20", "yesterday at 4:05", "on Oct 20" — inside a sentence. */
function sentAt(iso: string, t: ReturnType<typeof useT>): string {
  const day = zoneDay(iso);
  const time = clock(zoneMinute(iso));
  if (day === todayString()) return t("today at {time}", { time });
  if (day === addDays(todayString(), -1)) return t("yesterday at {time}", { time });
  return t("on {day}", { day: asDate(day).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" }) });
}

function weekOf(day: string): string {
  return asDate(day).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" });
}

function firstName(name: string | null | undefined): string {
  return (name ?? "").trim().split(" ")[0] || "";
}

/** The weekly report as the intern wrote it: headings, bullet lines and plain lines. */
export function ReportText({ markdown }: { markdown: string }) {
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length) blocks.push(<ul key={`ul-${blocks.length}`} className="bullets">{bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>);
    bullets = [];
  };
  markdown.split("\n").forEach((raw, i) => {
    const line = raw.trimEnd();
    if (/^\s*[-*] /.test(line)) {
      bullets.push(line.replace(/^\s*[-*] /, ""));
      return;
    }
    flush();
    if (!line.trim()) return;
    if (line.startsWith("# ")) blocks.push(<h2 key={i}>{line.slice(2)}</h2>);
    else if (line.startsWith("## ")) blocks.push(<h3 key={i} className="h3">{line.slice(3)}</h3>);
    else if (line.startsWith("### ")) blocks.push(<h4 key={i} className="strong">{line.slice(4)}</h4>);
    else blocks.push(<p key={i}>{line}</p>);
  });
  flush();
  return <div className="report-reader stack-sm">{blocks}</div>;
}

function ReportsCard({ data, limit }: { data: MentorOverview; limit?: number }) {
  const t = useT();
  const items = limit ? data.reports.slice(0, limit) : data.reports;
  return (
    <section className="card stack-sm" aria-labelledby="reports-title">
      <h2 id="reports-title">{t("Reports sent to you")}</h2>
      {items.length ? (
        <ul className="line-list">
          {items.map((r) => (
            <li key={r.id} className="line-list__item">
              <span>
                <span className="strong">
                  {firstName(r.studentName)} · {t("Weekly update")}
                </span>
                {!r.readAt && <Tag tone="info">{t("New")}</Tag>}
                <br />
                <span className="small muted">
                  {t("Week of {day}", { day: weekOf(r.weekStart) })}
                  {zoneDay(r.sentAt) === todayString() ? ` · ${t("sent today")}` : ""}
                </span>
              </span>
              <Link to={`/mentor/reports/${r.id}`} className="strong" aria-label={t("Read {name}'s report for the week of {day}", { name: firstName(r.studentName), day: weekOf(r.weekStart) })}>
                {t("Read")}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{t("No reports yet. Students choose when to share one.")}</p>
      )}
      {limit && data.reports.length > items.length && (
        <Link to="/mentor/reports" className="small strong">
          {t("See all reports")}
        </Link>
      )}
    </section>
  );
}

const STATUS_WORDS: Record<Suggestion["status"], string> = { open: "Waiting", added: "Added to their tasks", notNow: "Not now", declined: "Not now" };

function SuggestCard({ data }: { data: MentorOverview }) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const [student, setStudent] = useState(data.students[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const sent = useQuery({ queryKey: ["suggestions", "sent", student], queryFn: () => api<Suggestion[]>(`/suggestions/sent?studentId=${encodeURIComponent(student)}`), enabled: Boolean(student) });
  const send = useMutation({
    mutationFn: () => api<Suggestion>("/suggestions/sent", { method: "POST", body: { studentId: student, title: title.trim(), detail: detail.trim() || null } }),
    onSuccess: () => {
      const name = data.students.find((s) => s.id === student)?.name ?? "";
      toast(t("Suggestion sent to {name}.", { name: firstName(name) }));
      setTitle("");
      setDetail("");
      void qc.invalidateQueries({ queryKey: ["suggestions", "sent"] });
    },
  });

  useEffect(() => {
    if (!student && data.students[0]) setStudent(data.students[0].id);
  }, [data.students, student]);

  if (!data.students.length) return null;
  return (
    <section className="card stack-sm" aria-labelledby="suggest-title">
      <h2 id="suggest-title">{t("Suggest a task")}</h2>
      <p className="small muted">{t("It appears in their Tasks only if they accept it.")}</p>
      <form
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) send.mutate();
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor="sg-student">
            {t("Student")}
          </label>
          <select id="sg-student" className="input" value={student} onChange={(e) => setStudent(e.target.value)}>
            {data.students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="sg-title">
            {t("Task")}
          </label>
          <input id="sg-title" className="input" value={title} maxLength={200} required onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="sg-why">
            {t("Why it helps (optional)")}
          </label>
          <textarea id="sg-why" className="input input--area" rows={2} maxLength={500} value={detail} onChange={(e) => setDetail(e.target.value)} />
        </div>
        {send.isError && <Notice tone="error">{errorMessage(send.error)}</Notice>}
        <Button type="submit" variant="primary" className="btn--block" busy={send.isPending} busyLabel={t("Sending…")}>
          {t("Send suggestion")}
        </Button>
      </form>
      {(sent.data?.length ?? 0) > 0 && (
        <div className="stack-sm">
          <h3 className="h3">{t("Sent before")}</h3>
          <ul className="line-list">
            {sent.data!.slice(0, 5).map((s) => (
              <li key={s.id} className="line-list__item">
                <span>{s.title}</span>
                <span className={`small${s.status === "added" ? " tone-done strong" : " muted"}`}>{t(STATUS_WORDS[s.status])}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ConnectedCard({ data }: { data: MentorOverview }) {
  const t = useT();
  return (
    <section className="card stack-sm" aria-labelledby="connected-title">
      <h2 id="connected-title" className="h3">
        {t("Connected")}
      </h2>
      {data.students.length ? (
        <ul className="plain-list stack-sm">
          {data.students.map((s) => (
            <li key={s.id} className="spread">
              <span>{s.name}</span>
              <span className="small muted">{s.since ? t("since {day}", { day: new Date(s.since).toLocaleDateString(currentLocale(), { timeZone: currentZone(), month: "short", day: "numeric" }) }) : ""}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{t("No students yet.")}</p>
      )}
      <p className="small muted">{t("Students can end the connection at any time.")}</p>
    </section>
  );
}

function ConnectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const join = useMutation({
    mutationFn: () => api<{ studentName: string }>("/mentor-links/join", { method: "POST", body: { code: code.trim() } }),
    onSuccess: (link) => {
      toast(t("You're connected with {name}.", { name: link.studentName }));
      setCode("");
      void qc.invalidateQueries({ queryKey: ["mentor"] });
      onClose();
    },
  });
  return (
    <Dialog
      open={open}
      title={t("Connect a student with a code")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" type="submit" form="connect-form" busy={join.isPending}>
            {t("Connect")}
          </Button>
        </>
      }
    >
      <form
        id="connect-form"
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim().length >= 4) join.mutate();
        }}
      >
        <p>{t("Your student makes the code in Boost, under Settings → Privacy → Mentor. Codes work once, for 7 days.")}</p>
        <div className="field">
          <label className="field__label" htmlFor="join-code">
            {t("Code")}
          </label>
          <input
            id="join-code"
            className="input input--code"
            value={code}
            maxLength={12}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="ABC123"
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
        </div>
        {join.isError && <Notice tone="error">{errorMessage(join.error)}</Notice>}
      </form>
    </Dialog>
  );
}

function useMentorPage(title: string) {
  const t = useT();
  useEffect(() => {
    document.title = `${t(title)} · Boost`;
  }, [t, title]);
  return useMentor();
}

/** /mentor */
export function MentorHomePage() {
  const t = useT();
  const page = useMentorPage("Your students");
  const [connecting, setConnecting] = useState(false);
  return (
    <div className="stack">
      <PageHeader
        title={t("Your students")}
        description={t("You only see what students choose to send you.")}
        actions={<Button onClick={() => setConnecting(true)}>{t("Connect a student with a code")}</Button>}
      />
      <section className="see-box" aria-label={t("What you can see")}>
        <div>
          <h2 className="strong">{t("You can see")}</h2>
          <p className="small">{t("Names, weekly reports they send, and whether they accepted a task you suggested.")}</p>
        </div>
        <div>
          <h2 className="strong">{t("You can't see")}</h2>
          <p className="small">{t("Their tasks, calendar, check-ins, moods, meetings or captures.")}</p>
        </div>
      </section>
      {page.isLoading ? (
        <LoadingState label={t("Opening your students")} />
      ) : page.isError ? (
        <ErrorState error={page.error} onRetry={() => page.refetch()} />
      ) : page.data!.students.length === 0 ? (
        <EmptyState title={t("No students yet")} action={<Button variant="primary" onClick={() => setConnecting(true)}>{t("Connect a student with a code")}</Button>}>
          {t("Ask your intern for their code. They make it in Boost under Settings → Privacy → Mentor.")}
        </EmptyState>
      ) : (
        <div className="mentor-grid">
          <div className="stack">
            <ReportsCard data={page.data!} limit={4} />
          </div>
          <div className="stack">
            <SuggestCard data={page.data!} />
            <ConnectedCard data={page.data!} />
          </div>
        </div>
      )}
      <ConnectDialog open={connecting} onClose={() => setConnecting(false)} />
    </div>
  );
}

/** /mentor/reports */
export function MentorReportsPage() {
  const t = useT();
  const page = useMentorPage("Reports");
  return (
    <div className="stack narrow">
      <PageHeader title={t("Reports")} description={t("Weekly updates your students chose to share with you.")} />
      {page.isLoading ? <LoadingState label={t("Opening reports")} /> : page.isError ? <ErrorState error={page.error} onRetry={() => page.refetch()} /> : <ReportsCard data={page.data!} />}
    </div>
  );
}

/** /mentor/reports/:id */
export function MentorReportPage() {
  const t = useT();
  const { id } = useParams();
  const report = useMentorReport(id);
  const qc = useQueryClient();
  const loaded = Boolean(report.data);
  useEffect(() => {
    // Opening it marks it read; refresh the list so "New" goes away.
    if (loaded) void qc.invalidateQueries({ queryKey: ["mentor"], exact: true });
  }, [loaded, qc]);
  useEffect(() => {
    if (report.data) document.title = `${t("{name}'s weekly update", { name: firstName(report.data.studentName) })} · Boost`;
  }, [report.data, t]);
  if (report.isLoading) return <LoadingState label={t("Opening the report")} />;
  if (report.isError) return <ErrorState error={report.error} onRetry={() => report.refetch()} />;
  const r = report.data!;
  return (
    <div className="stack narrow">
      <Link to="/mentor/reports" className="back-link small strong">
        ← {t("All reports")}
      </Link>
      <PageHeader
        title={t("{name}'s weekly update", { name: firstName(r.studentName) })}
        description={t("Week of {day} · sent {when}", { day: weekOf(r.weekStart), when: sentAt(r.sentAt, t) })}
        actions={
          <Button onClick={() => saveBlob(new Blob([r.markdown], { type: "text/markdown" }), `weekly-update-${firstName(r.studentName).toLowerCase() || "student"}-${r.weekStart}.md`)}>
            {t("Download .md")}
          </Button>
        }
      />
      <article className="card">
        <ReportText markdown={r.markdown} />
      </article>
      <LinkButton to="/mentor" style={{ justifySelf: "start" }}>
        {t("Back to your students")}
      </LinkButton>
    </div>
  );
}
