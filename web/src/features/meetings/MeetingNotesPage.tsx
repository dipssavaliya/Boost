import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button, Checkbox, Dialog, ErrorState, Icon, LinkButton, LoadingState, Notice, PageHeader, ProgressBar, TextArea, TextField, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { dayShort, tr } from "../../lib/format";
import {
  downloadFrom,
  lengthLabel,
  meetingKeys,
  stamp,
  timeLeft,
  TONES,
  useMeeting,
  useMeetingChange,
  working,
  type ActionItem,
  type ActionStatus,
  type Meeting,
  type Paragraph,
} from "../../lib/meetings";

const STATUS_LABEL: Record<ActionStatus, string> = { todo: "To do", doing: "Doing", done: "Done" };

export function MeetingNotesPage() {
  const { id } = useParams();
  const meeting = useMeeting(id);

  if (meeting.isPending) return <LoadingState label={tr("Loading the notes")} />;
  if (meeting.isError) {
    return (
      <div className="stack">
        <Link to="/meetings" className="small">
          ← {tr("Meetings")}
        </Link>
        <ErrorState error={meeting.error} onRetry={() => meeting.refetch()} />
      </div>
    );
  }
  return <Notes meeting={meeting.data} />;
}

function Notes({ meeting: m }: { meeting: Meeting }) {
  const change = useMeetingChange(m.id);
  const toast = useToast();
  const open = m.actions.filter((a) => !a.taskId);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(open.filter((a) => (a.owner ?? "").toLowerCase() === "you").map((a) => a.id)));
  const pickedOpen = open.filter((a) => picked.has(a.id));
  const [renaming, setRenaming] = useState(false);
  const meta = [dayShort(m.date), lengthLabel(m.durationSec), m.peopleCount ? tr(m.peopleCount === 1 ? "{n} person" : "{n} people", { n: m.peopleCount }) : null].filter(Boolean).join(" · ");

  // Items that appear later (made again, or added by hand) for "you" start ticked too.
  const seen = useRef(new Set(m.actions.map((a) => a.id)));
  useEffect(() => {
    const fresh = m.actions.filter((a) => !seen.current.has(a.id));
    if (!fresh.length) return;
    fresh.forEach((a) => seen.current.add(a.id));
    setPicked((prev) => new Set([...prev, ...fresh.filter((a) => !a.taskId && (a.owner ?? "").toLowerCase() === "you").map((a) => a.id)]));
  }, [m.actions]);

  async function addToTasks() {
    try {
      await change.mutateAsync({ path: "/to-tasks", method: "POST", body: { ids: pickedOpen.map((a) => a.id) } });
      toast(pickedOpen.length === 1 ? tr("Added 1 item to your Inbox") : tr("Added {n} items to your Inbox", { n: pickedOpen.length }));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function exportNotes() {
    try {
      await downloadFrom(`/meetings/${m.id}/export`, `${m.title}.md`);
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  return (
    <div className="stack">
      <Link to="/meetings" className="small">
        ← {tr("Meetings")}
      </Link>
      {renaming ? (
        <RenameForm meeting={m} meta={meta} onDone={() => setRenaming(false)} />
      ) : (
        <PageHeader
          title={m.title}
          description={meta}
          actions={
            <>
              <Button icon="edit" onClick={() => setRenaming(true)}>
                {tr("Rename")}
              </Button>
              {m.status === "ready" && (
                <>
                  <Button icon="download" onClick={exportNotes}>
                    {tr("Export notes")}
                  </Button>
                  <Button variant="primary" disabled={!pickedOpen.length} busy={change.isPending && change.variables?.path === "/to-tasks"} busyLabel={tr("Adding…")} onClick={addToTasks}>
                    {pickedOpen.length === 1 ? tr("Add 1 item to my tasks") : tr("Add {n} items to my tasks", { n: pickedOpen.length })}
                  </Button>
                </>
              )}
            </>
          }
        />
      )}
      <AboutCard meeting={m} />
      {working(m.status) && <Working meeting={m} />}
      {m.status === "paused" && <Paused meeting={m} />}
      {m.status === "failed" && <Failed meeting={m} />}
      {(m.status === "ready" || m.paragraphs.length > 0) && (
        <div className="notes-layout">
          <div className="stack">
            {m.status === "ready" && m.options.notes && <SummaryCard meeting={m} />}
            <TranscriptCard meeting={m} />
          </div>
          <div className="stack">
            {m.status === "ready" && m.options.notes && <ActionItems meeting={m} picked={picked} setPicked={setPicked} />}
            <SideCard meeting={m} />
          </div>
        </div>
      )}
      {!working(m.status) && m.status !== "ready" && m.paragraphs.length === 0 && <SideCard meeting={m} />}
    </div>
  );
}

function Working({ meeting: m }: { meeting: Meeting }) {
  const change = useMeetingChange(m.id);
  const left = timeLeft(m);
  const canPause = m.status === "uploaded" || m.status === "transcribing";
  const label =
    m.status === "notes" ? tr("Writing the notes and action items") : m.status === "transcribing" ? tr("Turning speech into text") : m.status === "uploading" ? tr("Uploading") : tr("Waiting to start");
  return (
    <div className="card stack-sm" aria-busy="true">
      <p className="strong">
        {m.pauseRequested ? tr("Pausing…") : left ? tr("Boost is working on this recording · {left} left.", { left }) : tr("Boost is working on this recording.")}
      </p>
      <ProgressBar value={m.status === "notes" ? 100 : m.progress} label={label} />
      <p className="small muted">
        {m.pauseRequested ? tr("Boost will stop after the part it's working on and keep what's done.") : tr("You can leave this page. Boost will let you know when it's ready.")}
      </p>
      {canPause && (
        <div className="row">
          {m.pauseRequested ? (
            <Button size="sm" busy={change.isPending} busyLabel={tr("Starting…")} onClick={() => change.mutate({ path: "/resume", method: "POST" })}>
              {tr("Keep going")}
            </Button>
          ) : (
            <Button size="sm" busy={change.isPending} busyLabel={tr("Pausing…")} onClick={() => change.mutate({ path: "/pause", method: "POST" })}>
              {tr("Pause")}
            </Button>
          )}
        </div>
      )}
      {change.isError && (
        <p className="small" role="alert">
          {errorMessage(change.error)}
        </p>
      )}
    </div>
  );
}

function Paused({ meeting: m }: { meeting: Meeting }) {
  const change = useMeetingChange(m.id);
  const at = m.resumeFrom && m.durationSec ? tr("Paused at {at} of {length}.", { at: stamp(m.resumeFrom), length: stamp(m.durationSec) }) : tr("Paused.");
  return (
    <Notice
      title={tr("This recording is paused")}
      action={
        <Button size="sm" busy={change.isPending} busyLabel={tr("Starting…")} onClick={() => change.mutate({ path: "/resume", method: "POST" })}>
          {tr("Resume")}
        </Button>
      }
    >
      {change.isError ? errorMessage(change.error) : `${at} ${tr("What's done so far is kept. Resume any time, even after signing out.")}`}
    </Notice>
  );
}

function Failed({ meeting: m }: { meeting: Meeting }) {
  const change = useMeetingChange(m.id);
  return (
    <Notice
      tone="attention"
      title={tr("Boost couldn't finish this recording")}
      action={
        <Button size="sm" busy={change.isPending} busyLabel={tr("Starting…")} onClick={() => change.mutate({ path: "/retry", method: "POST" })}>
          {tr("Try again")}
        </Button>
      }
    >
      {change.isError ? errorMessage(change.error) : m.error ? tr(m.error) : null}
    </Notice>
  );
}

/** Changes the meeting's name in place of the heading. Enter saves, Escape leaves it as it was. */
function RenameForm({ meeting: m, meta, onDone }: { meeting: Meeting; meta: string; onDone: () => void }) {
  const change = useMeetingChange(m.id);
  const toast = useToast();
  const [title, setTitle] = useState(m.title);

  function close() {
    onDone();
    // Back to the heading, so keyboard and screen reader users stay in the same place.
    requestAnimationFrame(() => document.getElementById("page-title")?.focus());
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const clean = title.replace(/\s+/g, " ").trim();
    if (!clean || clean === m.title) {
      close();
      return;
    }
    try {
      await change.mutateAsync({ body: { title: clean } });
      toast(tr("Meeting renamed"));
      close();
    } catch {
      // The message shows under the name.
    }
  }

  return (
    <form
      className="page-header rename-form"
      onSubmit={save}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="page-header__text stack-sm">
        <h1 id="page-title" tabIndex={-1} className="visually-hidden">
          {tr("Rename {title}", { title: m.title })}
        </h1>
        <TextField label={tr("Meeting name")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required autoFocus onFocus={(e) => e.currentTarget.select()} className="input rename-form__input" />
        {change.isError && <Notice tone="error">{errorMessage(change.error)}</Notice>}
        <div className="row">
          <Button type="submit" variant="primary" size="sm" busy={change.isPending} busyLabel={tr("Saving…")}>
            {tr("Save name")}
          </Button>
          <Button size="sm" onClick={close}>
            {tr("Cancel")}
          </Button>
        </div>
        <div className="page-header__description">{meta}</div>
      </div>
    </form>
  );
}

/** The meeting's name and description, which the student can change at any time. */
function AboutCard({ meeting: m }: { meeting: Meeting }) {
  const change = useMeetingChange(m.id);
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(m.title);
  const [description, setDescription] = useState(m.description ?? "");

  function open() {
    setTitle(m.title);
    setDescription(m.description ?? "");
    change.reset();
    setEditing(true);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await change.mutateAsync({ body: { title: title.trim() || m.title, description: description.trim() } });
      setEditing(false);
      toast(tr("Saved"));
    } catch {
      // The message shows under the form.
    }
  }

  if (editing) {
    return (
      <form className="card stack-sm about-card" onSubmit={save} aria-labelledby="about-title">
        <h2 id="about-title" className="h3">
          {tr("About this meeting")}
        </h2>
        <TextField label={tr("Meeting name")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required />
        <TextArea
          label={tr("Description")}
          optional
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={1000}
          placeholder={tr("For example: Weekly check-in with Sam about the export feature")}
        />
        {change.isError && <Notice tone="error">{errorMessage(change.error)}</Notice>}
        <div className="row">
          <Button type="submit" variant="primary" size="sm" busy={change.isPending} busyLabel={tr("Saving…")}>
            {tr("Save")}
          </Button>
          <Button size="sm" onClick={() => setEditing(false)}>
            {tr("Cancel")}
          </Button>
        </div>
      </form>
    );
  }
  return (
    <section className="card about-card about-card--view" aria-labelledby="about-title">
      <div className="stack-sm about-card__body">
        <h2 id="about-title" className="eyebrow">
          {tr("About this meeting")}
        </h2>
        {m.description ? <p className="about-card__text">{m.description}</p> : <p className="muted">{tr("No description yet.")}</p>}
      </div>
      <Button size="sm" icon="edit" onClick={open}>
        {m.description ? tr("Edit description") : tr("Add a description")}
      </Button>
    </section>
  );
}

function SummaryCard({ meeting: m }: { meeting: Meeting }) {
  const change = useMeetingChange(m.id);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault();
    await change.mutateAsync({ body: { summary: text.split("\n").map((s) => s.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean) } });
    setEditing(false);
  }

  return (
    <section className="card stack-sm" aria-labelledby="summary-title">
      <div className="card-head">
        <h2 id="summary-title">{tr("Summary")}</h2>
        <span className="made-by">{m.madeBy === "ai" ? tr("Made by Boost · you can edit it") : tr("Made with Boost's built-in rules · you can edit it")}</span>
      </div>
      {editing ? (
        <form className="stack-sm" onSubmit={save}>
          <label htmlFor="summary-edit" className="field__label">
            {tr("One point per line")}
          </label>
          <textarea id="summary-edit" className="input input--area" rows={Math.max(5, text.split("\n").length + 1)} value={text} onChange={(e) => setText(e.target.value)} />
          {change.isError && <Notice tone="error">{errorMessage(change.error)}</Notice>}
          <div className="row">
            <Button type="submit" variant="primary" size="sm" busy={change.isPending} busyLabel={tr("Saving…")}>
              {tr("Save summary")}
            </Button>
            <Button size="sm" onClick={() => setEditing(false)}>
              {tr("Cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <>
          {m.summary.length ? (
            <ul className="summary-list">
              {m.summary.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">{tr("No summary yet. You can write one.")}</p>
          )}
          <div>
            <Button
              size="sm"
              onClick={() => {
                setText(m.summary.join("\n"));
                setEditing(true);
              }}
            >
              {tr("Edit summary")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

function TranscriptCard({ meeting: m }: { meeting: Meeting }) {
  const change = useMeetingChange(m.id);
  const hasTones = m.paragraphs.some((p) => p.tone);
  const [showTones, setShowTones] = useState(true);
  const names = useMemo(() => [...new Set(m.paragraphs.map((p) => p.speaker).filter(Boolean) as string[])], [m.paragraphs]);

  return (
    <section className="card stack" aria-labelledby="transcript-title">
      <div className="card-head">
        <h2 id="transcript-title">{hasTones ? tr("Transcript with Tone Radar") : tr("Transcript")}</h2>
        {hasTones && <Checkbox label={tr("Show tone labels")} checked={showTones} onChange={setShowTones} />}
      </div>
      {hasTones && showTones && <p className="info-box small">{tr("Tone labels are Boost's best guess to help you read the room. They can be wrong. Open \"Why?\" to see the reason.")}</p>}
      {m.status === "ready" && !hasTones && m.paragraphs.length > 0 && (
        <p className="info-box small">
          {m.toneAvailable ? (
            <>
              {tr("This meeting has no tone labels yet.")}{" "}
              <button type="button" className="link-button" disabled={change.isPending} onClick={() => change.mutate({ path: "/notes", method: "POST" })}>
                {tr("Make tone labels")}
              </button>{" "}
              {tr("(the summary and action items are made again too).")}
            </>
          ) : (
            <>
              {tr("Tone labels need the AI helper. You can turn it on in")} <Link to="/settings/privacy#ai">{tr("Settings")}</Link>.
            </>
          )}
        </p>
      )}
      {m.paragraphs.length === 0 ? (
        <p className="muted">{tr("The transcript will show here when speech to text is done.")}</p>
      ) : (
        <ol className="transcript">
          {m.paragraphs.map((p) => (
            <ParagraphRow key={p.id} meetingId={m.id} paragraph={p} showTone={hasTones && showTones} names={names} />
          ))}
        </ol>
      )}
    </section>
  );
}

function ParagraphRow({ meetingId, paragraph: p, showTone, names }: { meetingId: string; paragraph: Paragraph; showTone: boolean; names: string[] }) {
  const change = useMeetingChange(meetingId);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState(p.speaker ?? "");
  const tone = p.tone ? TONES[p.tone.label] : null;

  async function saveName(e: FormEvent) {
    e.preventDefault();
    await change.mutateAsync({ path: `/paragraphs/${p.id}/speaker`, method: "PUT", body: { speaker: name.trim() || null } });
    setNaming(false);
  }

  return (
    <li className="para">
      <div className="para__head">
        {naming ? (
          <form className="row" onSubmit={saveName}>
            <label htmlFor={`who-${p.id}`} className="visually-hidden">
              {tr("Who said this?")}
            </label>
            <input id={`who-${p.id}`} className="input input--sm" list={`names-${meetingId}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus placeholder={tr("Name")} />
            <datalist id={`names-${meetingId}`}>
              {names.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
            <Button type="submit" size="sm" busy={change.isPending} busyLabel={tr("Saving…")}>
              {tr("Save")}
            </Button>
            <button type="button" className="link-button" onClick={() => setNaming(false)}>
              {tr("Cancel")}
            </button>
          </form>
        ) : (
          <button type="button" className={`para__speaker${p.speaker ? "" : " is-empty"}`} onClick={() => setNaming(true)} aria-label={p.speaker ? tr("{name}. Change who said this", { name: p.speaker }) : tr("Add who said this")}>
            {p.speaker ?? tr("Who said this?")}
          </button>
        )}
        <span className="para__time small muted">{stamp(p.start)}</span>
        {showTone && p.tone && tone && (
          <span className={`tone tone--${p.tone.label}`}>
            <Icon name={tone.icon} size={16} />
            {tr(tone.label)} · {p.tone.sure ? tr("fairly sure") : tr("not sure")}
          </span>
        )}
      </div>
      <p>{p.text}</p>
      {showTone && p.tone?.why && tone && (
        <details className="why">
          <summary>{tr('Why "{label}"?', { label: tr(tone.label).toLowerCase() })}</summary>
          <p className="small muted">{p.tone.why}</p>
        </details>
      )}
    </li>
  );
}

function ActionItems({ meeting: m, picked, setPicked }: { meeting: Meeting; picked: Set<string>; setPicked: (s: Set<string>) => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <section className="preview stack-sm" aria-labelledby="actions-title">
      <p className="preview__label">
        <Icon name="sparkle" size={16} />
        {tr("Found by Boost · check before adding")}
      </p>
      <h2 id="actions-title">{tr("Action items")}</h2>
      {m.actions.length === 0 && <p className="muted">{tr("Boost didn't find anything anyone was asked to do.")}</p>}
      <ul className="action-list">
        {m.actions.map((a) => (
          <ActionRow
            key={a.id}
            meetingId={m.id}
            item={a}
            picked={picked.has(a.id)}
            onPick={(on) => {
              const next = new Set(picked);
              if (on) next.add(a.id);
              else next.delete(a.id);
              setPicked(next);
            }}
          />
        ))}
      </ul>
      {adding ? (
        <ActionForm meetingId={m.id} onDone={() => setAdding(false)} />
      ) : (
        <button type="button" className="link-button strong" onClick={() => setAdding(true)}>
          + {tr("Add an item Boost missed")}
        </button>
      )}
    </section>
  );
}

function ActionRow({ meetingId, item: a, picked, onPick }: { meetingId: string; item: ActionItem; picked: boolean; onPick: (on: boolean) => void }) {
  const change = useMeetingChange(meetingId);
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <li className="action-item">
        <ActionForm meetingId={meetingId} item={a} onDone={() => setEditing(false)} />
      </li>
    );
  }
  return (
    <li className={`action-item${a.taskId ? " is-added" : ""}`}>
      <div className="action-item__main">
        <input type="checkbox" checked={Boolean(a.taskId) || picked} disabled={Boolean(a.taskId)} onChange={(e) => onPick(e.target.checked)} aria-label={tr("Add to my tasks: {title}", { title: a.text })} />
        <div className="stack-sm">
          <p className="strong">{a.text}</p>
          <p className="row action-item__chips">
            <span className="chip">{tr("For: {name}", { name: a.owner ? (a.owner.toLowerCase() === "you" ? tr("you") : a.owner) : tr("not said") })}</span>
            <span className="chip">{a.due ? tr("Due {day}", { day: dayShort(a.due) }) : tr("No date")}</span>
          </p>
          <div className="row action-item__controls">
            <label htmlFor={`status-${a.id}`} className="small">
              {tr("Status")}
            </label>
            <select id={`status-${a.id}`} className="input input--sm input--select action-item__status" value={a.status} onChange={(e) => change.mutate({ path: `/actions/${a.id}`, body: { status: e.target.value } })}>
              {(Object.keys(STATUS_LABEL) as ActionStatus[]).map((s) => (
                <option key={s} value={s}>
                  {tr(STATUS_LABEL[s])}
                </option>
              ))}
            </select>
            {a.taskId ? (
              <Link to={`/tasks/${a.taskId}`} className="small">
                ✓ {tr("In your tasks")}
              </Link>
            ) : (
              <>
                <button type="button" className="link-button small" onClick={() => setEditing(true)}>
                  {tr("Edit")}
                </button>
                <button type="button" className="link-button small" onClick={() => change.mutate({ path: `/actions/${a.id}`, method: "DELETE" })}>
                  {tr("Remove")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

function ActionForm({ meetingId, item, onDone }: { meetingId: string; item?: ActionItem; onDone: () => void }) {
  const change = useMeetingChange(meetingId);
  const [text, setText] = useState(item?.text ?? "");
  const [owner, setOwner] = useState(item?.owner ?? "you");
  const [due, setDue] = useState(item?.due ?? "");
  const prefix = item ? `edit-${item.id}` : "new-action";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    const body = { text: text.trim(), owner: owner.trim() || null, due: due || null };
    await change.mutateAsync(item ? { path: `/actions/${item.id}`, body } : { path: "/actions", method: "POST", body });
    onDone();
  }

  return (
    <form className="stack-sm action-form" onSubmit={submit}>
      <div className="field">
        <label htmlFor={`${prefix}-text`} className="field__label">
          {tr("What needs doing")}
        </label>
        <input id={`${prefix}-text`} className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoFocus required />
      </div>
      <div className="row">
        <div className="field" style={{ flex: "1 1 8rem" }}>
          <label htmlFor={`${prefix}-owner`} className="field__label">
            {tr("For")}
          </label>
          <input id={`${prefix}-owner`} className="input input--sm" value={owner} onChange={(e) => setOwner(e.target.value)} maxLength={60} />
        </div>
        <div className="field" style={{ flex: "1 1 9rem" }}>
          <label htmlFor={`${prefix}-due`} className="field__label">
            {tr("Due (optional)")}
          </label>
          <input id={`${prefix}-due`} type="date" className="input input--sm" value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
      </div>
      {change.isError && <Notice tone="error">{errorMessage(change.error)}</Notice>}
      <div className="row">
        <Button type="submit" size="sm" busy={change.isPending} busyLabel={tr("Saving…")}>
          {item ? tr("Save item") : tr("Add item")}
        </Button>
        <button type="button" className="link-button" onClick={onDone}>
          {tr("Cancel")}
        </button>
      </div>
    </form>
  );
}

function SideCard({ meeting: m }: { meeting: Meeting }) {
  const change = useMeetingChange(m.id);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const asker = m.paragraphs.find((p) => p.tone?.label === "directive" && p.speaker)?.speaker ?? m.paragraphs.find((p) => p.speaker)?.speaker;

  async function remove() {
    setDeleting(true);
    try {
      await api(`/meetings/${m.id}`, { method: "DELETE" });
      qc.removeQueries({ queryKey: meetingKeys.one(m.id) });
      await qc.invalidateQueries({ queryKey: ["meetings", "list"] });
      toast(tr("Meeting deleted"));
      navigate("/meetings");
    } catch (err) {
      toast(errorMessage(err), "error");
      setDeleting(false);
    }
  }

  return (
    <section className="card stack-sm" aria-labelledby="reply-title">
      {m.status === "ready" && (
        <>
          <h2 id="reply-title" className="h3">
            {tr("Not sure how to reply?")}
          </h2>
          <div>
            <LinkButton to={`/write?meeting=${m.id}`} icon="write">
              {asker ? tr("Draft a message to {name}", { name: asker }) : tr("Draft a message")}
            </LinkButton>
          </div>
        </>
      )}
      <p className="small muted">
        {m.audioKept ? tr("The audio file is kept.") : tr("The audio file was deleted after processing.")}{" "}
        {m.audioKept && (
          <button type="button" className="link-button" disabled={change.isPending} onClick={() => change.mutate({ path: "/audio", method: "DELETE" })}>
            {tr("Delete the audio")}
          </button>
        )}
      </p>
      <p>
        <button type="button" className="link-button link-button--danger" onClick={() => setConfirm(true)}>
          {tr("Delete this meeting…")}
        </button>
      </p>
      <Dialog
        open={confirm}
        title={tr("Delete this meeting?")}
        onClose={() => setConfirm(false)}
        footer={
          <>
            <Button onClick={() => setConfirm(false)}>{tr("Keep it")}</Button>
            <Button variant="danger" busy={deleting} busyLabel={tr("Deleting…")} onClick={remove}>
              {tr("Delete meeting")}
            </Button>
          </>
        }
      >
        <p>{tr('The notes, transcript and audio for "{title}" will be deleted. Tasks you already added stay in your task list.', { title: m.title })}</p>
      </Dialog>
    </section>
  );
}
