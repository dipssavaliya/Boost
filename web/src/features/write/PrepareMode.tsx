import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Button, Icon, StatusNote, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { writeWithBoost, type WriteResult } from "../../lib/assist";
import { addDays, clockLong, minutesNow, todayString, weekdayName } from "../../lib/format";
import { useT } from "../../lib/i18n";
import type { CalendarData, CalendarEvent } from "../../lib/tasks";
import { ChangeBox, Chips, ChooseOrType, GrowingText, readerName, ResultCard, roleName, useAudiences, VoiceButton, WriteError } from "./parts";
import type { ModeProps } from "./shared";
import { useWriteFiles, WriteFiles } from "./WriteFiles";

const WORRIES = [
  { value: "hard-questions", label: "Hard questions" },
  { value: "going-blank", label: "Going blank" },
  { value: "too-much", label: "Saying too much" },
  { value: "interrupted", label: "Being interrupted" },
];

interface Plan {
  opening: string;
  points: string[];
  questions: { q: string; a: string }[];
  pause: string[];
  firstLine: string | null;
}

interface Upcoming {
  label: string;
  day: string;
  event: CalendarEvent;
}

function planOf(res: WriteResult): Plan {
  return { opening: res.opening ?? "", points: res.points ?? [], questions: res.questions ?? [], pause: res.pause ?? [], firstLine: res.firstLine ?? null };
}

function planText(t: ReturnType<typeof useT>, title: string, p: Plan): string {
  const parts = [title, "", t("Open with:"), p.opening, "", t("My main points:"), ...p.points.map((x, i) => `${i + 1}. ${x}`)];
  if (p.questions.length) parts.push("", t("They might ask:"), ...p.questions.flatMap((q) => [`- "${q.q}"`, `  ${q.a}`]));
  if (p.pause.length) parts.push("", t("If I need a moment:"), ...p.pause.map((x) => `- "${x}"`));
  return parts.join("\n").trim() + "\n";
}

/** Boost plays the other person and asks the questions from the plan. Nothing is saved. */
function Practice({ name, title, plan, onEnd }: { name: string; title: string; plan: Plan; onEnd: (answered: number | null) => void }) {
  const t = useT();
  const [answers, setAnswers] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const step = answers.length; // 0: the opening, then one step per question
  const them = [plan.firstLine || t("Sure, what's on your mind?"), ...plan.questions.map((q) => q.q)];
  const hint = step === 0 ? plan.opening : plan.questions[step - 1]?.a;
  const last = step >= plan.questions.length;

  function next(e: FormEvent) {
    e.preventDefault();
    const said = draft.trim() || hint || "";
    if (last) return onEnd(plan.questions.length);
    setAnswers((a) => [...a, said]);
    setDraft("");
  }

  return (
    <section className="card stack-sm practice" aria-labelledby="practice-title">
      <h2 id="practice-title">{title}</h2>
      <p className="small muted">{t("Answer out loud or type. You can stop any time. Nothing is saved.")}</p>
      <ol className="chat__lines" aria-live="polite">
        {them.slice(0, step + 1).map((line, i) => (
          <li key={i} className="practice__pair">
            <p className="bubble bubble--boost">
              <strong>{name}:</strong> {line}
            </p>
            {answers[i] && (
              <p className="bubble bubble--me">
                <strong>{t("You:")}</strong> {answers[i]}
              </p>
            )}
          </li>
        ))}
      </ol>
      <form className="stack-sm" onSubmit={next}>
        {hint && (
          <p className="info-box small">
            <strong>{t("From your plan:")}</strong> {hint}
          </p>
        )}
        <div className="practice__answer">
          <label htmlFor="practice-answer" className="visually-hidden">
            {t("Your answer")}
          </label>
          <textarea id="practice-answer" className="input input--area" rows={3} value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} placeholder={t("Say it out loud, or type it here")} />
          <VoiceButton onText={(words) => setDraft((cur) => (cur.trim() ? `${cur.trim()} ${words}` : words))} label={t("Say your answer")} />
        </div>
        <div className="row">
          <Button type="submit" variant="primary">
            {last ? t("Finish practice") : t("Next question")}
          </Button>
          <Button onClick={() => onEnd(null)}>{t("End practice")}</Button>
        </div>
      </form>
    </section>
  );
}

