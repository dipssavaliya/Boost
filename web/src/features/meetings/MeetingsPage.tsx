import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { Button, ErrorState, LoadingState, PageHeader, Tag, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { dayShort, todayString } from "../../lib/format";
import { plural, useT } from "../../lib/i18n";
import { lengthLabel, stamp, timeLeft, useMeetings, working, type MeetingSummary } from "../../lib/meetings";
import type { CalendarEvent } from "../../lib/tasks";
import { LiveRecordCard } from "./LiveRecordCard";
import { UploadCard } from "./UploadCard";

export function MeetingsPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const live = params.get("record") === "live";
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const meetings = useMeetings(q);
  const [prefill, setPrefill] = useState<{ title: string; date: string; description?: string; key: number } | null>(null);
  useNotifyWhenReady(meetings.data);

  useEffect(() => {
    document.title = `${t("Meetings")} · Boost`;
  }, [t]);

  // "Take notes for this meeting" from a calendar event: fill in its name, date and description.
  const eventId = params.get("event");
  useEffect(() => {
    if (!eventId) return;
    let current = true;
    api<CalendarEvent>(`/events/${encodeURIComponent(eventId)}`)
      .then((e) => {
        if (current) setPrefill({ title: e.title, date: e.day ?? todayString(), description: (e.description ?? "").slice(0, 1000), key: Date.now() });
      })
      .catch(() => undefined)
      .finally(() => {
        if (!current) return;
        const p = new URLSearchParams(window.location.search);
        p.delete("event");
        setParams(p, { replace: true });
      });
    return () => {
      current = false;
    };
  }, [eventId, setParams]);

  function showLive(on: boolean) {
    const p = new URLSearchParams(params);
    if (on) p.set("record", "live");
    else p.delete("record");
    setParams(p, { replace: true });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setQ(search.trim());
  }

  return (
    <div className="stack">
      <PageHeader
        title={t("Meetings")}
        description={t("Turn recordings into clear notes, tone labels and next steps.")}
        actions={
          !live && (
            <Button icon="mic" onClick={() => showLive(true)}>
              {t("Record a meeting live")}
            </Button>
          )
        }
      />
      <div className="meetings-layout">
        <div className="stack">
          <form className="search-row" role="search" onSubmit={submit}>
            <label htmlFor="meeting-search" className="visually-hidden">
              {t("Search meetings")}
            </label>
            <input
              id="meeting-search"
              type="search"
              className="input"
              placeholder={t("Search titles, descriptions, notes and transcripts")}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                if (!e.target.value) setQ("");
              }}
            />
            <Button type="submit">{t("Search")}</Button>
          </form>
          {meetings.isPending ? (
            <LoadingState label={t("Loading your meetings")} />
          ) : meetings.isError ? (
            <ErrorState error={meetings.error} onRetry={() => meetings.refetch()} />
          ) : meetings.data.length === 0 ? (
            <div className="card card--sunk">
              {q ? (
                <p>
                  {t('No meetings match "{q}".', { q })}{" "}
                  <button type="button" className="link-button" onClick={() => (setSearch(""), setQ(""))}>
                    {t("Show all meetings")}
                  </button>
                </p>
              ) : (
                <>
                  <p className="strong">{t("No meetings yet")}</p>
                  <p className="muted">{t("Upload a recording, or record a meeting live. Boost writes the notes and lists what people asked you to do.")}</p>
                </>
              )}
            </div>
          ) : (
            <ul className="meeting-list" aria-label={t("Your meetings")}>
              {meetings.data.map((m) => (
                <li key={m.id}>
                  <MeetingCard meeting={m} onChooseAnother={() => (showLive(false), setPrefill({ title: m.title, date: m.date, description: m.description ?? "", key: Date.now() }))} />
                </li>
              ))}
            </ul>
          )}
        </div>
        {live ? <LiveRecordCard onUploadInstead={() => showLive(false)} /> : <UploadCard prefill={prefill} onRecordInstead={() => showLive(true)} />}
      </div>
    </div>
  );
}

/** A short message when a recording finishes while the student is on this page. */
function useNotifyWhenReady(list: MeetingSummary[] | undefined) {
  const t = useT();
  const toast = useToast();
  const before = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!list) return;
    for (const m of list) {
      const old = before.current[m.id];
      if (old && working(old as MeetingSummary["status"]) && m.status === "ready") toast(t("Notes ready: {title}", { title: m.title }));
    }
    before.current = Object.fromEntries(list.map((m) => [m.id, m.status]));
  }, [list, t, toast]);
}

const STEPS = ["Uploaded", "Speech to text", "Notes and actions"];

function stepOf(m: MeetingSummary): number {
  return m.status === "uploading" ? 0 : m.status === "uploaded" || m.status === "transcribing" ? 1 : 2;
}

