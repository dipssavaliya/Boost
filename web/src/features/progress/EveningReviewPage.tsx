import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { ScheduleDialog } from "../../components/tasks/ScheduleDialog";
import { Button, ErrorState, LinkButton, LoadingState, Notice, PageHeader, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { clock, dayLong, duration, weekdayName } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { useEvening, useProgressAction, type EveningReview, type Feeling } from "../../lib/progress";
import { useTask, useTaskMutations } from "../../lib/tasks";

const FEELINGS: { value: Feeling; label: string }[] = [
  { value: "great", label: "Great" },
  { value: "good", label: "Good" },
  { value: "okay", label: "Okay" },
  { value: "hard", label: "Hard" },
  { value: "very-hard", label: "Very hard" },
];

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card stat">
      <p className="small muted">{label}</p>
      <p className="stat__value">{value}</p>
    </div>
  );
}

function PickDay({ id, today, onClose }: { id: string; today: string; onClose: () => void }) {
  const task = useTask(id);
  return <ScheduleDialog key={id} task={task.data ?? null} today={today} onClose={onClose} />;
}

/** Close the day in about three minutes: what got done, what moves on, and one line for tomorrow. */
export function EveningReviewPage() {
  const t = useT();
  const navigate = useNavigate();
  const toast = useToast();
  const review = useEvening();
  const save = useProgressAction<EveningReview>();
  const { change } = useTaskMutations();
  const [feeling, setFeeling] = useState<Feeling | null>(null);
  const [wentWell, setWentWell] = useState("");
  const [hard, setHard] = useState("");
  const [note, setNote] = useState("");
  const [picking, setPicking] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const r = review.data?.reflection;
    if (r && !loaded) {
      setFeeling(r.feeling);
      setWentWell(r.wentWell ?? "");
      setHard(r.hard ?? "");
      setNote(r.tomorrowNote ?? "");
      setLoaded(true);
    }
  }, [review.data, loaded]);

  useEffect(() => {
    document.title = `${t("Evening review")} · Boost`;
  }, [t]);

  if (review.isLoading) return <LoadingState label={t("Opening your evening review")} />;
  if (review.isError) return <ErrorState error={review.error} onRetry={() => review.refetch()} />;
  const r = review.data!;
  const tomorrowName = weekdayName(r.tomorrow.day);

  async function finish() {
    try {
      await save.mutateAsync({ path: "/evening", method: "PUT", body: { feeling, wentWell, hard, tomorrowNote: note, finish: true } });
      toast(t("Your day is closed. Rest well."));
      navigate("/today");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  // Each answer is kept as it is typed, so nothing is lost if the page closes.
  function keep(body: Record<string, unknown>) {
    save.mutate({ path: "/evening", method: "PUT", body });
  }

  return (
    <div className="stack">
      <PageHeader
        title={t("Evening review")}
        description={`${dayLong(r.day)} · ${t("close the day in about 3 minutes")}`}
        actions={
          <Button variant="primary" busy={save.isPending} busyLabel={t("Saving…")} onClick={finish}>
            {r.reflection.finishedAt ? t("Save and close") : t("Finish my day")}
          </Button>
        }
      />
      <div className="stat-row">
        <Stat label={t("Tasks done")} value={String(r.tasksDone)} />
        <Stat label={t("Focus time")} value={duration(r.focusMinutes) || "0 min"} />
        <Stat label={t("Breaks taken")} value={r.breaksPlanned ? t("{n} of {of}", { n: r.breaksTaken, of: r.breaksPlanned }) : String(r.breaksTaken)} />
      </div>
      <div className="two-col">
        <section className="card stack-sm" aria-labelledby="day-title">
          <h2 id="day-title">{t("Your day")}</h2>
          <p className="eyebrow tone-done">{t("Done · {n}", { n: r.done.length })}</p>
          {r.done.length ? (
            <ul className="bullets">
              {r.done.map((d, i) => (
                <li key={`${d}-${i}`}>{t(d)}</li>
              ))}
            </ul>
          ) : (
            <p className="small muted">{t("Nothing ticked off today, and that's fine. Some days are like that.")}</p>
          )}
          {r.inProgress.length > 0 && (
            <>
              <p className="eyebrow tone-accent">{t("In progress · {n}", { n: r.inProgress.length })}</p>
              <ul className="plain-list stack-sm">
                {r.inProgress.map((x) => (
                  <li key={x.id}>
                    {x.title}
                    {x.steps ? <span className="small muted"> · {t("{done} of {n} steps", { done: x.stepsDone, n: x.steps })}</span> : null}
                  </li>
                ))}
              </ul>
            </>
          )}
          {r.moving.length > 0 && (
            <div className="tone-box tone-box--attention stack-sm">
              <p className="eyebrow tone-attention">{t("Moving to tomorrow · {n}", { n: r.moving.length })}</p>
              <ul className="plain-list stack-sm">
                {r.moving.map((x) => (
                  <li key={x.id} className="moving-row">
                    <span>
                      {x.title}
                      {x.startMinute != null && <span className="small muted"> · {t("today at {time}", { time: clock(x.startMinute) })}</span>}
                      {x.steps > x.stepsDone && x.stepsDone > 0 ? ` (${t("{n} steps left", { n: x.steps - x.stepsDone })})` : ""}
                    </span>
                    <span className="row">
                      <Button size="sm" onClick={() => setPicking(x.id)}>
                        {t("Pick a day")}
                      </Button>
                      {x.stepsDone === 0 && (
                        <Button
                          size="sm"
                          onClick={() =>
                            change.mutate(
                              { id: x.id, status: "letGo" },
                              { onSuccess: () => (toast(t("Let go for now. You can bring it back from Tasks.")), void review.refetch()) },
                            )
                          }
                        >
                          {t("Let it go")}
                        </Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="small">{t("These move by themselves. Nothing is marked late.")}</p>
            </div>
          )}
        </section>

        <section className="card stack-sm" aria-labelledby="reflect-title">
          <h2 id="reflect-title" className="section-line">
            {t("A short reflection")} <span className="small muted section-line__note">· {t("optional")}</span>
          </h2>
          <fieldset className="fieldset">
            <legend className="field__label">{t("How did today go?")}</legend>
            <div className="row chip-row">
              {FEELINGS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  className="toggle-chip"
                  aria-pressed={feeling === f.value}
                  onClick={() => {
                    const next = feeling === f.value ? null : f.value;
                    setFeeling(next);
                    keep({ feeling: next });
                  }}
                >
                  {t(f.label)}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="field">
            <label className="field__label" htmlFor="ev-well">
              {t("One thing that went well")}
            </label>
            <input id="ev-well" className="input" value={wentWell} maxLength={500} onChange={(e) => setWentWell(e.target.value)} onBlur={() => keep({ wentWell })} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="ev-hard">
              {t("Anything that was hard?")}
            </label>
            <input id="ev-hard" className="input" value={hard} maxLength={500} placeholder={t("Optional")} onChange={(e) => setHard(e.target.value)} onBlur={() => keep({ hard })} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="ev-note">
              {t("One thing to get ready for tomorrow")}
            </label>
            <input id="ev-note" className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} onBlur={() => keep({ tomorrowNote: note })} />
            <p className="field__hint">{t("You'll see it on Today tomorrow morning.")}</p>
          </div>
          {save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
        </section>

        <section className="card stack-sm" aria-labelledby="tomorrow-title">
          <h2 id="tomorrow-title" className="h3">
            {t("Tomorrow, {day}", { day: tomorrowName })}
          </h2>
          <ul className="bullets">
            {r.tomorrow.events.map((e) => (
              <li key={`${e.start}-${e.title}`}>
                <strong>{clock(e.start)}</strong> {e.title}
                {e.source !== "Boost" ? ` (${e.source.replace(" Calendar", "")})` : ""}
              </li>
            ))}
            <li>
              {r.tomorrow.tasks === 1 ? t("1 task planned") : t("{n} tasks planned", { n: r.tomorrow.tasks })}
              {r.tomorrow.minutes ? `, ${t("about {time}", { time: duration(r.tomorrow.minutes) })}` : ""}
            </li>
          </ul>
          <LinkButton to="/plan?day=tomorrow" style={{ justifySelf: "start" }}>
            {t("Look at tomorrow's plan")}
          </LinkButton>
        </section>

        <section className="card stack-sm" aria-labelledby="share-title">
          <h2 id="share-title" className="h3">
            {t("Want to share your progress?")}
          </h2>
          <p className="small muted">
            {r.hasMentor ? t("Boost can write a short report for {name}. You check it first.", { name: (r.mentorName ?? "").split(" ")[0] }) : t("Boost can write a short report you can copy or send. You check it first.")}
          </p>
          <LinkButton to="/progress#report" style={{ justifySelf: "start" }}>
            {t("Make a progress report")}
          </LinkButton>
          <p className="small">
            {r.streak > 1 ? t("You've opened Boost on {n} days in a row.", { n: r.streak }) : null} {t("Missing a day never takes anything away.")}
          </p>
        </section>
      </div>
      {picking && (
        <PickDay
          id={picking}
          today={r.day}
          onClose={() => {
            setPicking(null);
            void review.refetch();
          }}
        />
      )}
    </div>
  );
}
