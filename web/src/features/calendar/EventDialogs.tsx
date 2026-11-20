import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Button, Checkbox, Dialog, Icon, IconButton, Notice, TextArea, TextField, useToast, type IconName } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { dayLong, fromTimeInput, minutesNow, rangeLong, todayString, toTimeInput } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { todayKey } from "../../lib/today";
import { keys, type CalendarEvent } from "../../lib/tasks";
import { TagEditor } from "../tasks/TaskFields";

export const EVENT_ICONS: { value: string; icon: IconName; label: string }[] = [
  { value: "people", icon: "people", label: "People" },
  { value: "coffee", icon: "coffee", label: "Coffee" },
  { value: "video", icon: "video", label: "Video" },
  { value: "star", icon: "star", label: "Star" },
  { value: "flag", icon: "flag", label: "Flag" },
  { value: "place", icon: "place", label: "Place" },
];

const EVENT_COLOURS = ["grey", "work", "school", "personal", "health"] as const;
const COLOUR_NAMES: Record<(typeof EVENT_COLOURS)[number], string> = { grey: "Grey", work: "Blue", school: "Violet", personal: "Green", health: "Clay" };

/** The video service a meeting link opens, if Boost knows it. */
export function meetingService(url: string): string | null {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host.endsWith("teams.microsoft.com") || host.endsWith("teams.live.com")) return "Microsoft Teams";
  if (host === "meet.google.com") return "Google Meet";
  if (host === "zoom.us" || host.endsWith(".zoom.us")) return "Zoom";
  if (host.endsWith("webex.com")) return "Webex";
  if (host.endsWith("gotomeeting.com") || host.endsWith("goto.com")) return "GoTo Meeting";
  return null;
}

/** Only web addresses are opened. */
function isWebLink(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/** "zoom.us/j/12345" for a long link. */
function shortLink(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : u.pathname.length > 28 ? `${u.pathname.slice(0, 26)}…` : u.pathname;
    return u.hostname.replace(/^www\./, "") + path;
  } catch {
    return url;
  }
}

/** The link to join the meeting: the calendar's own, or a video link found in the description. */
function joinLink(event: CalendarEvent): { url: string; others: string[] } | null {
  const links = event.links.filter(isWebLink);
  if (event.joinUrl && isWebLink(event.joinUrl)) return { url: event.joinUrl, others: links };
  const found = links.find((l) => meetingService(l));
  return found ? { url: found, others: links.filter((l) => l !== found) } : null;
}

function invalidateCalendar(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: keys.all });
  void qc.invalidateQueries({ queryKey: todayKey });
}

type Touches = {
  colour?: CalendarEvent["colour"];
  icon?: string | null;
  tags?: string[];
  steps?: { id?: string; title: string; done: boolean }[];
};

/** Colour, icon, tags and steps. Saved in Boost only; they never change the invite itself. */
function MakeItYours({ event, onChange }: { event: CalendarEvent; onChange: (e: CalendarEvent) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [showIcons, setShowIcons] = useState(false);
  const [step, setStep] = useState("");
  const save = useMutation({
    mutationFn: (body: Touches) => api<CalendarEvent>(`/events/${event.id}`, { method: "PATCH", body }),
    // Show the change straight away; the saved copy replaces it a moment later.
    onMutate: (body) =>
      onChange({ ...event, ...body, steps: body.steps ? body.steps.map((s, i) => ({ id: s.id ?? `new-${i}`, title: s.title, done: s.done })) : event.steps } as CalendarEvent),
    onSuccess: (saved) => {
      onChange({ ...saved, day: event.day });
      invalidateCalendar(qc);
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });
  const iconLabel = EVENT_ICONS.find((i) => i.value === event.icon);
  return (
    <div className="stack-sm">
      {!event.editable && <p className="small muted">{t("These stay in Boost and don't change the {source} invite.", { source: event.source.replace(" Calendar", "") })}</p>}
      <div className="row event-panel__colours" role="group" aria-label={t("Colour")}>
        <span className="strong small">{t("Colour")}</span>
        {EVENT_COLOURS.map((c) => (
          <button key={c} type="button" className={`swatch-btn swatch-btn--sm swatch--${c}`} aria-label={t(COLOUR_NAMES[c])} aria-pressed={(event.colour ?? "grey") === c} onClick={() => save.mutate({ colour: c })} />
        ))}
        <button type="button" className="pill-btn pill-btn--sm" aria-expanded={showIcons} onClick={() => setShowIcons((s) => !s)}>
          {iconLabel ? <Icon name={iconLabel.icon} size={16} /> : null}
          {t("Icon")}
        </button>
      </div>
      {showIcons && (
        <div className="row icon-choices" role="group" aria-label={t("Icon")}>
          {EVENT_ICONS.map((i) => (
            <button key={i.value} type="button" className="icon-choice" aria-label={t("{name} icon", { name: t(i.label) })} aria-pressed={event.icon === i.value} onClick={() => save.mutate({ icon: event.icon === i.value ? null : i.value })}>
              <Icon name={i.icon} size={18} />
            </button>
          ))}
        </div>
      )}
      <TagEditor tags={event.tags} onChange={(tags) => save.mutate({ tags })} label={t("Tags")} />
      <div className="stack-sm">
        <p className="strong small">{t("Steps to get ready")}</p>
        {event.steps.length > 0 && (
          <ul className="event-steps">
            {event.steps.map((s) => (
              <li key={s.id}>
                <label className="check-inline">
                  <input type="checkbox" checked={s.done} onChange={() => save.mutate({ steps: event.steps.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)) })} />
                  <span className={s.done ? "is-done" : undefined}>{s.title}</span>
                </label>
                <IconButton icon="close" className="step-row__remove" label={t("Remove step: {title}", { title: s.title })} onClick={() => save.mutate({ steps: event.steps.filter((x) => x.id !== s.id) })} />
              </li>
            ))}
          </ul>
        )}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!step.trim()) return;
            save.mutate({ steps: [...event.steps, { title: step.trim(), done: false }] });
            setStep("");
          }}
        >
          <label htmlFor="event-step" className="visually-hidden">
            {t("New step")}
          </label>
          <input id="event-step" className="input input--sm" style={{ flex: 1 }} value={step} onChange={(e) => setStep(e.target.value)} placeholder={t("Add a step")} maxLength={200} />
          <Button size="sm" type="submit" disabled={!step.trim()}>
            {t("Add")}
          </Button>
        </form>
      </div>
    </div>
  );
}