function MeetingCard({ meeting: m, onChooseAnother }: { meeting: MeetingSummary; onChooseAnother: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const meta = [dayShort(m.date), lengthLabel(m.durationSec), m.peopleCount ? plural(t, m.peopleCount, "{n} person", "{n} people") : null];

  async function retry() {
    setBusy(true);
    try {
      await api(`/meetings/${m.id}/retry`, { method: "POST" });
      await qc.invalidateQueries({ queryKey: ["meetings"] });
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  async function send(action: "pause" | "resume") {
    setBusy(true);
    try {
      await api(`/meetings/${m.id}/${action}`, { method: "POST" });
      await qc.invalidateQueries({ queryKey: ["meetings"] });
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  }

  if (working(m.status)) {
    const current = stepOf(m);
    const left = timeLeft(m);
    const canPause = m.status === "uploaded" || m.status === "transcribing";
    return (
      <article className="card meeting-card" aria-busy="true">
        <div className="meeting-card__head">
          <h2 className="card__title">{m.title}</h2>
          <Tag tone="info">
            {m.pauseRequested ? t("Pausing…") : m.status === "uploading" ? t("Uploading") : m.status === "uploaded" ? t("Waiting its turn") : left ? t("Working on it · {left}", { left }) : t("Working on it")}
          </Tag>
        </div>
        <ol className="steps-3" aria-label={t("Progress")}>
          {STEPS.map((label, i) => {
            const waiting = m.status === "uploaded";
            const state = i < current ? "done" : i === current && !waiting ? "now" : "later";
            const fill = state === "done" ? 100 : state === "now" ? (i === 1 ? m.progress : 50) : 0;
            return (
              <li key={label} className={`steps-3__step is-${state}`} aria-current={state === "now" ? "step" : undefined}>
                <span className="steps-3__bar" aria-hidden="true">
                  <span style={{ width: `${fill}%` }} />
                </span>
                <span className="small">
                  {i + 1}. {t(label)}
                  {state === "now" && i === 1 && m.status === "transcribing" ? ` (${m.progress}%)` : ""}
                  <span className="visually-hidden"> – {state === "done" ? t("done") : state === "now" ? t("working on it now") : t("next")}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <p className="small muted">
          {m.pauseRequested ? (
            t("Boost will stop after the part it's working on and keep what's done.")
          ) : (
            <>
              {m.status === "uploaded" ? `${t("Boost works on one recording at a time. This one starts when the one before it is done.")} ` : ""}
              {t("You can leave this page. Boost will let you know when it's ready.")}
            </>
          )}
        </p>
        {canPause && (
          <div className="row">
            {m.pauseRequested ? (
              <Button onClick={() => send("resume")} busy={busy} busyLabel={t("Starting…")}>
                {t("Keep going")}
              </Button>
            ) : (
              <Button onClick={() => send("pause")} busy={busy} busyLabel={t("Pausing…")}>
                {t("Pause")}
              </Button>
            )}
          </div>
        )}
      </article>
    );
  }

  if (m.status === "paused") {
    return (
      <article className="card meeting-card">
        <div className="meeting-card__head">
          <h2 className="card__title">{m.title}</h2>
          <Tag>{t("Paused")}</Tag>
        </div>
        <p>
          {m.resumeFrom && m.durationSec ? t("Paused at {at} of {length}.", { at: stamp(m.resumeFrom), length: stamp(m.durationSec) }) : t("Paused.")}{" "}
          {t("What's done so far is kept. Resume any time, even after signing out.")}
        </p>
        <div className="row">
          <Button onClick={() => send("resume")} busy={busy} busyLabel={t("Starting…")}>
            {t("Resume")}
          </Button>
          <Link to={`/meetings/${m.id}`} className="small">
            {t("Open")}
          </Link>
        </div>
      </article>
    );
  }

  if (m.status === "failed") {
    return (
      <article className="card meeting-card">
        <div className="meeting-card__head">
          <h2 className="card__title">{m.title}</h2>
          <Tag tone="attention">{t("Couldn't finish")}</Tag>
        </div>
        <p>{m.error ? t(m.error) : t("Something went wrong while making the notes.")}</p>
        <div className="row">
          <Button onClick={retry} busy={busy} busyLabel={t("Starting…")}>
            {t("Try again")}
          </Button>
          <Button onClick={onChooseAnother}>{t("Choose another file")}</Button>
          <Link to={`/meetings/${m.id}`} className="small">
            {t("Open")}
          </Link>
        </div>
      </article>
    );
  }

  const actions = m.actionsForYou
    ? plural(t, m.actionsForYou, "{n} action item for you", "{n} action items for you")
    : m.actionCount
      ? plural(t, m.actionCount, "{n} action item", "{n} action items")
      : t("No action items");
  return (
    <article className="card meeting-card meeting-card--link">
      <div className="meeting-card__head">
        <h2 className="card__title">
          <Link to={`/meetings/${m.id}`} className="stretched-link">
            {m.title}
          </Link>
        </h2>
        <Tag tone="done">✓ {t("Notes ready")}</Tag>
      </div>
      {m.description && <p className="meeting-card__about small">{m.description}</p>}
      <p className="small muted">{[...meta, actions].filter(Boolean).join(" · ")}</p>
    </article>
  );
}
