import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, NavLink, useNavigate, useParams } from "react-router";
import { Button, Checkbox, Dialog, Icon, LinkButton, Notice, PageHeader, Tag, TextArea, TextField } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { asDate, currentLocale, todayString, whenItHappened } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import { useSession } from "../../lib/session";
import { LAST_PAGE_KEY, supportKeys, useFiles, useSupportAction, useSupportRequests, type SupportArea, type SupportRequest } from "../../lib/support";
import { useTour } from "../tour/SiteTour";
import { RESET_STEPS, RESOURCES, SITUATIONS, SUPPORT_AREAS, TEMPLATES } from "./content";

const SECTIONS = [
  { slug: "calm-kit", label: "Calm Kit" },
  { slug: "templates", label: "Templates" },
  { slug: "resources", label: "Resources" },
  { slug: "files", label: "My files" },
  { slug: "help", label: "Ask for help" },
];

/** The header and section links shared by every Support page. */
export function SupportFrame({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <div className="stack">
      <PageHeader title={t("Support")} description={t("Tools for hard moments, workplace templates, Sapphire resources and help with Boost.")} />
      <nav className="section-tabs" aria-label={t("Support sections")}>
        {SECTIONS.map((s) => (
          <NavLink key={s.slug} to={`/support/${s.slug}`} className="section-tab">
            {t(s.label)}
          </NavLink>
        ))}
      </nav>
      {children}
    </div>
  );
}

