import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { BrandMark, STUDENT_PLACES } from "../../components/layout/AppShell";
import { SignOutButton } from "../../components/layout/SignOutButton";
import { Button, Icon, Notice } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { KEY_LABEL } from "../../lib/capture";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import { useSession } from "../../lib/session";
import type { Profile } from "../../lib/types";
import { CalendarsSettings } from "../settings/CalendarsSettings";
import { ComfortControls } from "../settings/ComfortControls";
import { TimeZoneField } from "../settings/TimeZoneField";

const STEPS = ["What Boost does", "Make it comfortable", "Where things are", "Connect a calendar (optional)", "Your privacy"];
const TITLES = ["What Boost does for you", "Make Boost comfortable to look at", "Where things are", "Connect a calendar (optional)", "Your privacy"];

const PLACE_HELP: Record<string, string> = {
  "/today": "Your plan for today, what's happening now, and what's next.",
  "/tasks": "Everything you need to do, in lists. Break big tasks into small steps.",
  "/calendar": "Your week at a glance. Drag tasks to give them a time.",
  "/meetings": "Turn a recording into notes, next steps and tone labels.",
  "/wellbeing": "Optional, private check-ins about your energy.",
  "/support": "Calm Kit, message templates, resources, your files and help with Boost.",
  "/progress": "What you've done, and a report you can choose to share.",
};

/** One line of a welcome list: an icon, a short title, and a sentence under it. Every step uses it. */
function Point({ icon, title, text }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; text: string }) {
  const t = useT();
  return (
    <li>
      <Icon name={icon} />
      <span>
        <strong>{t(title)}</strong>
        <br />
        <span className="muted">{t(text)}</span>
      </span>
    </li>
  );
}

function StepWhat() {
  const t = useT();
  return (
    <div className="stack">
      <p>{t("Boost is a calm helper for your workday. It doesn't judge, and nothing is ever \"overdue\".")}</p>
      <ul className="place-list">
        <Point icon="tasks" title="Plan without stress" text="See how long things take, break big tasks into steps, and let unfinished work move to tomorrow." />
        <Point icon="meetings" title="Understand meetings" text="Turn a recording into notes and next steps, with hints about tone." />
        <Point icon="write" title="Write with less worry" text="Get help drafting or softening a message before you send it." />
        <Point icon="wellbeing" title="Look after your energy" text="Optional check-ins and gentle reminders to drink water or take a break." />
      </ul>
    </div>
  );
}

const PREVIEW_SECONDS = 45 * 60;

/** The preview on step 2: "Start focus" really starts a short demo, so the effect of each setting,
 * Reduce motion included, can be seen before going on. */
