import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button, ErrorState, Icon, LoadingState, Notice } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { QUESTIONS, useCheckin, useWellbeingAction, type Area, type Checkin } from "../../lib/wellbeing";

/** Daily check-in: seven short questions, one at a time. Every answer is saved as you go. */
export function CheckinPage() {
  const t = useT();
  const navigate = useNavigate();
  const saved = useCheckin();
  const save = useWellbeingAction<Checkin>();
  const [index, setIndex] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Partial<Record<Area, number | null>>>({});
  const [notes, setNotes] = useState<Partial<Record<Area, string>>>({});
  const [noteOpen, setNoteOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // Start where they left off.
  useEffect(() => {
    if (saved.isSuccess && index === null) {
      const doc = saved.data;
      setAnswers(doc?.answers ?? {});
      setNotes(Object.fromEntries(Object.entries(doc?.notes ?? {}).filter(([, v]) => v)) as Partial<Record<Area, string>>);
      const first = QUESTIONS.findIndex((q) => !(doc?.answers && q.area in doc.answers));
      setIndex(first === -1 ? 0 : first);
    }
  }, [saved.isSuccess, saved.data, index]);

  useEffect(() => {
    document.title = `${t("Daily check-in")} · Boost`;
  }, [t]);

  if (saved.isLoading || index === null) return <LoadingState label={t("Opening your check-in")} />;
  if (saved.isError) return <ErrorState error={saved.error} onRetry={() => saved.refetch()} />;

  const q = QUESTIONS[index];
  const value = answers[q.area];
  const last = index === QUESTIONS.length - 1;

  async function go(next: number | "done" | "later", answer: number | null | undefined) {
    const area = q.area;
    const body: Record<string, unknown> = {};
    if (answer !== undefined) body.answers = { [area]: answer };
    if (notes[area] !== undefined) body.notes = { [area]: notes[area] || null };
    if (next === "done") body.finished = true;
    try {
      if (Object.keys(body).length) await save.mutateAsync({ path: "/checkin", body });
      if (answer !== undefined) setAnswers((a) => ({ ...a, [area]: answer }));
      if (next === "done") navigate("/wellbeing?checkin=done");
      else if (next === "later") navigate("/wellbeing");
      else {
        setIndex(next);
        setNoteOpen(false);
        window.setTimeout(() => heading.current?.focus(), 0);
      }
    } catch {
      // The error shows below; nothing is lost.
    }
  }

  return (
    <div className="stack">
      <p>
        <Link to="/wellbeing" className="small">
          ← {t("Wellbeing")}
        </Link>
      </p>
      <header className="page-header">
        <div>
          <h1 id="page-title" tabIndex={-1}>
            {t("Daily check-in")}
          </h1>
          <p className="page-header__description">{t("7 short questions · about 2 minutes · only you see the answers")}</p>
        </div>
      </header>
      <div className="checkin-layout">
        <nav className="card checkin-areas" aria-label={t("Areas")}>
          <p className="eyebrow">{t("Areas")}</p>
          <ol>
            {QUESTIONS.map((item, i) => {
              const answered = item.area in answers;
              return (
                <li key={item.area}>
                  <button type="button" className="checkin-area" aria-current={i === index ? "step" : undefined} onClick={() => setIndex(i)}>
                    <span className={`checkin-area__mark${answered ? " is-done" : ""}`} aria-hidden="true">
                      {answered && i !== index ? <Icon name="check" size={16} /> : null}
                    </span>
                    <span>{t(item.name)}</span>
                    {answered && <span className="visually-hidden"> ({t("answered")})</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <section className="card stack checkin-card" aria-labelledby="checkin-q">
          <p className="small muted">{t("Question {n} of {total} · {area}", { n: index + 1, total: QUESTIONS.length, area: t(q.name) })}</p>
          <div className="checkin-progress" aria-hidden="true">
            {QUESTIONS.map((item, i) => (
              <span key={item.area} className={i <= index ? "is-on" : undefined} />
            ))}
          </div>
          <fieldset className="fieldset">
            <legend>
              <h2 id="checkin-q" ref={heading} tabIndex={-1} className="checkin-question">
                {t(q.question)}
              </h2>
            </legend>
            <div className="checkin-options">
              {q.answers.map((label, n) => (
                <label key={label} className={`checkin-option${value === n ? " is-on" : ""}`}>
                  <input type="radio" name={`answer-${q.area}`} checked={value === n} onChange={() => setAnswers((a) => ({ ...a, [q.area]: n }))} />
                  <span>{t(label)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {noteOpen || notes[q.area] ? (
            <div className="field">
              <label className="field__label" htmlFor="checkin-note">
                {t("Private note")}
              </label>
              <textarea
                id="checkin-note"
                className="input input--area"
                rows={3}
                maxLength={1000}
                value={notes[q.area] ?? ""}
                autoFocus={noteOpen}
                onChange={(e) => setNotes((x) => ({ ...x, [q.area]: e.target.value }))}
              />
              <p className="field__hint">{t("Only you can see it. It is stored encrypted.")}</p>
            </div>
          ) : (
            <button type="button" className="link-button strong" style={{ justifySelf: "start" }} onClick={() => setNoteOpen(true)}>
              + {t("Add a private note")}
            </button>
          )}
          {save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
          <div className="checkin-actions">
            <Button disabled={save.isPending} onClick={() => go("later", value === undefined ? undefined : value)}>
              {t("Finish later")}
            </Button>
            <div className="row">
              <button type="button" className="link-button" disabled={save.isPending} onClick={() => go(last ? "done" : index + 1, null)}>
                {t("Skip this one")}
              </button>
              <Button variant="primary" disabled={value === undefined || value === null} busy={save.isPending} busyLabel={t("Saving…")} onClick={() => go(last ? "done" : index + 1, value)}>
                {last ? t("Finish check-in") : t("Next question")}
              </Button>
            </div>
          </div>
        </section>

        <aside className="stack checkin-side">
          <section className="card stack-sm" aria-labelledby="why-title">
            <h2 id="why-title" className="h3">
              {t("Why this question")}
            </h2>
            <p className="small">{t(q.why)}</p>
            <p className="small muted">{t("Questions are based on the AASPIRE Autistic Burnout Measure.")}</p>
          </section>
          <p className="card card--sunk small">{t("This is a self-check to help you notice patterns. It is not a diagnosis or a medical test.")}</p>
        </aside>
      </div>
    </div>
  );
}
