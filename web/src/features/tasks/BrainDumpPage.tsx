import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button, Icon, Notice, PageHeader, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { useAssistStatus, type DumpResult, type ReviseResult, type SuggestedTask } from "../../lib/assist";
import { clockFromHHMM, dayShort, duration, fromTimeInput, isPast, todayString } from "../../lib/format";
import { useT, type Translate } from "../../lib/i18n";
import { useLiveText } from "../../lib/liveText";
import { useLists, type Task } from "../../lib/tasks";
import { mmss } from "../../lib/voice";
import { combine, DUMP_CHARS, NOTE_ACCEPT, NotesDrop, NotesPanel, useNoteFiles } from "./NotesFiles";

interface Row extends SuggestedTask {
  key: number;
  keep: boolean;
  fresh: boolean;
  editing?: boolean;
}

/** Lengths offered when changing a task before it is created. */
const LENGTHS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240];

type When = "inbox" | "anytime" | "day";

function whenOf(r: SuggestedTask): When {
  return r.day ? "day" : r.anytime ? "anytime" : "inbox";
}

/** Name, list, length, when and due date of one suggested task, changed before anything is saved. */
function RowDetails({ row, lists, onChange }: { row: Row; lists: { id: string; name: string }[]; onChange: (change: Partial<Row>) => void }) {
  const t = useT();
  const id = `dump-edit-${row.key}`;
  const when = whenOf(row);
  const dueDay = row.deadline ? row.deadline.slice(0, 10) : "";
  const dueTime = row.deadline ? row.deadline.slice(11, 16) : "17:00";
  return (
    <div className="dump-edit stack-sm" id={id}>
      <div className="dump-edit__grid">
        <div className="field">
          <label className="field__label" htmlFor={`${id}-list`}>
            {t("List")}
          </label>
          <select id={`${id}-list`} className="input input--select" value={row.list ?? ""} onChange={(e) => onChange({ list: e.target.value || null })}>
            <option value="">{t("No list")}</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {t(l.name)}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`${id}-minutes`}>
            {t("How long")}
          </label>
          <select id={`${id}-minutes`} className="input input--select" value={row.minutes ?? ""} onChange={(e) => onChange({ minutes: e.target.value ? Number(e.target.value) : null })}>
            <option value="">{t("Not set")}</option>
            {[...new Set([...LENGTHS, ...(row.minutes ? [row.minutes] : [])])]
              .sort((a, b) => a - b)
              .map((m) => (
                <option key={m} value={m}>
                  {duration(m)}
                </option>
              ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`${id}-when`}>
            {t("When")}
          </label>
          <select
            id={`${id}-when`}
            className="input input--select"
            value={when}
            onChange={(e) => {
              const next = e.target.value as When;
              if (next === "inbox") onChange({ day: null, time: null, anytime: false });
              else if (next === "anytime") onChange({ day: null, time: null, anytime: true });
              else onChange({ day: row.day ?? todayString(), anytime: false });
            }}
          >
            <option value="inbox">{t("Inbox (decide later)")}</option>
            <option value="anytime">{t("Anytime")}</option>
            <option value="day">{t("On a day")}</option>
          </select>
        </div>
        {when === "day" && (
          <div className="field">
            <label className="field__label" htmlFor={`${id}-day`}>
              {t("Day")}
            </label>
            <input id={`${id}-day`} type="date" className="input" min={todayString()} value={row.day ?? ""} onChange={(e) => onChange({ day: e.target.value || todayString() })} />
          </div>
        )}
        {when === "day" && (
          <div className="field">
            <label className="field__label" htmlFor={`${id}-time`}>
              {t("Time")} <span className="field__optional">({t("optional")})</span>
            </label>
            <input id={`${id}-time`} type="time" step={300} className="input" value={row.time ?? ""} onChange={(e) => onChange({ time: e.target.value || null })} aria-describedby={`${id}-time-hint`} />
            <p id={`${id}-time-hint`} className="field__hint">
              {t("Set a time for appointments. Without one, Boost finds a free slot that day.")}
            </p>
          </div>
        )}
        <div className="field">
          <label className="field__label" htmlFor={`${id}-due`}>
            {t("Due date")} <span className="field__optional">({t("optional")})</span>
          </label>
          <input id={`${id}-due`} type="date" className="input" value={dueDay} onChange={(e) => onChange({ deadline: e.target.value ? `${e.target.value}T${dueTime}` : null })} />
        </div>
      </div>
    </div>
  );
}

interface ChatLine {
  from: "me" | "boost";
  text: string;
}

type Tab = "type" | "speak" | "photo";

let nextKey = 1;

/** After a change by chatting, tasks that were there before keep their tick; new ones are marked "New". */
function toRows(tasks: SuggestedTask[], before: Row[] | null): Row[] {
  const old = new Map((before ?? []).map((r) => [r.title.trim().toLowerCase(), r]));
  return tasks.map((t) => {
    const was = old.get(t.title.trim().toLowerCase());
    return { ...t, key: nextKey++, keep: was ? was.keep : !t.duplicateOf, fresh: before !== null && !was };
  });
}

function whenLabel(t: Translate, s: SuggestedTask): string {
  if (s.day) return s.time ? `${dayShort(s.day)} · ${clockFromHHMM(s.time)}` : dayShort(s.day);
  if (s.deadline) return t("Due {day}", { day: dayShort(s.deadline.slice(0, 10)).split(",")[0] });
  return s.anytime ? t("Anytime") : t("Inbox");
}

export function BrainDumpPage() {
  const t = useT();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.get("speak") ? "speak" : "type");
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [pastProblem, setPastProblem] = useState<string | null>(null);
  const [madeBy, setMadeBy] = useState<"ai" | "rules">("rules");
  const [revised, setRevised] = useState(false);
  const [heard, setHeard] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const status = useAssistStatus();
  const notes = useNoteFiles(status.data ? status.data.aiOn : null);
  const everything = combine(notes.items, text);
  const tooLong = everything.length > DUMP_CHARS;
  const lists = useLists();
  const toast = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const turn = useMutation({
    mutationFn: (words: string) => api<DumpResult>("/assist/brain-dump", { method: "POST", body: { text: words } }),
    onSuccess: (res) => {
      setRows(toRows(res.tasks, null));
      setMadeBy(res.madeBy);
      setRevised(false);
    },
  });

  const live = useLiveText({
    onFinal: (words) => {
      if (!words.trim()) {
        toast(t("Boost didn't hear any words. Try again a little closer to the microphone."), "error");
        return;
      }
      const all = text.trim() ? `${text.trim()}\n${words}` : words;
      setText(all);
      setHeard(true);
      turn.mutate(combine(notes.items, all));
    },
  });

  const save = useMutation({
    mutationFn: (tasks: SuggestedTask[]) => api<Task[]>("/assist/brain-dump/save", { method: "POST", body: { tasks } }),
    onSuccess: async (created) => {
      await qc.invalidateQueries({ queryKey: ["tasks"] });
      toast(created.length === 1 ? t("1 task created") : t("{n} tasks created", { n: created.length }));
      navigate("/tasks?view=inbox");
    },
  });

  const kept = (rows ?? []).filter((r) => r.keep && r.title.trim());

  function submit(e: FormEvent) {
    e.preventDefault();
    if (everything.trim() && !tooLong) turn.mutate(everything);
  }

  function addFiles(files: File[]) {
    if (!files.length) return;
    setTab("photo");
    void notes.add(files);
  }

  function update(key: number, change: Partial<Row>) {
    setRows((rs) => (rs ?? []).map((r) => (r.key === key ? { ...r, ...change } : r)));
  }

  function goType(words?: string) {
    if (words != null) setText(words);
    setTab("type");
    window.setTimeout(() => textRef.current?.focus(), 0);
  }

  const recording = live.state === "recording";

  return (
    <div className="stack">
      <Link to="/tasks" className="small">
        ← {t("Tasks")}
      </Link>
      <PageHeader
        title={t("Brain dump")}
        description={t("Get it out of your head. Boost turns it into tasks you check before anything is saved.")}
        actions={
          <Button
            variant="primary"
            disabled={!kept.length}
            busy={save.isPending}
            busyLabel={t("Creating…")}
            onClick={() => {
              // A day or time that has already gone by: open that task so it can be changed.
              const late = kept.find((r) => r.day && (r.day < todayString() || (r.time && isPast(r.day, fromTimeInput(r.time) ?? 0))));
              if (late) {
                setPastProblem(
                  late.day! < todayString()
                    ? t('The day for "{title}" has already passed. Pick today or a later day.', { title: late.title.trim() })
                    : t('The time for "{title}" has already passed. Pick a later time.', { title: late.title.trim() }),
                );
                update(late.key, { editing: true });
                return;
              }
              setPastProblem(null);
              save.mutate(kept.map(({ title, list, minutes, day, time, deadline, anytime, note }) => ({ title: title.trim(), list, minutes, day, time: day ? time : null, deadline, anytime, note })));
            }}
          >
            {kept.length === 0 ? t("Create tasks") : kept.length === 1 ? t("Create 1 task") : t("Create {n} tasks", { n: kept.length })}
          </Button>
        }
      />
      {pastProblem && <Notice tone="error">{pastProblem}</Notice>}
      {save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      <div className="dump-layout">
        <section className="card stack" aria-labelledby="dump-step-1">
          <h2 id="dump-step-1">{t("1. What's on your mind?")}</h2>
          <div className="seg" role="group" aria-label={t("How to add")}>
            {(
              [
                ["type", t("Type")],
                ["speak", t("Speak")],
                ["photo", t("Photos and PDFs")],
              ] as const
            ).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={tab === value} disabled={recording && value !== "speak"} onClick={() => setTab(value)}>
                {label}
              </button>
            ))}
          </div>

          {tab === "type" && (
            <form className="stack" onSubmit={submit}>
              <div className="field">
                <label htmlFor="dump-text" className="field__label">
                  {t("Write it any way you like")}
                </label>
                {heard && (
                  <p className="field__hint" id="dump-heard">
                    {t("This is what Boost heard. Fix any words, then press Turn into tasks.")}
                  </p>
                )}
                <textarea
                  ref={textRef}
                  id="dump-text"
                  className="input input--area dump-text"
                  rows={9}
                  value={text}
                  maxLength={8000}
                  aria-describedby={heard ? "dump-heard" : undefined}
                  placeholder={t("For example: answer the client about the new date, ask Priya about staging access, expense form by Friday, dentist sometime")}
                  onChange={(e) => setText(e.target.value)}
                />
              </div>
              {notes.items.length > 0 && (
                <p className="small">
                  {notes.items.length === 1 ? t("The words from your file are included too.") : t("The words from your {n} files are included too.", { n: notes.items.length })}{" "}
                  <button type="button" className="link-button strong" onClick={() => setTab("photo")}>
                    {t("See them")}
                  </button>
                </p>
              )}
              {tooLong && <Notice tone="attention">{t("That's more than Boost can turn into tasks at once. Remove a file or shorten the text, then do the rest in a second go.")}</Notice>}
              {turn.isError && <Notice tone="error">{errorMessage(turn.error)}</Notice>}
              <div className="row">
                <Button type="submit" className="btn--accent-outline" disabled={!everything.trim() || tooLong || notes.reading} busy={turn.isPending} busyLabel={t("Thinking…")}>
                  {rows ? t("Turn into tasks again") : t("Turn into tasks")}
                </Button>
                <Button icon="mic" onClick={() => setTab("speak")}>
                  {t("Speak instead")}
                </Button>
              </div>
              {!notes.full && (
                <NotesDrop
                  over={dropOver}
                  setOver={setDropOver}
                  onPick={() => photoInput.current?.click()}
                  onFiles={addFiles}
                  label={t("Or drop photos or PDFs of your notes here, up to 5 at once. Boost reads the words, and the files are deleted straight after.")}
                />
              )}
              <input
                ref={photoInput}
                type="file"
                multiple
                accept={NOTE_ACCEPT}
                className="visually-hidden"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  addFiles(files);
                }}
              />
            </form>
          )}

          {tab === "speak" && (
            <div className="stack speak-panel">
              {recording ? (
                <>
                  <div className="listen">
                    <button type="button" className="listen__button is-on" onClick={live.stop} aria-label={t("Stop and turn into tasks")}>
                      <Icon name="mic" size={28} />
                    </button>
                    <div role="status">
                      <p className="strong">{t("Listening… {time}", { time: mmss(live.seconds) })}</p>
                      <p className="small muted">{t("Tap the button to stop. Pauses are fine.")}</p>
                    </div>
                  </div>
                  <div className="live-words" aria-live="polite">
                    {live.partial ? `${live.partial}…` : <span className="muted">{t("Your words will show here as you talk.")}</span>}
                  </div>
                  <div className="row">
                    <Button variant="primary" onClick={live.stop}>
                      {t("Stop and turn into tasks")}
                    </Button>
                    <Button icon="mic" onClick={live.cancel}>
                      {t("Cancel")}
                    </Button>
                  </div>
                </>
              ) : live.finishing ? (
                <p role="status">{t("Writing down what you said…")}</p>
              ) : (
                <>
                  <div className="listen">
                    <button type="button" className="listen__button" onClick={live.start} disabled={live.state === "asking"} aria-label={t("Start speaking")}>
                      <Icon name="mic" size={28} />
                    </button>
                    <div>
                      <p className="strong">{live.state === "asking" ? t("Waiting for the microphone…") : t("Press to start talking")}</p>
                      <p className="small muted">{t("Say everything that's on your mind, in any order.")}</p>
                    </div>
                  </div>
                  {text.trim() && (
                    <button type="button" className="link-button small" onClick={() => goType()}>
                      {t("See and fix what Boost wrote down")}
                    </button>
                  )}
                </>
              )}
              {live.error && <Notice tone="error">{live.error}</Notice>}
              {live.finalError ? (
                <Notice tone="error">
                  <span>{errorMessage(live.finalError)}</span>
                  {live.canRetry && (
                    <span className="row" style={{ marginTop: "var(--space-2)" }}>
                      <Button size="sm" onClick={live.retry}>
                        {t("Try again")}
                      </Button>
                      <Button size="sm" onClick={live.cancel}>
                        {t("Record again")}
                      </Button>
                    </span>
                  )}
                </Notice>
              ) : null}
              {turn.isError && <Notice tone="error">{errorMessage(turn.error)}</Notice>}
              <p className="small muted">{t("Speech becomes text on Boost's own server. The recording is deleted after.")}</p>
            </div>
          )}

          {tab === "photo" && (
            <NotesPanel
              notes={notes}
              typed={text}
              onTyped={setText}
              busy={turn.isPending}
              again={rows !== null}
              error={turn.isError ? errorMessage(turn.error) : null}
              onTurn={() => turn.mutate(everything)}
              onOneBox={() => {
                notes.clear();
                goType(everything);
              }}
            />
          )}
        </section>

        <section className={rows ? "preview stack-sm" : "card card--sunk stack-sm"} aria-labelledby="dump-step-2">
          {rows && (
            <p className="preview__label">
              <Icon name="sparkle" size={16} />
              {revised ? t("Updated just now · not saved yet") : t("Suggested by Boost · not saved yet")}
            </p>
          )}
          <h2 id="dump-step-2">{t("2. Check these tasks")}</h2>
          {!rows ? (
            <p className="muted">{t("Your tasks will show here. Nothing is saved until you press Create tasks.")}</p>
          ) : (
            <>
              <p className="small muted">{t("Untick anything you don't want. Click a name to change it, or press Edit to change its list, length, day or time.")}</p>
              {madeBy === "rules" && <p className="small muted">{t("Made with Boost's simple built-in rules. Turn on the AI helper in Settings for better results.")}</p>}
              {rows.length === 0 && <p>{t("Boost didn't find any tasks in that. Try writing one thing per line.")}</p>}
              <ul className="dump-list">
                {rows.map((r) => (
                  <li key={r.key} className={`dump-row${r.fresh ? " is-new" : ""}${r.keep ? "" : " is-off"}`}>
                    <input type="checkbox" checked={r.keep} onChange={(e) => update(r.key, { keep: e.target.checked })} aria-label={t("Create: {title}", { title: r.title })} />
                    <div className="dump-row__body">
                      <label htmlFor={`dump-${r.key}`} className="visually-hidden">
                        {t("Task name")}
                      </label>
                      <input id={`dump-${r.key}`} className="input input--bare" value={r.title} maxLength={200} onChange={(e) => update(r.key, { title: e.target.value })} />
                      <div className="dump-row__line">
                        {r.duplicateOf ? (
                          <p className="small muted">{t("You already have this task, so it is not ticked.")}</p>
                        ) : (
                          <p className="dump-row__meta small">
                            <label htmlFor={`dump-list-${r.key}`} className="visually-hidden">
                              {t("List")}
                            </label>
                            <select
                              id={`dump-list-${r.key}`}
                              className={`bare-select cat-text--${lists.data?.find((l) => l.id === r.list)?.colour ?? "grey"}`}
                              value={r.list ?? ""}
                              onChange={(e) => update(r.key, { list: e.target.value || null })}
                            >
                              <option value="">{t("No list")}</option>
                              {lists.data?.map((l) => (
                                <option key={l.id} value={l.id}>
                                  {t(l.name)}
                                </option>
                              ))}
                            </select>
                            {r.minutes ? <span> · {duration(r.minutes)}</span> : null}
                            <span> · {whenLabel(t, r)}</span>
                            {r.fresh && (
                              <span className="strong tone-accent">
                                {" "}
                                · {r.note ? t("New: {why}", { why: r.note }) : t("New")}
                              </span>
                            )}
                          </p>
                        )}
                        <Button
                          size="sm"
                          icon={r.editing ? "check" : "edit"}
                          className="dump-row__edit"
                          aria-expanded={Boolean(r.editing)}
                          aria-controls={r.editing ? `dump-edit-${r.key}` : undefined}
                          aria-label={r.editing ? t("Done changing {title}", { title: r.title }) : t("Edit {title}", { title: r.title })}
                          onClick={() => update(r.key, { editing: !r.editing })}
                        >
                          {r.editing ? t("Done") : t("Edit")}
                        </Button>
                      </div>
                      {r.editing && <RowDetails row={r} lists={lists.data ?? []} onChange={(change) => update(r.key, change)} />}
                    </div>
                  </li>
                ))}
              </ul>
              <ChatPanel
                rows={rows}
                enabled={Boolean(status.data?.aiOn)}
                onChange={(next) => {
                  setRows((before) => toRows(next, before));
                  setRevised(true);
                }}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function ChatPanel({ rows, enabled, onChange }: { rows: Row[]; enabled: boolean; onChange: (tasks: SuggestedTask[]) => void }) {
  const t = useT();
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [message, setMessage] = useState("");
  const ask = useMutation({
    mutationFn: (instruction: string) =>
      api<ReviseResult>("/assist/brain-dump/revise", {
        method: "POST",
        body: { tasks: rows.map(({ title, list, minutes, day, time, deadline, anytime }) => ({ title, list, minutes, day, time, deadline, anytime })), instruction },
      }),
    onSuccess: (res) => {
      onChange(res.tasks);
      setLines((l) => [...l, { from: "boost", text: res.reply }]);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const text = message.trim();
    if (!text) return;
    setLines((l) => [...l, { from: "me", text }]);
    setMessage("");
    ask.mutate(text);
  }

  return (
    <div className="chat card--sunk">
      <p className="strong small">{t("Change it by chatting")}</p>
      {!enabled ? (
        <p className="small muted">
          {t("This needs the AI helper. You can turn it on in")} <Link to="/settings/privacy#ai">{t("Settings")}</Link>. {t("You can still edit, untick or rename tasks above.")}
        </p>
      ) : (
        <>
          {lines.length > 0 && (
            <ol className="chat__lines" aria-live="polite">
              {lines.map((l, i) => (
                <li key={i} className={`bubble bubble--${l.from}`}>
                  <span className="visually-hidden">{l.from === "me" ? t("You:") : t("Boost:")} </span>
                  {l.text}
                </li>
              ))}
            </ol>
          )}
          {ask.isPending && <p className="small muted">{t("Boost is changing the list…")}</p>}
          {ask.isError && <Notice tone="error">{errorMessage(ask.error)}</Notice>}
          <form className="chat__form" onSubmit={submit}>
            <label htmlFor="dump-chat" className="visually-hidden">
              {t("Ask Boost to change something")}
            </label>
            <input id="dump-chat" className="input" placeholder={t("Ask Boost to change something")} value={message} maxLength={500} onChange={(e) => setMessage(e.target.value)} />
            <Button type="submit" disabled={!message.trim() || ask.isPending}>
              {t("Send")}
            </Button>
          </form>
        </>
      )}
    </div>
  );
}