function ComfortPreview() {
  const t = useT();
  const { preferences } = usePreferences();
  const [left, setLeft] = useState<number | null>(null);
  const running = left !== null;

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setLeft((s) => (s === null || s <= 0 ? s : s - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const done = left === null ? 0 : (PREVIEW_SECONDS - left) / PREVIEW_SECONDS;
  const clock = left === null ? null : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <aside aria-label={t("Preview")}>
      <p className="eyebrow">{t("Preview")}</p>
      <div className="card stack-sm comfort-preview" style={{ marginTop: "var(--space-2)" }}>
        <span className="now-tag">{t("NOW · {time}", { time: "10:00 – 10:45" })}</span>
        <p className="card__title" style={{ fontSize: "var(--text-xl)" }}>
          {t("Reply to client email")}
        </p>
        <p className="muted">{t("45 min · Feels easy · Step 2 of 4")}</p>
        {running ? (
          <div className="comfort-preview__focus" role="status">
            <div className="comfort-preview__time">
              <span className="comfort-preview__dot" aria-hidden="true" />
              <strong>{clock}</strong> <span className="muted">{t("left")}</span>
            </div>
            <div className="comfort-preview__bar" aria-hidden="true">
              <span style={{ transform: `scaleX(${Math.max(done, 0.02)})` }} />
            </div>
            <button type="button" className="link-button" onClick={() => setLeft(null)}>
              {t("Stop the preview")}
            </button>
          </div>
        ) : (
          <Button variant="primary" onClick={() => setLeft(PREVIEW_SECONDS)} style={{ alignSelf: "start" }}>
            {t("Start focus")}
          </Button>
        )}
      </div>
      <p className="small muted comfort-preview__motion">
        <Icon name={preferences.reduceMotion ? "check" : "sparkle"} size={16} />{" "}
        {preferences.reduceMotion ? t("Reduce motion is on: the timer and buttons change without sliding, fading or pulsing.") : t("Motion is on: the timer slides in and the dot pulses gently.")}
      </p>
    </aside>
  );
}

function StepComfort() {
  return (
    <div className="welcome-comfort">
      <ComfortControls variant="welcome" />
      <ComfortPreview />
    </div>
  );
}

function StepPlaces() {
  const t = useT();
  const { preferences } = usePreferences();
  return (
    <div className="stack">
      <p>{t("The menu on the left never moves, and the names never change. On a small screen it moves to the bottom.")}</p>
      <ul className="place-list">
        {STUDENT_PLACES.map((place) => (
          <Point key={place.to} icon={place.icon} title={place.label} text={PLACE_HELP[place.to]} />
        ))}
        <li>
          <Icon name="capture" />
          <span>
            <strong>
              {t("Capture")} ({t(KEY_LABEL[preferences.captureKey])})
            </strong>
            <br />
            <span className="muted">{t("Save a thought or a screenshot without leaving what you're doing.")}</span>
          </span>
        </li>
      </ul>
      <p className="small muted">{t("After the welcome, a short tour shows you each of these on the real screens.")}</p>
    </div>
  );
}

function StepCalendar() {
  const t = useT();
  return (
    <div className="stack">
      <p>{t("Connect a calendar so your meetings show in your plan. Boost never moves your meetings. You can skip this and do it later in Settings.")}</p>
      <CalendarsSettings back="welcome" />
      <TimeZoneField />
    </div>
  );
}

function StepPrivacy() {
  const t = useT();
  return (
    <div className="stack">
      <p>{t("What you put in Boost belongs to you. Here is who can see it.")}</p>
      <ul className="place-list">
        <Point icon="lock" title="Private by default" text="Your tasks, meetings, notes and check-ins are only for you." />
        <Point icon="user" title="Mentors see only what you send" text="For example a weekly report you choose to share." />
        <Point icon="meetings" title="Recordings stay with Boost" text="Speech is turned into text on Boost's own server, and the audio is deleted afterwards unless you keep it." />
        <Point icon="download" title="You're in control" text="Download or delete your data at any time in Settings." />
      </ul>
    </div>
  );
}

export function WelcomePage() {
  const t = useT();
  const [params] = useSearchParams();
  const replay = params.get("replay") === "1";
  const [step, setStep] = useState(() => (params.get("connection") ? 3 : 0));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { setProfile } = useSession();
  const navigate = useNavigate();
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = `${t("Welcome, step {n} of {total}", { n: step + 1, total: STEPS.length })} · Boost`;
    heading.current?.focus();
  }, [step, t]);

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      setProfile(await api<Profile>("/me/welcome-done", { method: "POST" }));
      navigate(replay ? "/settings" : "/today", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const last = step === STEPS.length - 1;
  return (
    <div className="public">
      <div className="public__top public__top--end">
        <SignOutButton />
      </div>
      <div className="welcome">
        <nav className="welcome__steps" aria-label={t("Welcome steps")}>
          <div className="brand">
            <BrandMark />
            <span className="brand__name">{t("Welcome")}</span>
          </div>
          <p className="muted small" style={{ marginTop: "var(--space-3)" }}>
            {t("About 3 minutes. Skip any step. You can run this again from Settings.")}
          </p>
          <ol>
            {STEPS.map((label, i) => (
              <li key={label} aria-current={i === step ? "step" : undefined} className={i < step ? "is-done" : undefined}>
                <span className="step-dot">{i < step ? <Icon name="check" size={16} strokeWidth={2.5} /> : i + 1}</span>
                <button type="button" className="link-button" onClick={() => setStep(i)}>
                  {t(label)}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <main id="main" className="welcome__body">
          <div className="stack-sm">
            <p className="small muted">{t("Step {n} of {total}", { n: step + 1, total: STEPS.length })}</p>
            <h1 id="page-title" ref={heading} tabIndex={-1}>
              {t(TITLES[step])}
            </h1>
            {step === 1 && <p className="muted">{t("Changes show straight away in the preview. Nothing here is permanent.")}</p>}
          </div>
          {[<StepWhat key="0" />, <StepComfort key="1" />, <StepPlaces key="2" />, <StepCalendar key="3" />, <StepPrivacy key="4" />][step]}
          {error && <Notice tone="error">{error}</Notice>}
          <div className="welcome__nav">
            <Button onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>
              {t("Back")}
            </Button>
            <div className="row">
              {!last && (
                <button type="button" className="link-button strong" onClick={finish} disabled={busy}>
                  {t("Skip the rest")}
                </button>
              )}
              {last ? (
                <Button variant="primary" onClick={finish} busy={busy} busyLabel={t("Opening Today…")}>
                  {replay ? t("Back to Settings") : t("Go to Today")}
                </Button>
              ) : (
                <Button variant="primary" onClick={() => setStep((s) => s + 1)}>
                  {t("Next: {step}", { step: t(STEPS[step + 1]).toLowerCase() })}
                </Button>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