/** Prepare to talk: a plan for a conversation, with a practice run. */
export function PrepareMode({ aiOn, onCopyable, start }: ModeProps) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const audiences = useAudiences();
  const [who, setWho] = useState(start?.audience ?? "My manager");
  const files = useWriteFiles(aiOn);
  const [about, setAbout] = useState(start?.goal ?? "");
  const [when, setWhen] = useState("");
  const [worries, setWorries] = useState<string[]>([]);
  const [ownWorry, setOwnWorry] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [status, setStatus] = useState("");
  const [note, setNote] = useState<{ text: string; link?: string } | null>(null);
  const [practising, setPractising] = useState(false);

  const today = todayString();
  const calendar = useQuery({ queryKey: ["tasks", "calendar", today, 14], queryFn: () => api<CalendarData>(`/calendar?start=${today}&days=14`), staleTime: 60_000 });
  const upcoming = useMemo<Upcoming[]>(() => {
    const out: Upcoming[] = [];
    for (const d of calendar.data?.days ?? []) {
      const dayName = d.day === today ? t("Today") : d.day === addDays(today, 1) ? t("Tomorrow") : weekdayName(d.day);
      for (const b of d.blocks) {
        if (b.kind === "event" && b.event && (d.day !== today || b.end > minutesNow())) {
          out.push({ label: t("{day}, {title} at {time}", { day: dayName, title: b.event.title, time: clockLong(b.start) }), day: d.day, event: b.event });
        }
      }
    }
    return out.slice(0, 30);
  }, [calendar.data, t, today]);
  const picked = upcoming.find((u) => u.label === when) ?? null;

  const write = useMutation({
    mutationFn: ({ instruction, fresh }: { instruction?: string; fresh?: boolean }) =>
      writeWithBoost({
        mode: "prepare",
        context: files.context,
        audience: who.trim() || null,
        goal: about.trim() || null,
        when: when.trim() || null,
        worries: [...worries, ...(ownWorry.trim() ? [ownWorry.trim()] : [])],
        text: start?.text ?? null,
        previous: fresh || !plan ? null : planText(t, "", plan),
        instruction: instruction ?? null,
      }),
    onSuccess: (res, { fresh }) => {
      const first = !plan || fresh;
      setPlan(planOf(res));
      setStatus(first ? t("Made by Boost · edit anything") : t("Updated just now · edit anything"));
      setNote(null);
    },
  });

  const reader = readerName(who);
  const role = roleName(who);
  const name = reader ?? (role ? t(role) : t("Them"));
  const practiceTitle = reader
    ? t("Practice: Boost plays {name}", { name: reader })
    : role
      ? t("Practice: Boost plays your {who}", { who: t(role).toLowerCase() })
      : t("Practice: Boost plays the other person");
  const pickedDay = picked ? (picked.day === today ? t("today") : weekdayName(picked.day)) : null;
  const title = picked ? (picked.day === today ? t("Your plan for today") : t("Your plan for {day}", { day: weekdayName(picked.day) })) : t("Your plan");

  useEffect(() => {
    onCopyable("prepare", plan ? { text: planText(t, title, plan), note: t("Copied. Paste it into your notes.") } : null);
  }, [onCopyable, plan, t, title]);

  const attach = useMutation({
    mutationFn: (p: Plan) => {
      const steps = [
        ...(picked?.event.steps ?? []).map((s) => ({ id: s.id, title: s.title, done: s.done })),
        { title: `${t("Open with:")} ${p.opening}`.slice(0, 200), done: false },
        ...p.points.map((x) => ({ title: x.slice(0, 200), done: false })),
      ].slice(0, 20);
      return api(`/events/${picked!.event.id}`, { method: "PATCH", body: { steps } });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      setNote({ text: t("Added to {day}'s meeting as a checklist. It stays in Boost; the invite isn't changed.", { day: pickedDay ?? "" }), link: `/calendar?mode=day&day=${picked!.day}` });
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setPractising(false);
    write.mutate({ fresh: true });
  }

  function change(next: Partial<Plan>) {
    setPlan((p) => (p ? { ...p, ...next } : p));
  }

  return (
    <div className="write-layout">
      <form className="card stack" onSubmit={submit} aria-label={t("About the conversation")}>
        <ChooseOrType id="prep-who" label={t("Who are you talking to?")} options={audiences} value={who} onChange={setWho} placeholder={t("For example: My manager (Sam)")} />
        <div className="field">
          <label htmlFor="prep-about" className="field__label">
            {t("What is it about?")}
          </label>
          <textarea id="prep-about" className="input input--area" rows={4} value={about} maxLength={1000} onChange={(e) => setAbout(e.target.value)} />
          {start?.source && <p className="field__hint">{start.source}</p>}
        </div>
        <ChooseOrType id="prep-when" label={t("When?")} options={upcoming.map((u) => u.label)} value={when} onChange={setWhen} placeholder={t("For example: Thursday at 2:00 pm")} />
        <Chips legend={t("What worries you? (optional)")} options={WORRIES} value={worries} onChange={setWorries} multi own={ownWorry} onOwn={setOwnWorry} ownLabel={t("Or type your own worry")} />
        <WriteFiles files={files} />
        <Button type="submit" variant="primary" className="btn--block" disabled={!aiOn || !about.trim() || files.notes.reading} busy={write.isPending && Boolean(write.variables?.fresh)} busyLabel={t("Making your plan…")}>
          {t("Make my plan")}
        </Button>
      </form>

      <div className="stack">
        {write.isError && <WriteError error={write.error} />}
        {plan && practising ? (
          <Practice
            name={name}
            title={practiceTitle}
            plan={plan}
            onEnd={(answered) => {
              setPractising(false);
              setNote(answered === null ? null : { text: answered === 1 ? t("Practice done. You answered 1 question. Nothing was saved.") : t("Practice done. You answered {n} questions. Nothing was saved.", { n: answered }) });
            }}
          />
        ) : plan ? (
          <ResultCard id="plan-result" title={title} status={status} className="print-area">
            <p className="eyebrow">{t("Open with")}</p>
            <GrowingText label={t("Open with")} value={plan.opening} onChange={(v) => change({ opening: v })} className="plan-edit plan-edit--open" minRows={2} />
            <p className="eyebrow">{t("Your main points")}</p>
            <ol className="plan-points">
              {plan.points.map((p, i) => (
                <li key={i}>
                  <span className="plan-points__n" aria-hidden="true">
                    {i + 1}.
                  </span>
                  <GrowingText label={t("Point {n}", { n: i + 1 })} value={p} onChange={(v) => change({ points: plan.points.map((x, j) => (j === i ? v : x)) })} className="plan-edit" minRows={1} />
                </li>
              ))}
            </ol>
            {plan.questions.length > 0 && (
              <>
                <p className="eyebrow">{t("They might ask")}</p>
                {plan.questions.map((q, i) => (
                  <div key={i} className="plan-question">
                    <p className="strong">"{q.q}"</p>
                    <GrowingText label={t("Your answer to: {q}", { q: q.q })} value={q.a} onChange={(v) => change({ questions: plan.questions.map((x, j) => (j === i ? { ...x, a: v } : x)) })} className="plan-edit" minRows={1} />
                  </div>
                ))}
              </>
            )}
            {plan.pause.length > 0 && (
              <div className="info-box">
                <p className="strong small">{t("If you need a moment")}</p>
                <p className="small">{plan.pause.map((x) => `"${x}"`).join(" · ")}</p>
              </div>
            )}
            <div className="row no-print">
              {picked && (
                <Button variant="primary" busy={attach.isPending} onClick={() => attach.mutate(plan)}>
                  {picked.day === today ? t("Add to today's meeting") : t("Add to {day}'s meeting", { day: weekdayName(picked.day) })}
                </Button>
              )}
              <Button disabled={!plan.questions.length && !plan.opening} onClick={() => (setNote(null), setPractising(true))}>
                {t("Practise with Boost")}
              </Button>
              <Button
                onClick={() => {
                  window.print();
                  setNote({ text: t("Sent to print: one page with your plan.") });
                }}
              >
                {t("Print")}
              </Button>
            </div>
            {note && (
              <div className="no-print">
                <StatusNote>
                  {note.text}{" "}
                  {note.link && (
                    <Link to={note.link} className="strong">
                      {t("See it on the calendar")}
                    </Link>
                  )}
                </StatusNote>
              </div>
            )}
            <div className="no-print">
              <ChangeBox placeholder={t("Tell Boost what to change, e.g. 'add a point about quiet days'")} disabled={!aiOn} busy={write.isPending && Boolean(write.variables?.instruction)} onSend={(instruction) => write.mutate({ instruction })} />
            </div>
            <p className="small muted">
              <Icon name="info" size={16} /> {t("It is fine to read from your notes during the conversation.")}
            </p>
          </ResultCard>
        ) : (
          !write.isPending && <p className="card muted small">{t("Say who you're talking to and what it's about, then press Make my plan. You get an opening line, your main points, likely questions and a practice run.")}</p>
        )}
      </div>
    </div>
  );
}
