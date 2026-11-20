import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Button, ErrorState, Icon, IconButton, LoadingState, PageHeader, useToast, type IconName } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { canShareScreen, captureBlob, captureKeys, KEY_LABEL, useCaptureDay, useCaptureDays, type Capture } from "../../lib/capture";
import { addDays, asDate, clock, currentLocale, dayLong, monthName, startOfWeek, todayString } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import { mmss } from "../../lib/voice";
import { useCapture } from "./CaptureOverlay";

const KIND_ICON: Record<Capture["kind"], IconName> = { text: "note", screenshot: "image", audio: "mic", video: "video" };

/** Loads a capture's file once and gives a local address for it. */
function useFileUrl(capture: Capture, wanted: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted || !capture.hasFile) return;
    let address: string | null = null;
    let live = true;
    captureBlob(capture.id)
      .then((blob) => {
        address = URL.createObjectURL(blob);
        if (live) setUrl(address);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (address) URL.revokeObjectURL(address);
    };
  }, [capture.id, capture.hasFile, wanted]);
  return url;
}

function VoiceNote({ capture }: { capture: Capture }) {
  const t = useT();
  const qc = useQueryClient();
  const again = useMutation({
    mutationFn: () => api<Capture>(`/captures/${capture.id}/transcribe`, { method: "POST" }),
    onSettled: () => qc.invalidateQueries({ queryKey: captureKeys.all }),
  });
  const [wanted, setWanted] = useState(false);
  const url = useFileUrl(capture, wanted);
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const length = capture.durationSec ?? 0;

  useEffect(() => {
    if (url && wanted && audio.current && audio.current.paused) void audio.current.play();
  }, [url, wanted]);

  function toggle() {
    if (!url) {
      setWanted(true);
      return;
    }
    if (audio.current?.paused) void audio.current.play();
    else audio.current?.pause();
  }

  return (
    <div className="stack-sm">
      <div className="voice-row">
        <button type="button" className="play-button" aria-label={playing ? t("Pause the voice note") : t("Play the voice note")} onClick={toggle}>
          <Icon name={playing ? "pause" : "play"} size={18} />
        </button>
        <span className="strong">
          {t("Voice note")} · {mmss(length)}
        </span>
        {(playing || at > 0) && (
          <>
            <span className="voice-bar" aria-hidden="true">
              <span style={{ width: `${length ? Math.min(100, (at / length) * 100) : 0}%` }} />
            </span>
            <span className="small muted">
              {mmss(at)} / {mmss(length)}
            </span>
          </>
        )}
      </div>
      {url && (
        <audio
          ref={audio}
          src={url}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setAt(0);
          }}
          onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        />
      )}
      {capture.transcribing ? (
        <p className="small muted">{t("Writing down what you said…")}</p>
      ) : capture.transcript ? (
        <p className="small muted">"{capture.transcript}"</p>
      ) : capture.transcribeFailed ? (
        <p className="small muted">
          {t("Boost couldn't write this one down. You can still play it.")}{" "}
          <button type="button" className="link-button small strong" disabled={again.isPending} onClick={() => again.mutate()}>
            {again.isPending ? t("Writing it down…") : t("Try again")}
          </button>
        </p>
      ) : null}
      {again.isError && <p className="small tone-attention">{errorMessage(again.error)}</p>}
    </div>
  );
}

function ScreenClip({ capture }: { capture: Capture }) {
  const t = useT();
  const [wanted, setWanted] = useState(false);
  const url = useFileUrl(capture, wanted);
  return (
    <div className="stack-sm">
      {url ? (
        <video src={url} controls autoPlay className="capture-media" />
      ) : (
        <button type="button" className="link-button strong capture-title-button" onClick={() => setWanted(true)}>
          {t("Screen clip")} · {mmss(capture.durationSec ?? 0)}
        </button>
      )}
    </div>
  );
}

function Screenshot({ capture }: { capture: Capture }) {
  const t = useT();
  const url = useFileUrl(capture, true);
  return (
    <div className="stack-sm">
      {url ? <img src={url} alt={capture.note ?? t("Screenshot")} className="capture-media" /> : <div className="capture-media capture-media--empty">{t("Loading the screenshot…")}</div>}
    </div>
  );
}