/** "Start a 2-minute reset": four calm steps, 30 seconds each. */
function ResetDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const { preferences } = usePreferences();
  const [left, setLeft] = useState(120);
  useEffect(() => {
    if (!open) return;
    setLeft(120);
    const id = window.setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(id);
  }, [open]);
  const step = Math.min(RESET_STEPS.length - 1, Math.floor((120 - left) / 30));
  const done = left === 0;
  return (
    <Dialog
      open={open}
      title={t("2-minute reset")}
      onClose={onClose}
      footer={<Button variant="primary" onClick={onClose}>{done ? t("Done") : t("Stop")}</Button>}
    >
      <div className="reset" aria-live="polite">
        <div className={`reset__circle${preferences.reduceMotion ? "" : " is-breathing"}`} aria-hidden="true" />
        {done ? (
          <p className="strong">{t("That's two minutes. Take your time going back.")}</p>
        ) : (
          <>
            <p className="small muted">{t("Step {n} of {total}", { n: step + 1, total: RESET_STEPS.length })}</p>
            <p className="h3">{t(RESET_STEPS[step].title)}</p>
            <p>{t(RESET_STEPS[step].text)}</p>
          </>
        )}
        <p className="small muted">{t("{time} left", { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` })}</p>
      </div>
    </Dialog>
  );
}

export function CalmKitCard({ situation }: { situation?: string }) {
  const t = useT();
  const navigate = useNavigate();
  const [resetting, setResetting] = useState(false);
  const current = SITUATIONS.find((s) => s.slug === situation) ?? SITUATIONS[0];
  return (
    <section className="card stack-sm" aria-labelledby="calm-title">
      <div className="card-head">
        <h2 id="calm-title">{t("Calm Kit")}</h2>
        <Button onClick={() => setResetting(true)}>{t("Start a 2-minute reset")}</Button>
      </div>
      <p className="small muted">{t("Short things to do before or after a hard moment. What's hard right now?")}</p>
      <div className="row chip-row" role="group" aria-label={t("What's hard right now?")}>
        {SITUATIONS.map((s) => (
          <button key={s.slug} type="button" className="toggle-chip" aria-pressed={s.slug === current.slug} onClick={() => navigate(`/support/calm-kit/${s.slug}`, { replace: true })}>
            {t(s.label)}
          </button>
        ))}
      </div>
      <ul className="calm-grid" aria-live="polite">
        {current.cards.map((c) => (
          <li key={c.title} className="calm-card">
            <p className="strong">{t(c.title)}</p>
            <p className="small">{t(c.text)}</p>
          </li>
        ))}
      </ul>
      <ResetDialog open={resetting} onClose={() => setResetting(false)} />
    </section>
  );
}

export function TemplatesCard() {
  const t = useT();
  return (
    <section className="card stack-sm" aria-labelledby="tpl-title">
      <h2 id="tpl-title">{t("Templates")}</h2>
      <p className="small muted">{t("Ready-to-edit messages. They open in Write with Boost.")}</p>
      <ul className="line-list">
        {TEMPLATES.map((tpl) => (
          <li key={tpl.slug}>
            <div>
              <p className="strong">{t(tpl.title)}</p>
              <p className="small muted">{t(tpl.hint)}</p>
            </div>
            <LinkButton to={`/write?template=${tpl.slug}`} size="sm" aria-label={t("Use: {title}", { title: t(tpl.title) })}>
              {t("Use")}
            </LinkButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function checkedOn(day: string): string {
  return asDate(day).toLocaleDateString(currentLocale(), { month: "short", day: "numeric" });
}

export function ResourcesCard() {
  const t = useT();
  return (
    <section className="card stack-sm" aria-labelledby="res-title">
      <h2 id="res-title">{t("From Sapphire")}</h2>
      <p className="small muted">{t("Checked by Sapphire. Every guide is read through again each month.")}</p>
      <ul className="line-list">
        {RESOURCES.map((r) => (
          <li key={r.slug}>
            <div>
              <Link to={`/support/resources/${r.slug}`} className="strong">
                {t(r.title)}
              </Link>
              <p className="small muted">
                {t(r.kind)} · {t(r.length)} · {t("checked {day}", { day: checkedOn(r.reviewed) })}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function FilesCard() {
  const t = useT();
  const files = useFiles();
  const star = useSupportAction(supportKeys.files);
  return (
    <section className="card stack-sm" aria-labelledby="files-title">
      <div className="card-head">
        <h2 id="files-title">{t("My files")}</h2>
        <LinkButton to="/support/files/new" size="sm">
          {t("Upload")}
        </LinkButton>
      </div>
      <p className="small muted">{t("Your own routines, scripts and notes. Private to you.")}</p>
      {files.data?.length === 0 && <p className="small">{t("Nothing here yet. Upload a routine, a script or notes you want close by.")}</p>}
      <ul className="line-list">
        {files.data?.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              className={`star${f.starred ? " is-on" : ""}`}
              aria-pressed={f.starred}
              aria-label={f.starred ? t("Unstar {name}", { name: f.name }) : t("Star {name}", { name: f.name })}
              onClick={() => star.mutate({ path: `/files/${f.id}`, method: "PATCH", body: { starred: !f.starred } })}
            >
              {f.starred ? "★" : "☆"}
            </button>
            <div className="line-list__grow">
              <p className="strong">{f.name}</p>
              <p className="small muted">{[t(f.typeName), t(KIND_LABEL[f.kind]), ...f.tags.map((x) => `#${x}`)].join(" · ")}</p>
            </div>
            <LinkButton to={`/support/files/${f.id}`} size="sm" aria-label={t("Open {name}", { name: f.name })}>
              {t("Open")}
            </LinkButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

export const KIND_LABEL: Record<string, string> = { routine: "Routine", script: "Script", project: "Project file", notes: "Notes", other: "Other" };

const STATUS_WORDS: Record<SupportRequest["status"], string> = { sent: "Sent", "in-progress": "Being looked at", solved: "Solved" };

function statusWords(r: SupportRequest): string {
  return r.status === "sent" && r.emailed === false ? "Saved, not emailed" : STATUS_WORDS[r.status];
}

/** Where the student was before opening Ask for help, so the support team knows which page had the problem. */
function lastPage(): string | null {
  try {
    return sessionStorage.getItem(LAST_PAGE_KEY);
  } catch {
    return null;
  }
}

function deviceDetails(): string {
  const screen = `${window.innerWidth}×${window.innerHeight}`;
  return `${navigator.userAgent} · ${screen} · ${navigator.language}`.slice(0, 400);
}

function SentNote({ request, email, onNew }: { request: SupportRequest; email: string | null; onNew: () => void }) {
  const t = useT();
  const emailed = request.emailed !== false;
  return (
    <section className="card stack-sm help-card" aria-labelledby="help-sent" tabIndex={-1}>
      {emailed ? (
        <p className="strong tone-done">
          <Icon name="check" size={18} /> <span id="help-sent">{t("Sent to the Boost support team")}</span>
        </p>
      ) : (
        <p className="strong">
          <Icon name="info" size={18} /> <span id="help-sent">{t("Saved in Boost, but not emailed")}</span>
        </p>
      )}
      <p>
        {t("Your reference is")} <strong className="ticket-ref">{request.reference}</strong>. {t("Use it if you write to the team about this problem.")}
      </p>
      {emailed ? (
        <p className="small">{email ? t("The team will reply by email to {email}.", { email }) : t("The team will reply by email.")}</p>
      ) : (
        <Notice tone="attention">{t("Email isn't set up on this Boost server yet, so the support team hasn't been told. Please let the person who runs Boost know.")}</Notice>
      )}
      <div className="tone-box stack-sm">
        <p className="eyebrow">{t("What you sent")}</p>
        <p className="strong">{request.summary}</p>
        <p className="small">{request.details}</p>
      </div>
      <div className="row">
        <LinkButton to="/today">{t("Back to Today")}</LinkButton>
        <Button onClick={onNew}>{t("Report another problem")}</Button>
      </div>
    </section>
  );
}

function MyRequests({ items }: { items: SupportRequest[] }) {
  const t = useT();
  if (!items.length) return null;
  return (
    <section className="card stack-sm" aria-labelledby="my-requests-title">
      <h2 id="my-requests-title" className="h3">
        {t("Problems you reported")}
      </h2>
      <ul className="line-list">
        {items.map((r) => (
          <li key={r.id}>
            <div className="line-list__grow">
              <p className="strong">{r.summary}</p>
              <p className="small muted">
                {r.reference} · {t(SUPPORT_AREAS.find((a) => a.value === r.area)?.label ?? "Something else")} · {whenItHappened(r.createdAt, todayString())}
              </p>
            </div>
            <Tag tone={r.status === "solved" ? "done" : r.status === "in-progress" ? "info" : "neutral"}>{t(statusWords(r))}</Tag>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Ask for help: problems with Boost itself, sent to the platform support team. */
export function AskHelpCard() {
  const t = useT();
  const { profile } = useSession();
  const tour = useTour();
  const mine = useSupportRequests();
  const send = useSupportAction<SupportRequest>(supportKeys.requests);
  const [area, setArea] = useState<SupportArea>("other");
  const [summary, setSummary] = useState("");
  const [details, setDetails] = useState("");
  const [tried, setTried] = useState("");
  const [technical, setTechnical] = useState(true);
  const [sent, setSent] = useState<SupportRequest | null>(null);
  const sentRef = useRef<HTMLDivElement>(null);
  const page = lastPage();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!summary.trim() || !details.trim()) return;
    try {
      const r = await send.mutateAsync({
        path: "/requests",
        method: "POST",
        body: {
          area,
          summary: summary.trim(),
          details: details.trim(),
          tried: tried.trim() || null,
          page: technical ? page : null,
          device: technical ? deviceDetails() : null,
        },
      });
      setSent(r);
      setSummary("");
      setDetails("");
      setTried("");
      setArea("other");
      window.setTimeout(() => sentRef.current?.querySelector<HTMLElement>(".help-card")?.focus(), 0);
    } catch {
      // shown below
    }
  }

  return (
    <div className="stack" ref={sentRef}>
      {sent ? (
        <SentNote request={sent} email={profile?.email ?? null} onNew={() => setSent(null)} />
      ) : (
        <section className="card help-card help-form" aria-labelledby="help-title">
          <div className="stack-sm">
            <h2 id="help-title">{t("Ask for help with Boost")}</h2>
            <p className="small">{t("Something not working, or not sure how to use part of Boost? Tell the Boost support team.")}</p>
            {profile?.role !== "mentor" && (
              <p className="small">
                {t("New to Boost?")}{" "}
                <button type="button" className="link-button" onClick={tour.start}>
                  {t("Take the tour")}
                </button>
              </p>
            )}
            <p className="info-box small">
              {t("This is only for problems with Boost itself. For help with your work, talk to your mentor or supervisor.")}{" "}
              <Link to="/write?mode=ask">{t("Write with Boost can help you word that message.")}</Link>
            </p>
          </div>
          <form className="stack-sm" onSubmit={submit}>
            <div className="field">
              <label className="field__label" htmlFor="help-area">
                {t("Which part of Boost?")}
              </label>
              <select id="help-area" className="input input--select" value={area} onChange={(e) => setArea(e.target.value as SupportArea)}>
                {SUPPORT_AREAS.map((a) => (
                  <option key={a.value} value={a.value}>
                    {t(a.label)}
                  </option>
                ))}
              </select>
            </div>
            <TextField
              label={t("What isn't working?")}
              hint={t("A few words, like a title.")}
              value={summary}
              maxLength={120}
              required
              placeholder={t("For example: The upload stops at 90%")}
              onChange={(e) => setSummary(e.target.value)}
            />
            <TextArea
              label={t("What happened?")}
              hint={t("What did you see? If there was an error message, copy it here.")}
              value={details}
              rows={4}
              maxLength={3000}
              required
              onChange={(e) => setDetails(e.target.value)}
            />
            <TextArea
              label={t("What were you trying to do?")}
              optional
              value={tried}
              rows={2}
              maxLength={1500}
              placeholder={t("For example: Upload a 40-minute recording from my phone")}
              onChange={(e) => setTried(e.target.value)}
            />
            <Checkbox label={t("Include technical details")} checked={technical} onChange={setTechnical} describedBy="help-technical" />
            <p className="small muted" id="help-technical">
              {page
                ? t("The page you were on ({page}) and your browser. This helps the team find the problem faster.", { page })
                : t("Your browser and screen size. This helps the team find the problem faster.")}
            </p>
            {send.isError && <Notice tone="error">{errorMessage(send.error)}</Notice>}
            <Button type="submit" variant="primary" disabled={!summary.trim() || !details.trim()} busy={send.isPending} busyLabel={t("Sending…")} style={{ justifySelf: "start" }}>
              {t("Send to the support team")}
            </Button>
          </form>
        </section>
      )}
      <MyRequests items={mine.data ?? []} />
    </div>
  );
}

/** /support and /support/:section */
export function SupportPage() {
  const t = useT();
  const { section, situation } = useParams();
  useEffect(() => {
    document.title = `${t("Support")} · Boost`;
  }, [t]);
  // One section at a time. Support on its own opens the first tab, the Calm Kit.
  if (!section && !situation) return <Navigate to="/support/calm-kit" replace />;
  if (section && !SECTIONS.some((s) => s.slug === section)) return <Navigate to="/support/calm-kit" replace />;
  const open = situation ? "calm-kit" : section;
  return (
    <SupportFrame>
      {open === "calm-kit" && <CalmKitCard situation={situation} />}
      {open === "templates" && <TemplatesCard />}
      {open === "resources" && <ResourcesCard />}
      {open === "files" && <FilesCard />}
      {open === "help" && <AskHelpCard />}
    </SupportFrame>
  );
}