/**
 * The event preview: when it is, where, the description and links, and a button to join the
 * meeting. Opens when an event is clicked on the calendar or on Today.
 */
export function EventPreview({ event, onClose, onEdit }: { event: CalendarEvent | null; onClose: () => void; onEdit?: (event: CalendarEvent) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [current, setCurrent] = useState<CalendarEvent | null>(event);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    setCurrent(event);
    setDeleting(false);
  }, [event]);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/events/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidateCalendar(qc);
      toast(t("Event deleted."));
      onClose();
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });

  const e = current;
  const join = e ? joinLink(e) : null;
  const service = join ? meetingService(join.url) : null;
  const others = join ? join.others : (e?.links.filter(isWebLink) ?? []);
  const when = e ? `${e.day ? dayLong(e.day) : ""}${e.day ? " · " : ""}${e.allDay ? t("All day") : rangeLong(e.start, e.end)}` : "";

  const takeNotes = e ? (
    <Button icon="meetings" onClick={() => navigate(`/meetings?event=${encodeURIComponent(e.id)}`)}>
      {t("Take notes for this meeting")}
    </Button>
  ) : null;

  const footer = e?.editable ? (
    deleting ? (
      <>
        <Button onClick={() => setDeleting(false)}>{t("Keep it")}</Button>
        <Button variant="danger" busy={remove.isPending} busyLabel={t("Deleting…")} onClick={() => remove.mutate(e.id)}>
          {t("Delete event")}
        </Button>
      </>
    ) : (
      <>
        {onEdit && (
          <Button icon="edit" onClick={() => onEdit(e)}>
            {t("Edit")}
          </Button>
        )}
        <Button icon="trash" onClick={() => setDeleting(true)}>
          {t("Delete")}
        </Button>
      </>
    )
  ) : null;

  return (
    <Dialog open={Boolean(event)} title={e?.title ?? ""} onClose={onClose} footer={footer}>
      {e &&
        (deleting ? (
          <p>{t('Delete "{title}"? If Google Calendar or Outlook is connected, it is deleted there too.', { title: e.title })}</p>
        ) : (
          <div className="stack event-preview">
            <div className="stack-sm">
              <p className="event-preview__line strong">
                <Icon name="clock" size={18} /> {when}
              </p>
              {e.location && (
                <p className="event-preview__line">
                  <Icon name="place" size={18} /> {e.location}
                </p>
              )}
              <p className="event-preview__line small muted">
                <Icon name="calendar" size={18} /> {e.editable ? t("Added in Boost. It shows on your calendar, not in Tasks.") : t("From {source}", { source: e.calendar ?? e.source })}
              </p>
            </div>
            {join && (
              <div className="event-preview__join">
                <a className="btn btn--primary" href={join.url} target="_blank" rel="noopener noreferrer">
                  <Icon name="video" size={18} /> {service ? t("Join in {service}", { service }) : t("Open meeting link")}
                  <span className="visually-hidden"> ({t("opens in a new tab")})</span>
                </a>
                <span className="small muted">{shortLink(join.url)}</span>
              </div>
            )}
            <div>{takeNotes}</div>
            <section className="stack-sm" aria-labelledby="event-about">
              <h3 id="event-about" className="eyebrow">
                {t("Description")}
              </h3>
              {e.description ? <p className="event-preview__text">{e.description}</p> : <p className="small muted">{t("No description.")}</p>}
            </section>
            {others.length > 0 && (
              <section className="stack-sm" aria-labelledby="event-links">
                <h3 id="event-links" className="eyebrow">
                  {t("Links")}
                </h3>
                <ul className="event-links">
                  {others.map((url) => (
                    <li key={url}>
                      <a href={url} target="_blank" rel="noopener noreferrer">
                        <Icon name="link" size={16} /> {shortLink(url)}
                        <span className="visually-hidden"> ({t("opens in a new tab")})</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <details className="event-touches">
              <summary className="strong">{t("Make it yours")}</summary>
              <MakeItYours event={e} onChange={setCurrent} />
            </details>
          </div>
        ))}
    </Dialog>
  );
}

function nextHour(): number {
  return Math.min(22 * 60, (Math.floor(minutesNow() / 60) + 1) * 60);
}

/** Add an event to the calendar (not a task), or change one added in Boost. */
export function EventForm({
  open,
  event,
  defaultDay,
  defaultStart,
  defaultTitle,
  onClose,
  onSaved,
}: {
  open: boolean;
  event?: CalendarEvent | null;
  defaultDay?: string;
  /** Minutes since midnight, when the form opens from a time picked on the calendar. */
  defaultStart?: number | null;
  defaultTitle?: string;
  onClose: () => void;
  onSaved?: (event: CalendarEvent) => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [day, setDay] = useState(todayString());
  const [allDay, setAllDay] = useState(false);
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("10:00");
  const [location, setLocation] = useState("");
  const [link, setLink] = useState("");
  const [description, setDescription] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setProblem(null);
    if (event) {
      setTitle(event.title);
      setDay(event.day ?? todayString());
      setAllDay(event.allDay);
      setStart(toTimeInput(event.allDay ? 9 * 60 : event.start));
      setEnd(toTimeInput(event.allDay ? 10 * 60 : event.end % (24 * 60)));
      setLocation(event.location ?? "");
      setLink(event.joinUrl ?? "");
      setDescription(event.description ?? "");
    } else {
      const begin = defaultStart ?? nextHour();
      setTitle(defaultTitle ?? "");
      setDay(defaultDay ?? todayString());
      setAllDay(false);
      setStart(toTimeInput(begin));
      setEnd(toTimeInput(Math.min(begin + 60, 23 * 60 + 59)));
      setLocation("");
      setLink("");
      setDescription("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, event, defaultDay, defaultStart]);

  const save = useMutation({
    mutationFn: (details: Record<string, unknown>) =>
      event ? api<CalendarEvent>(`/events/${event.id}`, { method: "PATCH", body: { details } }) : api<CalendarEvent>("/events", { method: "POST", body: details }),
    onSuccess: (saved) => {
      invalidateCalendar(qc);
      toast(event ? t("Event saved.") : t("Event added to your calendar."));
      onSaved?.(saved);
      onClose();
    },
    onError: (err) => setProblem(errorMessage(err)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return setProblem(t("Please give the event a name."));
    const from = fromTimeInput(start);
    let to = fromTimeInput(end);
    if (!allDay) {
      if (from === null || to === null) return setProblem(t("Pick a start and end time, or choose All day."));
      if (to === 0) to = 24 * 60; // ends at midnight
      if (to <= from) return setProblem(t("The event needs to end after it starts."));
    }
    if (link.trim() && !isWebLink(link.trim())) return setProblem(t("Paste the whole link, starting with https://"));
    setProblem(null);
    save.mutate({
      title: title.trim(),
      day,
      allDay,
      startMinute: allDay ? null : from,
      endMinute: allDay ? null : to,
      location: location.trim() || null,
      link: link.trim() || null,
      description: description.trim() || null,
    });
  }

  return (
    <Dialog
      open={open}
      title={event ? t("Change event") : t("Add an event")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("Cancel")}</Button>
          <Button variant="primary" type="submit" form="event-form" busy={save.isPending} busyLabel={t("Saving…")}>
            {event ? t("Save event") : t("Add event")}
          </Button>
        </>
      }
    >
      <form id="event-form" className="stack-sm event-form" onSubmit={submit} noValidate>
        <p className="small muted">{t("Events show on your calendar only. They are not added to Tasks.")}</p>
        <TextField label={t("Event name")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required placeholder={t("For example: Team meeting")} />
        <TextField label={t("Date")} type="date" value={day} onChange={(e) => setDay(e.target.value)} required />
        <Checkbox label={t("All day")} checked={allDay} onChange={setAllDay} />
        {!allDay && (
          <div className="grid-2">
            <TextField label={t("Starts")} type="time" value={start} onChange={(e) => setStart(e.target.value)} required />
            <TextField label={t("Ends")} type="time" value={end} onChange={(e) => setEnd(e.target.value)} required />
          </div>
        )}
        <TextField label={t("Meeting link")} optional type="url" value={link} onChange={(e) => setLink(e.target.value)} maxLength={500} placeholder="https://teams.microsoft.com/…" hint={t("Teams, Google Meet, Zoom or any other link.")} />
        <TextField label={t("Place")} optional value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} placeholder={t("For example: Room 4B")} />
        <TextArea label={t("Description")} optional rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
        {problem && <Notice tone="error">{problem}</Notice>}
      </form>
    </Dialog>
  );
}