/** The note on a capture, with Edit (or Add a note) right where it is. */
function CaptureNote({ capture }: { capture: Capture }) {
  const t = useT();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const save = useMutation({
    mutationFn: () => api<Capture>(`/captures/${capture.id}`, { method: "PATCH", body: { note: text } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: captureKeys.all });
      setEditing(false);
    },
  });
  if (editing) {
    const id = `note-${capture.id}`;
    return (
      <form
        className="stack-sm capture-note-edit"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <label htmlFor={id} className="field__label">
          {t("Note")}
        </label>
        <textarea id={id} className="input input--area" rows={2} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} autoFocus onKeyDown={(e) => e.key === "Escape" && setEditing(false)} />
        {save.isError && <p className="small tone-attention">{errorMessage(save.error)}</p>}
        <div className="row" style={{ gap: "0.4rem" }}>
          <Button type="submit" size="sm" variant="primary" busy={save.isPending} busyLabel={t("Saving…")}>
            {t("Save note")}
          </Button>
          <Button size="sm" onClick={() => setEditing(false)}>
            {t("Cancel")}
          </Button>
        </div>
      </form>
    );
  }
  return (
    <p className={capture.kind === "text" ? undefined : "small"}>
      {capture.note}{" "}
      <button type="button" className="link-button small" onClick={() => (setText(capture.note ?? ""), setEditing(true))}>
        {capture.note ? t("Edit") : t("Add a note")}
      </button>
    </p>
  );
}

function CaptureItem({ capture, onDelete }: { capture: Capture; onDelete: (c: Capture) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: captureKeys.all });
    await qc.invalidateQueries({ queryKey: ["tasks"] });
  };
  const makeTask = useMutation({
    mutationFn: () => api<Capture>(`/captures/${capture.id}/task`, { method: "POST", body: {} }),
    onSuccess: async () => {
      await refresh();
      toast(t("Made into a task. It's in your Inbox."));
    },
  });
  const addToTask = useMutation({
    mutationFn: () => api<Capture>(`/captures/${capture.id}/attach`, { method: "POST", body: { taskId: capture.focusTaskId } }),
    onSuccess: async () => {
      await refresh();
      toast(t("Added to the task. It shows on the task's page."));
    },
  });

  async function copy() {
    try {
      if (capture.kind === "screenshot") {
        const blob = await captureBlob(capture.id);
        const png = blob.type === "image/png" ? blob : new Blob([blob], { type: "image/png" });
        await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
        toast(t("Screenshot copied. Paste it where you need it."));
      } else {
        await navigator.clipboard.writeText([capture.note, capture.transcript].filter(Boolean).join("\n"));
        toast(t("Copied"));
      }
    } catch {
      toast(t("Copying didn't work here. Open the capture and copy it instead."), "error");
    }
  }

  const error = makeTask.error ?? addToTask.error;
  return (
    <li className="capture-item">
      <span className="capture-item__time">{clock(capture.minute)}</span>
      <span className="capture-item__icon" aria-hidden="true">
        <Icon name={KIND_ICON[capture.kind]} size={20} />
      </span>
      <div className="capture-item__body">
        {capture.kind === "screenshot" && <Screenshot capture={capture} />}
        {capture.kind === "audio" && <VoiceNote capture={capture} />}
        {capture.kind === "video" && <ScreenClip capture={capture} />}
        <CaptureNote capture={capture} />
        {capture.focusTaskId && capture.focusTitle && (
          <p className="small muted">
            {t("While focusing on:")} <Link to={`/tasks/${capture.focusTaskId}`}>{capture.focusTitle}</Link>
          </p>
        )}
        {capture.app && <p className="small muted">{t("Captured while in: {app}", { app: capture.app })}</p>}
        <div className="row capture-item__actions">
          {capture.taskId ? (
            <Link to={`/tasks/${capture.taskId}`} className="made-task">
              {capture.taskHow === "added" && capture.taskTitle ? t("Added to: {title} · open it", { title: capture.taskTitle }) : t("Made into a task · open it")}
            </Link>
          ) : (
            <>
              {capture.focusTaskId && (
                <Button size="sm" variant="primary" busy={addToTask.isPending} busyLabel={t("Adding…")} onClick={() => addToTask.mutate()}>
                  {t("Add to that task")}
                </Button>
              )}
              <Button size="sm" busy={makeTask.isPending} busyLabel={t("Making…")} onClick={() => makeTask.mutate()}>
                {t("Make a task")}
              </Button>
            </>
          )}
          {(capture.kind !== "audio" || capture.transcript) && capture.kind !== "video" && (
            <Button size="sm" onClick={copy}>
              {t("Copy")}
            </Button>
          )}
          <button type="button" className="link-button small" onClick={() => onDelete(capture)}>
            {t("Delete")}
          </button>
        </div>
        {error && <p className="small tone-attention">{errorMessage(error)}</p>}
      </div>
    </li>
  );
}

