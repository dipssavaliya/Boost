import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FirebaseError } from "firebase/app";
import type { TotpSecret } from "firebase/auth";
import QRCode from "qrcode";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button, ChoiceGroup, Notice, TextField, useToast } from "../../components/ui";
import { useRoleLine } from "../../components/layout/AppShell";
import { api, errorMessage } from "../../lib/api";
import {
  changeEmail,
  changePassword,
  checkEmailConfirmed,
  emailConfirmed,
  finishTwoStep,
  hasGoogle,
  hasPassword,
  sendConfirmEmail,
  startTwoStep,
  turnOffTwoStep,
  twoStepOn,
} from "../../lib/accountSecurity";
import { auth, usingEmulators } from "../../lib/firebase";
import { ago } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { signInMessage, useSession } from "../../lib/session";
import type { Device, Profile, Role } from "../../lib/types";
import { SettingsCard } from "./SettingsLayout";
import { zoneLabel } from "./TimeZoneField";

function Row({ title, value, action, children }: { title: string; value: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <li className="setting-row setting-row--stack">
      <div className="setting-row__line">
        <div className="setting-row__text">
          <span className="strong">{title}</span>
          <span className="small muted">{value}</span>
        </div>
        {action}
      </div>
      {children && <div className="setting-row__form">{children}</div>}
    </li>
  );
}

function message(err: unknown): string {
  return err instanceof Error && err.message && !("code" in err) ? err.message : signInMessage(err);
}

function NameForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const { profile, setProfile } = useSession();
  const [name, setName] = useState(profile?.name ?? "");
  const [jobTitle, setJobTitle] = useState(profile?.jobTitle ?? "");
  const [role, setRole] = useState<Role>(profile?.role ?? "student");
  const [mentorCode, setMentorCode] = useState("");
  const needsCode = role === "mentor" && profile?.role !== "mentor";
  const save = useMutation({
    mutationFn: () => api<Profile>("/me", { method: "PATCH", body: { name, jobTitle: jobTitle.trim(), role, ...(needsCode ? { mentorCode: mentorCode.trim() } : {}) } }),
    onSuccess: (p) => {
      setProfile(p);
      onDone();
    },
  });
  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <TextField label={t("Your name")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
      <TextField label={t("Job title")} optional hint={t("For example: Data analyst intern. Shown under your name.")} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} maxLength={60} />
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
      {needsCode && (
        <TextField
          label={t("Mentor code")}
          hint={
            usingEmulators
              ? `${t("Sapphire gives this code to approved mentors and managers.")} ${t("Local test mode: the code is {code}.", { code: "LOCAL-MENTOR" })}`
              : t("Sapphire gives this code to approved mentors and managers.")
          }
          value={mentorCode}
          onChange={(e) => setMentorCode(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          maxLength={64}
          required
        />
      )}
      {save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
      <div className="row">
        <Button type="submit" size="sm" variant="primary" busy={save.isPending} busyLabel={t("Saving…")}>
          {t("Save")}
        </Button>
        <Button size="sm" onClick={onDone}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function EmailForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const send = useMutation({ mutationFn: () => changeEmail(email, password), onSuccess: () => setSentTo(email) });
  if (sentTo) {
    return (
      <Notice tone="success" title={t("Check your new inbox")} action={<Button size="sm" onClick={onDone}>{t("Done")}</Button>}>
        {t("We sent a link to {email}. Your email changes when you open it.", { email: sentTo })}
      </Notice>
    );
  }
  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <TextField label={t("New email")} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
      {hasPassword() && <TextField label={t("Current password")} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />}
      {send.isError && <Notice tone="error">{message(send.error)}</Notice>}
      <div className="row">
        <Button type="submit" size="sm" variant="primary" busy={send.isPending} busyLabel={t("Sending…")}>
          {t("Send the link")}
        </Button>
        <Button size="sm" onClick={onDone}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const { refreshProfile } = useSession();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const save = useMutation({
    mutationFn: () => changePassword(current, next),
    onSuccess: async () => {
      await refreshProfile();
      toast(t("Password changed"));
      onDone();
    },
  });
  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <TextField label={t("Current password")} type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
      <TextField label={t("New password")} hint={t("At least 8 characters.")} type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" minLength={8} required />
      {save.isError && <Notice tone="error">{message(save.error)}</Notice>}
      <div className="row">
        <Button type="submit" size="sm" variant="primary" busy={save.isPending} busyLabel={t("Saving…")}>
          {t("Change password")}
        </Button>
        <Button size="sm" onClick={onDone}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Two-step errors in plain words. "Not turned on" means the Firebase project doesn't allow authenticator apps yet. */
function twoStepMessage(err: unknown): string {
  const code = err instanceof FirebaseError ? err.code : "";
  if (code === "auth/operation-not-allowed" || code === "auth/admin-restricted-operation" || (err instanceof Error && /totp/i.test(err.message) && code !== "auth/invalid-verification-code")) {
    return "Two-step sign-in isn't turned on for this Boost server yet. Please ask the person who runs Boost.";
  }
  return message(err);
}

/** Before two-step sign-in: the email address has to be confirmed. */
function ConfirmEmailFirst({ onConfirmed, onDone }: { onConfirmed: () => void; onDone: () => void }) {
  const t = useT();
  const [sent, setSent] = useState(false);
  const [notYet, setNotYet] = useState(false);
  const send = useMutation({ mutationFn: sendConfirmEmail, onSuccess: () => setSent(true) });
  const check = useMutation({
    mutationFn: checkEmailConfirmed,
    onSuccess: (ok) => (ok ? onConfirmed() : setNotYet(true)),
  });
  return (
    <div className="stack-sm">
      <p className="small">{t("First, confirm your email address. Two-step sign-in needs it, so you can always get back into your account.")}</p>
      {sent && <Notice tone="success">{t("We sent a link to {email}. Open it, then come back here.", { email: auth.currentUser?.email ?? "" })}</Notice>}
      {notYet && <Notice tone="attention">{t("Your email isn't confirmed yet. Open the link in the email first, then try again.")}</Notice>}
      {(send.isError || check.isError) && <Notice tone="error">{message(send.error ?? check.error)}</Notice>}
      <div className="row">
        {sent ? (
          <Button size="sm" variant="primary" busy={check.isPending} busyLabel={t("Checking…")} onClick={() => check.mutate()}>
            {t("I've confirmed it")}
          </Button>
        ) : (
          <Button size="sm" variant="primary" busy={send.isPending} busyLabel={t("Sending…")} onClick={() => send.mutate()}>
            {t("Email me a link")}
          </Button>
        )}
        {sent && (
          <Button size="sm" busy={send.isPending} busyLabel={t("Sending…")} onClick={() => send.mutate()}>
            {t("Send it again")}
          </Button>
        )}
        <Button size="sm" onClick={onDone}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

function TwoStepForm({ on, onDone }: { on: boolean; onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const [confirmed, setConfirmed] = useState(() => emailConfirmed());
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ secret: TotpSecret; link: string; key: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const begin = useMutation({ mutationFn: () => startTwoStep(password), onSuccess: setSetup });
  const finish = useMutation({
    mutationFn: () => finishTwoStep(setup!.secret, code),
    onSuccess: () => {
      toast(t("Two-step sign-in is on"));
      onDone();
    },
  });
  const off = useMutation({
    mutationFn: () => turnOffTwoStep(password),
    onSuccess: () => {
      toast(t("Two-step sign-in is off"));
      onDone();
    },
  });

  useEffect(() => {
    if (setup) void QRCode.toDataURL(setup.link, { margin: 1, width: 200 }).then(setQr);
  }, [setup]);

  if (on) {
    return (
      <form
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          off.mutate();
        }}
      >
        {hasPassword() && <TextField label={t("Current password")} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />}
        {off.isError && <Notice tone="error">{message(off.error)}</Notice>}
        <div className="row">
          <Button type="submit" size="sm" busy={off.isPending} busyLabel={t("Turning off…")}>
            {t("Turn off two-step sign-in")}
          </Button>
          <Button size="sm" onClick={onDone}>
            {t("Cancel")}
          </Button>
        </div>
      </form>
    );
  }

  if (usingEmulators) {
    return (
      <div className="stack-sm">
        <Notice tone="info" title={t("Not in local test mode")}>
          {t("The test sign-in server on this computer can't check authenticator apps, so two-step sign-in can only be tried with the real Boost server.")}
        </Notice>
        <div className="row">
          <Button size="sm" onClick={onDone}>
            {t("Close")}
          </Button>
        </div>
      </div>
    );
  }

  if (!confirmed) return <ConfirmEmailFirst onConfirmed={() => setConfirmed(true)} onDone={onDone} />;

  if (!setup) {
    return (
      <form
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          begin.mutate();
        }}
      >
        <p className="small">{t("You'll need an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator.")}</p>
        {hasPassword() && <TextField label={t("Current password")} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />}
        {begin.isError && <Notice tone="error">{t(twoStepMessage(begin.error))}</Notice>}
        <div className="row">
          <Button type="submit" size="sm" variant="primary" busy={begin.isPending} busyLabel={t("Getting ready…")}>
            {t("Next")}
          </Button>
          <Button size="sm" onClick={onDone}>
            {t("Cancel")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        finish.mutate();
      }}
    >
      <p className="small">{t("1. Scan this with your authenticator app. If you can't scan, type the key instead.")}</p>
      {qr && <img src={qr} alt={t("QR code for your authenticator app")} width={200} height={200} />}
      <p className="small">
        {t("Key:")} <code className="setup-key">{setup.key}</code>
      </p>
      <TextField label={t("2. Type the 6-digit code from the app")} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={7} required />
      {finish.isError && <Notice tone="error">{t(twoStepMessage(finish.error))}</Notice>}
      <div className="row">
        <Button type="submit" size="sm" variant="primary" busy={finish.isPending} busyLabel={t("Checking…")}>
          {t("Turn on")}
        </Button>
        <Button size="sm" onClick={onDone}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}


export function AccountSettings() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const { profile } = useSession();
  const roleLine = useRoleLine(profile);
  const [open, setOpen] = useState<null | "name" | "email" | "password" | "twostep" | "zone">(null);
  const [twoStep, setTwoStep] = useState(() => twoStepOn());
  const devices = useQuery({ queryKey: ["devices"], queryFn: () => api<Device[]>("/me/devices") });
  const signOutOthers = useMutation({
    mutationFn: () => api<Device[]>("/me/devices/sign-out-others", { method: "POST" }),
    onSuccess: (list) => {
      qc.setQueryData(["devices"], list);
      toast(t("Signed out everywhere else. This device stays signed in."));
    },
  });
  if (!profile) return null;
  const user = auth.currentUser;
  const others = (devices.data ?? []).filter((d) => !d.current);
  const deviceLine = (devices.data ?? []).map((d) => (d.current ? t("This computer") : d.label)).join(" · ") || t("This computer");
  const done = () => {
    setOpen(null);
    setTwoStep(twoStepOn());
  };
  const change = (key: NonNullable<typeof open>) => (
    <Button size="sm" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key}>
      {t("Change")}
    </Button>
  );

  return (
    <SettingsCard title={t("Account and security")} id="account">
      <ul className="setting-rows">
        <Row title={t("Name and role")} value={`${profile.name} · ${roleLine.split(" · ")[0]}`} action={change("name")}>
          {open === "name" && <NameForm onDone={done} />}
        </Row>
        <Row title={t("Email")} value={[profile.email, hasGoogle(user) ? t("also signs in with Google") : null].filter(Boolean).join(" · ")} action={change("email")}>
          {open === "email" && <EmailForm onDone={done} />}
        </Row>
        <Row
          title={t("Password")}
          value={hasPassword(user) ? (profile.passwordChangedAt ? t("Changed {when}", { when: ago(profile.passwordChangedAt) }) : t("Set when you created your account")) : t("You sign in with Google")}
          action={hasPassword(user) ? change("password") : undefined}
        >
          {open === "password" && <PasswordForm onDone={done} />}
        </Row>
        <Row
          title={t("Two-step sign-in")}
          value={twoStep ? t("On · asks for a code from your phone") : t("Off · adds a code from your phone")}
          action={
            <Button size="sm" className={twoStep ? undefined : "btn--accent-outline"} onClick={() => setOpen(open === "twostep" ? null : "twostep")} aria-expanded={open === "twostep"}>
              {twoStep ? t("Turn off") : t("Turn on")}
            </Button>
          }
        >
          {open === "twostep" && <TwoStepForm on={twoStep} onDone={done} />}
        </Row>
        <Row
          title={t("Signed in on")}
          value={deviceLine}
          action={
            <Button size="sm" disabled={!others.length} busy={signOutOthers.isPending} busyLabel={t("Signing out…")} onClick={() => signOutOthers.mutate()}>
              {t("Sign out others")}
            </Button>
          }
        />
      </ul>
      <p className="small">
        {t("Time zone: {zone}", { zone: zoneLabel(profile.timeZone) })}{" "}
        <Link to="/settings/language#time-zone">{t("Change")}</Link>
      </p>
    </SettingsCard>
  );
}
