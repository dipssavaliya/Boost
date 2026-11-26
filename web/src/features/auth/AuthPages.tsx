import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { FirebaseError } from "firebase/app";
import { confirmPasswordReset, verifyPasswordResetCode } from "firebase/auth";
import { Link, useNavigate, useSearchParams } from "react-router";
import { BrandMark } from "../../components/layout/AppShell";
import { Button, ChoiceGroup, Icon, IconButton, Notice, TextField } from "../../components/ui";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import { signInMessage, useSession } from "../../lib/session";
import { auth, latestTestResetCode, usingEmulators } from "../../lib/firebase";
import type { Language, Role } from "../../lib/types";
import { ComfortControls } from "../settings/ComfortControls";

/** English / Français, before signing in. */
export function LanguageSwitch() {
  const { preferences, update } = usePreferences();
  const options: { value: Language; label: string }[] = [
    { value: "en", label: "English" },
    { value: "fr", label: "Français" },
  ];
  return (
    <div className="seg" role="group" aria-label="Language / Langue">
      {options.map((o) => (
        <button key={o.value} type="button" lang={o.value} aria-pressed={preferences.language === o.value} onClick={() => update({ language: o.value })}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** "Text size and contrast" before signing in: opens a small panel. Close, Done, Escape or a click
 * outside closes it, and focus goes back to the button. */
function ComfortPopover() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  function close() {
    setOpen(false);
    button.current?.focus();
  }

  return (
    <div className="menu" ref={wrap}>
      <button ref={button} type="button" className="btn btn--secondary" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
        <Icon name="textSize" size={20} />
        <span>{t("Text size and contrast")}</span>
      </button>
      {open && (
        <div id={panelId} className="comfort-pop" role="dialog" aria-labelledby={`${panelId}-title`}>
          <div className="comfort-pop__head">
            <p id={`${panelId}-title`} className="comfort-pop__title">
              {t("Text size and contrast")}
            </p>
            <IconButton icon="close" label={t("Close")} onClick={close} />
          </div>
          <ComfortControls variant="signin" />
          <Button variant="primary" className="btn--block" onClick={close}>
            {t("Done")}
          </Button>
        </div>
      )}
    </div>
  );
}

function PublicTop() {
  return (
    <div className="public__top">
      <div className="brand">
        <BrandMark />
        <span className="brand__text">
          <span className="brand__name">Boost</span>
        </span>
      </div>
      <div className="row">
        <ComfortPopover />
        <LanguageSwitch />
      </div>
    </div>
  );
}

function Intro() {
  const t = useT();
  return (
    <section className="auth__intro" aria-labelledby="intro-title">
      <h1 id="intro-title">{t("Work at your own pace, with less guessing.")}</h1>
      <ul className="auth__points">
        <li>
          <Icon name="check" />
          <span>{t("Plan your day and see how long each thing takes.")}</span>
        </li>
        <li>
          <Icon name="check" />
          <span>{t("Turn meetings into clear notes and next steps.")}</span>
        </li>
        <li>
          <Icon name="check" />
          <span>{t("Keep your check-ins and notes private. You decide what to share.")}</span>
        </li>
      </ul>
    </section>
  );
}

function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="public">
      <PublicTop />
      <main id="main" className="auth">
        <Intro />
        <section className="auth__card" aria-labelledby="page-title">
          {children}
        </section>
      </main>
    </div>
  );
}

function PasswordInput({ id, value, onChange, autoComplete, describedBy }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; describedBy?: string }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  return (
    <div className="password-row">
      <input
        id={id}
        className="input"
        type={shown ? "text" : "password"}
        value={value}
        autoComplete={autoComplete}
        aria-describedby={describedBy}
        required
        onChange={(e) => onChange(e.target.value)}
      />
      <Button onClick={() => setShown((s) => !s)} aria-pressed={shown} aria-controls={id}>
        {shown ? t("Hide") : t("Show")}
      </Button>
    </div>
  );
}

/** On Create an account, mentorCode is given (even empty) when the new account is for a mentor. */
function GoogleButton({ mentorCode }: { mentorCode?: string }) {
  const t = useT();
  const { signInWithGoogle } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack-sm">
      <Button
        className="btn--block"
        busy={busy}
        busyLabel={t("Opening Google…")}
        onClick={async () => {
          setError(null);
          setBusy(true);
          try {
            await signInWithGoogle(mentorCode);
          } catch (err) {
            // The exact reason helps whoever runs Boost (Firebase settings); the person sees plain words.
            if (err instanceof FirebaseError) console.warn("Google sign-in:", err.code);
            setError(signInMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("Continue with Google")}
      </Button>
      {error && <Notice tone="error">{t(error)}</Notice>}
      {usingEmulators && <p className="small muted">{t('Local test mode: a test Google window opens. Press "Add new account", then "Auto-generate user information", then "Sign in with Google.com".')}</p>}
    </div>
  );
}

/** Two-step sign-in: the 6-digit code from the authenticator app. */
function SecondStep() {
  const t = useT();
  const { finishSecondStep, cancelSecondStep } = useSession();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await finishSecondStep(code);
    } catch (err) {
      setError(signInMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <h2 id="page-title" tabIndex={-1}>
        {t("One more step")}
      </h2>
      <p>{t("Open your authenticator app and type the 6-digit code for Boost.")}</p>
      {error && <Notice tone="error">{t(error)}</Notice>}
      <TextField label={t("Code")} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={7} autoFocus required />
      <Button type="submit" variant="primary" className="btn--block" busy={busy} busyLabel={t("Checking…")}>
        {t("Sign in")}
      </Button>
      <button type="button" className="link-button" onClick={cancelSecondStep}>
        {t("Use a different account")}
      </button>
    </form>
  );
}

export function SignInPage() {
  const t = useT();
  const { signIn, secondStep, signOutReason } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordId = useId();

  useEffect(() => {
    document.title = `${t("Sign in")} · Boost`;
  }, [t]);

  useEffect(() => {
    if (secondStep) setBusy(false);
  }, [secondStep]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(signInMessage(err));
      setBusy(false);
    }
  }

  if (secondStep) {
    return (
      <Layout>
        <SecondStep />
      </Layout>
    );
  }

  return (
    <Layout>
      <h2 id="page-title" tabIndex={-1}>
        {t("Sign in")}
      </h2>
      <form className="stack" onSubmit={submit} noValidate style={{ marginTop: "var(--space-4)" }}>
        {signOutReason && !error && <Notice tone="info">{t(signOutReason)}</Notice>}
        {error && <Notice tone="error">{t(error)}</Notice>}
        <TextField label={t("Email")} type="email" autoComplete="email" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <div className="field">
          <div className="label-row">
            <label className="field__label" htmlFor={passwordId}>
              {t("Password")}
            </label>
            <Link to="/reset-password" className="small strong">
              {t("Forgot password?")}
            </Link>
          </div>
          <PasswordInput id={passwordId} value={password} onChange={setPassword} autoComplete="current-password" />
        </div>
        <Button type="submit" variant="primary" className="btn--block" busy={busy} busyLabel={t("Signing in…")}>
          {t("Sign in")}
        </Button>
      </form>
      <div className="auth__divider">{t("or")}</div>
      <GoogleButton />
      <p className="auth__switch">
        {t("New to Boost?")} <Link to="/create-account">{t("Create an account")}</Link>
      </p>
      <p className="info-box small">{t("Forgot your password? We will email you a link. It works for 60 minutes.")}</p>
      {usingEmulators && <p className="small muted">{t("Local test mode: accounts are kept on this computer only.")}</p>}
    </Layout>
  );
}

export function CreateAccountPage() {
  const t = useT();
  const { signUp } = useSession();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("student");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordId = useId();
  const mentorCode = role === "mentor" ? code : undefined;

  useEffect(() => {
    document.title = `${t("Create an account")} · Boost`;
  }, [t]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError(t("Please enter your name. It's only shown to you, and to a mentor if you choose to connect one."));
    if (password.length < 8) return setError(t("Please use a password with at least 8 characters."));
    setBusy(true);
    try {
      await signUp(name, email, password, mentorCode);
      // Interns go on to the welcome steps, mentors to their students.
      navigate("/", { replace: true });
    } catch (err) {
      setError(signInMessage(err));
      setBusy(false);
    }
  }

  return (
    <Layout>
      <h2 id="page-title" tabIndex={-1}>
        {t("Create an account")}
      </h2>
      <form className="stack" onSubmit={submit} noValidate style={{ marginTop: "var(--space-4)" }}>
        {error && <Notice tone="error">{t(error)}</Notice>}
        <TextField label={t("Your name")} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
        <TextField label={t("Email")} type="email" autoComplete="email" placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <div className="field">
          <label className="field__label" htmlFor={passwordId}>
            {t("Password")}
          </label>
          <p className="field__hint" id={`${passwordId}-hint`}>
            {t("At least 8 characters. A short sentence is easy to remember.")}
          </p>
          <PasswordInput id={passwordId} value={password} onChange={setPassword} autoComplete="new-password" describedBy={`${passwordId}-hint`} />
        </div>
        <ChoiceGroup<Role>
          legend={t("I use Boost as")}
          name="role"
          value={role}
          onChange={setRole}
          options={[
            { value: "student", label: t("An intern or student") },
            { value: "mentor", label: t("A mentor or manager") },
          ]}
        />
        {role === "mentor" && (
          <TextField
            label={t("Code")}
            optional
            hint={
              usingEmulators
                ? `${t("The code from your intern or from Sapphire. If an intern invited this email address, you can leave it empty.")} ${t("Local test mode: the code is {code}.", { code: "LOCAL-MENTOR" })}`
                : t("The code from your intern or from Sapphire. If an intern invited this email address, you can leave it empty.")
            }
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
          />
        )}
        <Button type="submit" variant="primary" className="btn--block" busy={busy} busyLabel={t("Creating your account…")}>
          {t("Create my account")}
        </Button>
      </form>
      <div className="auth__divider">{t("or")}</div>
      <GoogleButton mentorCode={mentorCode} />
      <p className="auth__switch">
        {t("Already have an account?")} <Link to="/signin">{t("Sign in")}</Link>
      </p>
    </Layout>
  );
}

/** The page the reset link opens: choose a new password. */
function NewPasswordForm({ code }: { code: string }) {
  const t = useT();
  const passwordId = useId();
  const [email, setEmail] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    verifyPasswordResetCode(auth, code).then(setEmail, () => setBad(true));
  }, [code]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError(t("Please use a password with at least 8 characters."));
    setBusy(true);
    try {
      await confirmPasswordReset(auth, code, password);
      setDone(true);
    } catch (err) {
      setError(signInMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (bad) {
    return (
      <div className="stack" style={{ marginTop: "var(--space-4)" }}>
        <Notice tone="attention" title={t("This link doesn't work any more")}>
          {t("Reset links work once, for 60 minutes. Please ask for a new one.")}
        </Notice>
        <Link to="/reset-password">{t("Email me a new link")}</Link>
      </div>
    );
  }
  if (done) {
    return (
      <div className="stack" style={{ marginTop: "var(--space-4)" }}>
        <Notice tone="success" title={t("Password changed")}>
          {t("You can sign in with your new password now.")}
        </Notice>
        <Link to="/signin">{t("Go to sign in")}</Link>
      </div>
    );
  }
  return (
    <form className="stack" onSubmit={submit} noValidate style={{ marginTop: "var(--space-4)" }}>
      <p>{email ? t("Choose a new password for {email}.", { email }) : t("Checking the link…")}</p>
      {error && <Notice tone="error">{t(error)}</Notice>}
      <div className="field">
        <label className="field__label" htmlFor={passwordId}>
          {t("New password")}
        </label>
        <p className="field__hint" id={`${passwordId}-hint`}>
          {t("At least 8 characters. A short sentence is easy to remember.")}
        </p>
        <PasswordInput id={passwordId} value={password} onChange={setPassword} autoComplete="new-password" describedBy={`${passwordId}-hint`} />
      </div>
      <Button type="submit" variant="primary" className="btn--block" busy={busy} busyLabel={t("Saving…")} disabled={!email}>
        {t("Save my new password")}
      </Button>
      <Link to="/signin">{t("Back to sign in")}</Link>
    </form>
  );
}

export function ResetPasswordPage() {
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const code = params.get("oobCode");
  const { resetPassword } = useSession();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [noLink, setNoLink] = useState(false);

  useEffect(() => {
    document.title = `${t(code ? "Choose a new password" : "Reset your password")} · Boost`;
  }, [t, code]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await resetPassword(email);
      setSent(true);
    } catch (err) {
      const message = signInMessage(err);
      // Don't reveal whether an account exists.
      if (message.startsWith("That email and password")) setSent(true);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  async function openTestLink() {
    setNoLink(false);
    const found = await latestTestResetCode(email).catch(() => null);
    if (found) navigate(`/reset-password?oobCode=${encodeURIComponent(found)}`);
    else setNoLink(true);
  }

  if (code) {
    return (
      <Layout>
        <h2 id="page-title" tabIndex={-1}>
          {t("Choose a new password")}
        </h2>
        <NewPasswordForm code={code} />
      </Layout>
    );
  }

  return (
    <Layout>
      <h2 id="page-title" tabIndex={-1}>
        {t("Reset your password")}
      </h2>
      {sent ? (
        <div className="stack" style={{ marginTop: "var(--space-4)" }}>
          <Notice tone="success" title={t("Check your email")}>
            {t("If there's a Boost account for {email}, we've sent a link to choose a new password. It works for 60 minutes.", { email })}
          </Notice>
          {usingEmulators && (
            <div className="info-box stack-sm">
              <p className="small">{t("Local test mode: no email is sent. Open the link here instead.")}</p>
              <Button size="sm" className="btn--accent-outline" onClick={openTestLink} style={{ justifySelf: "start" }}>
                {t("Open the reset link")}
              </Button>
              {noLink && <p className="small tone-attention">{t("There's no reset link for this email. Check the spelling, or create an account.")}</p>}
            </div>
          )}
          <Link to="/signin">{t("Back to sign in")}</Link>
        </div>
      ) : (
        <form className="stack" onSubmit={submit} noValidate style={{ marginTop: "var(--space-4)" }}>
          <p>{t("We'll email you a link to choose a new password. It works for 60 minutes.")}</p>
          {error && <Notice tone="error">{t(error)}</Notice>}
          <TextField label={t("Email")} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Button type="submit" variant="primary" className="btn--block" busy={busy} busyLabel={t("Sending…")}>
            {t("Email me a link")}
          </Button>
          <Link to="/signin">{t("Back to sign in")}</Link>
        </form>
      )}
    </Layout>
  );
}