/** A month to pick a day from. Days with captures have a mark; the day shown is highlighted. */
function CaptureCalendar({ day, today, onPick }: { day: string; today: string; onPick: (day: string) => void }) {
  const t = useT();
  const [month, setMonth] = useState(day.slice(0, 7));
  useEffect(() => setMonth(day.slice(0, 7)), [day]);
  const first = `${month}-01`;
  const next = addDays(`${month}-28`, 7).slice(0, 7) + "-01";
  const found = useCaptureDays(first, next);
  const counts = new Map((found.data?.days ?? []).map((d) => [d.day, d.count]));
  const start = startOfWeek(first);
  const cells: string[] = [];
  for (let d = start; d < next || cells.length % 7; d = addDays(d, 1)) cells.push(d);
  const names = Array.from({ length: 7 }, (_, i) => asDate(addDays(start, i)).toLocaleDateString(currentLocale(), { weekday: "narrow" }));
  const prev = addDays(first, -1).slice(0, 7);
  return (
    <section className="card stack-sm anchor-cal" aria-labelledby="anchor-cal-title">
      <div className="anchor-cal__head">
        <IconButton icon="back" className="icon-btn--boxed" label={t("Previous month")} onClick={() => setMonth(prev)} />
        <h2 id="anchor-cal-title" className="h3">
          {monthName(first)}
        </h2>
        <IconButton icon="forward" className="icon-btn--boxed" label={t("Next month")} disabled={next > today} onClick={() => setMonth(next.slice(0, 7))} />
      </div>
      <div className="anchor-cal__grid" role="grid" aria-labelledby="anchor-cal-title">
        {names.map((n, i) => (
          <span key={i} className="anchor-cal__name" aria-hidden="true">
            {n}
          </span>
        ))}
        {cells.map((d) => {
          const count = counts.get(d) ?? 0;
          const other = d.slice(0, 7) !== month;
          const future = d > today;
          const label = [dayLong(d), count ? (count === 1 ? t("1 capture") : t("{n} captures", { n: count })) : t("no captures"), d === today ? t("Today") : null].filter(Boolean).join(", ");
          return (
            <button
              key={d}
              type="button"
              className={`anchor-cal__day${other ? " is-other" : ""}${d === today ? " is-today" : ""}${count ? " has-captures" : ""}`}
              aria-pressed={d === day}
              aria-label={label}
              disabled={future}
              onClick={() => onPick(d)}
            >
              <span>{Number(d.slice(8))}</span>
              {count > 0 && <span className="anchor-cal__mark" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <p className="small muted">
        <span className="anchor-cal__mark anchor-cal__mark--key" aria-hidden="true" /> {t("Days with captures")}
      </p>
    </section>
  );
}

const KIND_WORD: Record<Capture["kind"], string> = { text: "note", screenshot: "screenshot", audio: "voice note", video: "screen clip" };

export function ContextAnchorPage() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const { preferences } = usePreferences();
  const { open } = useCapture();
  const [params, setParams] = useSearchParams();
  const day = params.get("day");
  const captures = useCaptureDay(day);
  const [deleted, setDeleted] = useState<Capture | null>(null);
  const timer = useRef<number | null>(null);
  const phone = !canShareScreen();

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  // Deleted straight away; Undo brings it back for 8 seconds.
  async function remove(c: Capture) {
    try {
      await api(`/captures/${c.id}`, { method: "DELETE" });
    } catch (err) {
      toast(errorMessage(err), "error");
      return;
    }
    if (timer.current) window.clearTimeout(timer.current);
    setDeleted(c);
    void qc.invalidateQueries({ queryKey: ["today"] });
    void qc.invalidateQueries({ queryKey: ["captures", "days"] });
    timer.current = window.setTimeout(() => {
      setDeleted(null);
      void qc.invalidateQueries({ queryKey: captureKeys.all });
    }, 8000);
  }

  async function undo() {
    const c = deleted;
    if (!c) return;
    if (timer.current) window.clearTimeout(timer.current);
    setDeleted(null);
    try {
      await api(`/captures/${c.id}/restore`, { method: "POST" });
    } catch (err) {
      toast(errorMessage(err), "error");
    }
    await qc.invalidateQueries({ queryKey: captureKeys.all });
    void qc.invalidateQueries({ queryKey: ["today"] });
  }

  const data = captures.data;
  const listed = data?.captures ?? [];
  // The deleted one keeps its place (with Undo) until the 8 seconds are over.
  const shown = deleted && deleted.day === data?.day && !listed.some((c) => c.id === deleted.id) ? [...listed, deleted].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : listed;
  const today = data?.today ?? todayString();
  return (
    <div className="stack">
      <PageHeader
        title={t("Context Anchor")}
        description={t("Thoughts you caught without leaving your work. Saved by time, kept private.")}
        actions={
          <Button variant="primary" onClick={open}>
            {t("New capture")} {!phone && <kbd className="kbd-chip">{t(KEY_LABEL[preferences.captureKey])}</kbd>}
          </Button>
        }
      />
      <div className="anchor-layout">
        <section className="card stack" aria-labelledby="anchor-day">
          <div className="card-head">
            <h2 id="anchor-day">{data ? dayLong(data.day) : ""}</h2>
            <div className="row">
              <Link to={data ? `/calendar?day=${data.day}&mode=day` : "/calendar"} className="small strong">
                {t("See this day in Calendar")}
              </Link>
              {data?.earlierDay && (
                <Button size="sm" onClick={() => setParams({ day: data.earlierDay! })}>
                  ‹ {data.earlierDay === addDays(data.day, -1) ? t("Yesterday") : t("Earlier")}
                </Button>
              )}
              {data?.laterDay && (
                <Button size="sm" onClick={() => setParams(data.laterDay === data.today ? {} : { day: data.laterDay! })}>
                  {data.laterDay === data.today ? t("Today") : t("Later")} ›
                </Button>
              )}
            </div>
          </div>
          {captures.isPending ? (
            <LoadingState />
          ) : captures.isError ? (
            <ErrorState error={captures.error} onRetry={() => captures.refetch()} />
          ) : shown.length === 0 ? (
            <p className="muted">
              {t("Nothing captured on this day.")}{" "}
              {phone ? t("Press New capture to catch a thought in a few seconds.") : t("Press {key} on any Boost screen to catch a thought in a few seconds.", { key: t(KEY_LABEL[preferences.captureKey]) })}
            </p>
          ) : (
            <ul className="capture-list">
              {shown.map((c) =>
                deleted?.id === c.id ? (
                  <li key={c.id} className="capture-deleted" role="status">
                    <span className="small">{t("Deleted the {what} from {time}.", { what: t(KIND_WORD[c.kind]), time: clock(c.minute) })}</span>
                    <button type="button" className="link-button strong small" onClick={() => void undo()}>
                      {t("Undo")}
                    </button>
                  </li>
                ) : (
                  <CaptureItem key={c.id} capture={c} onDelete={(x) => void remove(x)} />
                ),
              )}
            </ul>
          )}
        </section>
        <aside className="stack">
          <CaptureCalendar day={data?.day ?? today} today={today} onPick={(d) => setParams(d === today ? {} : { day: d })} />
          <section className="card stack-sm capture-how" aria-labelledby="anchor-how">
            <h2 id="anchor-how" className="h3">
              {t("To capture or upload")}
            </h2>
            <ol className="bullets small">
              <li>{phone ? t("Press New capture on this page.") : t("Press {key} on any Boost page, or the New capture button.", { key: t(KEY_LABEL[preferences.captureKey]) })}</li>
              <li>{phone ? t("Type a thought, or press Photo or Audio.") : t("Type a thought, or press Screenshot, Audio or Video to record one.")}</li>
              <li>{t("To add a file you already have, press Upload a screenshot, audio or video.")}</li>
              <li>{t("Press Save and go back. It shows here, under the day.")}</li>
            </ol>
            <Button variant="primary" onClick={open}>
              {t("Open the capture box")}
            </Button>
            <p className="small muted">{t("Clips stop at 60 seconds. Closing the box without saving keeps a draft.")}</p>
          </section>
          <h2 className="h3">{t("What the capture box looks like")}</h2>
          <p className="small muted">{t("This is only a picture, so its buttons don't work.")}</p>
          <div className="capture-demo" aria-hidden="true">
            <span className="capture-demo__tag">{t("Picture only")}</span>
            <div className="capture-box capture-box--demo">
              <div className="capture-box__head">
                <span className="strong">{t("Capture")}</span>
                <span className="small muted">{t("Esc to close")}</span>
              </div>
              <div className="input capture-box__text" />
              <div className="capture-box__tools">
                <span className="btn btn--secondary btn--sm">{phone ? t("Photo") : t("Screenshot")}</span>
                <span className="btn btn--secondary btn--sm">{t("Audio")}</span>
                {!phone && <span className="btn btn--secondary btn--sm">{t("Video")}</span>}
                <span className="btn btn--secondary btn--sm capture-box__upload">{t("Upload a screenshot, audio or video")}</span>
              </div>
              <span className="btn btn--primary btn--block">{t("Save and go back · Enter")}</span>
            </div>
          </div>
          <section className="card stack-sm" aria-labelledby="anchor-where">
            <h2 id="anchor-where" className="h3">
              {t("Where it works")}
            </h2>
            <ul className="bullets small">
              <li>{t("On a computer: on any Boost page, with the shortcut or the New capture button.")}</li>
              <li>{t("On a phone or tablet: with the New capture button. Photo takes a picture with the camera.")}</li>
              <li>{t("It works inside Boost only. It can't open over other apps.")}</li>
              <li>
                <Link to="/settings/comfort#shortcut">{t("Change the shortcut in Settings.")}</Link>
              </li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
