import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Button, Dialog, Notice } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { secondsLeft, useFocusAction, type FocusState, type FocusTimer } from "../../lib/focus";
import { clock, minutesNow } from "../../lib/format";
import { useT } from "../../lib/i18n";

/** What adding time would run into: the next thing planned today, and how much still fits before it. */
export interface Clash {
  minutes: number;
  title: string;
  start: number;
  end: number;
  /** A meeting from the calendar: it never moves. */
  meeting: boolean;
  /** Adding the time moves the next task by itself (a planned task followed by one that isn't at a set time). */
  movesByItself: boolean;
  fits: number;
}

export function clashFor(state: FocusState, timer: FocusTimer, minutes: number, now = Date.now()): Clash | null {
  const next = state.next;
  if (!next || timer.openEnded) return null;
  const left = Math.max(0, secondsLeft(timer, now)) / 60;
  const at = minutesNow(new Date(now));
  const end = Math.ceil(at + left + minutes);
  if (end <= next.start) return null;
  return {
    minutes,
    title: next.title,
    start: next.start,
    end,
    meeting: next.event,
    movesByItself: !next.event && !next.fixed && Boolean(timer.taskId),
    fits: Math.max(0, Math.floor(next.start - at - left)),
  };
}

/** Adds time; when asked, first moves the next task later so the two don't overlap. */
export function useAddTime() {
  const action = useFocusAction();
  return {
    action,
    add: async (minutes: number, moveNext = false) => {
      if (moveNext) await action.mutateAsync({ kind: "move-next" });
      await action.mutateAsync({ kind: "extend", minutes });
    },
  };
}

/** Longest extra time someone can type in one go. */
const MOST = 240;

/**
 * +5, +15 or any number of minutes, with no limit. When the extra time runs into the next task or
 * meeting, Boost asks first and says what it recommends.
 */
export function AddTime({ state, timer, busy }: { state: FocusState; timer: FocusTimer; busy: boolean }) {
  const t = useT();
  const { action, add } = useAddTime();
  const formId = useId();
  const [clash, setClash] = useState<Clash | null>(null);
  const [asking, setAsking] = useState(false);
  const [custom, setCustom] = useState("30");
  const [problem, setProblem] = useState<string | null>(null);
  const working = busy || action.isPending;

  function request(minutes: number) {
    const found = clashFor(state, timer, minutes);
    if (found) setClash(found);
    else void add(minutes).catch(() => undefined);
  }

  function submitCustom(e: FormEvent) {
    e.preventDefault();
    const minutes = Number(custom);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > MOST) {
      setProblem(t("Type a number of minutes from 1 to {n}.", { n: MOST }));
      return;
    }
    setProblem(null);
    setAsking(false);
    request(minutes);
  }

  return (
    <>
      <Button size="sm" disabled={working} onClick={() => request(5)}>
        {t("+5 min")}
      </Button>
      <Button size="sm" className="focus-actions__wide" disabled={working} onClick={() => request(15)}>
        {t("+15 min")}
      </Button>
      <Button size="sm" disabled={working} onClick={() => (setProblem(null), setAsking(true))}>
        {t("+ Other time")}
      </Button>

      <Dialog
        open={asking}
        title={t("Add time")}
        onClose={() => setAsking(false)}
        footer={
          <>
            <Button onClick={() => setAsking(false)}>{t("Cancel")}</Button>
            <Button type="submit" form={formId} variant="primary">
              {t("Add time")}
            </Button>
          </>
        }
      >
        <form id={formId} className="stack-sm" onSubmit={submitCustom} noValidate>
          <div className="field">
            <label className="field__label" htmlFor={`${formId}-minutes`}>
              {t("How many more minutes?")}
            </label>
            <input
              id={`${formId}-minutes`}
              className="input"
              type="number"
              inputMode="numeric"
              min={1}
              max={MOST}
              step={1}
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              autoFocus
              style={{ maxWidth: "10rem" }}
            />
          </div>
          {problem && <Notice tone="error">{problem}</Notice>}
        </form>
      </Dialog>

      <ClashDialog
        clash={clash}
        busy={working}
        error={action.isError ? errorMessage(action.error) : null}
        onAdd={async (minutes, moveNext) => {
          try {
            await add(minutes, moveNext);
            setClash(null);
          } catch {
            // The message shows in the box.
          }
        }}
        onClose={() => setClash(null)}
      />
    </>
  );
}

/** "This runs into your next task", with what Boost recommends. */
export function ClashDialog({
  clash,
  busy,
  error,
  onAdd,
  onClose,
}: {
  clash: Clash | null;
  busy: boolean;
  error?: string | null;
  onAdd: (minutes: number, moveNext: boolean) => void;
  onClose: () => void;
}) {
  const t = useT();
  if (!clash) return null;
  const ends = t('With {n} more minutes you would finish at {end}. "{title}" starts at {start}.', {
    n: clash.minutes,
    end: clock(clash.end % (24 * 60)),
    title: clash.title,
    start: clock(clash.start),
  });
  let advice: string;
  let buttons: ReactNode;
  if (clash.meeting) {
    advice =
      clash.fits > 0
        ? t("Meetings don't move. Boost recommends adding {n} minutes, so you finish in time.", { n: clash.fits })
        : t("Meetings don't move, and there is no time left before it. Boost recommends finishing now.");
    buttons = (
      <>
        <Button onClick={onClose}>{t("Cancel")}</Button>
        <Button disabled={busy} onClick={() => onAdd(clash.minutes, false)}>
          {t("Add {n} min anyway", { n: clash.minutes })}
        </Button>
        {clash.fits > 0 && (
          <Button variant="primary" disabled={busy} onClick={() => onAdd(clash.fits, false)}>
            {t("Add {n} min", { n: clash.fits })}
          </Button>
        )}
      </>
    );
  } else {
    advice = t('Boost recommends moving "{title}" a little later, so the two don\'t overlap.', { title: clash.title });
    buttons = (
      <>
        <Button onClick={onClose}>{t("Cancel")}</Button>
        {!clash.movesByItself && (
          <Button disabled={busy} onClick={() => onAdd(clash.minutes, false)}>
            {t("Add {n} min anyway", { n: clash.minutes })}
          </Button>
        )}
        <Button variant="primary" disabled={busy} onClick={() => onAdd(clash.minutes, !clash.movesByItself)}>
          {t("Add {n} min and move it later", { n: clash.minutes })}
        </Button>
      </>
    );
  }
  return (
    <Dialog open title={clash.meeting ? t("This runs into your meeting") : t("This runs into your next task")} onClose={onClose} footer={buttons}>
      <p>{ends}</p>
      <p className="strong">{advice}</p>
      {error && <Notice tone="error">{error}</Notice>}
    </Dialog>
  );
}
