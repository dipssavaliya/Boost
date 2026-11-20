import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Button, Dialog, Notice, TextField, useToast } from "../../components/ui";
import { api, downloadFile, errorMessage } from "../../lib/api";
import { useAssistStatus } from "../../lib/assist";
import { currentLocale, currentZone } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import type { Privacy, Profile } from "../../lib/types";
import { SettingsCard } from "./SettingsLayout";
import { useProfileSection } from "./useProfileSection";

interface MentorLink {
  id: string;
  studentId: string;
  mentorName: string;
  mentorEmail: string;
  status: "pending" | "active";
  emailed?: boolean | null;
}

function KeepFor<K extends keyof Privacy>({ field, options, privacy, onChange, label }: { field: K; options: Privacy[K][]; privacy: Privacy; onChange: (p: Privacy) => void; label: string }) {
  const t = useT();
  return (
    <select className="input input--select input--sm keep-select" aria-label={label} value={privacy[field]} onChange={(e) => onChange({ ...privacy, [field]: Number(e.target.value) as Privacy[K] })}>
      {options.map((d) => (
        <option key={d} value={d}>
          {d === 365 ? t("1 year") : t("{n} days", { n: d })}
        </option>
      ))}
    </select>
  );
}

function MentorCard() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const { profile, refreshProfile } = useSession();
  const [email, setEmail] = useState("");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const links = useQuery({ queryKey: ["mentor-links"], queryFn: () => api<MentorLink[]>("/mentor-links") });
  const mine = (links.data ?? []).find((l) => l.studentId === profile?.id);

  const invite = useMutation({
    mutationFn: () => api<MentorLink>("/mentor-links", { method: "POST", body: { email } }),
    onSuccess: async (link) => {
      setEmail("");
      await qc.invalidateQueries({ queryKey: ["mentor-links"] });
      toast(
        link.emailed
          ? t("Invite sent. We emailed {email} a link to accept it.", { email: link.mentorEmail })
          : t("Invite saved, but email isn't set up on this Boost server. Ask them to sign in to Boost with {email} to accept it.", { email: link.mentorEmail }),
      );
    },
  });
  const code = useMutation({ mutationFn: () => api<{ code: string; expiresAt: string }>("/mentor-links/code", { method: "POST" }) });
  const end = useMutation({
    mutationFn: (id: string) => api(`/mentor-links/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setConfirmEnd(false);
      await qc.invalidateQueries({ queryKey: ["mentor-links"] });
      await refreshProfile();
      toast(t("Connection ended. They can't see anything new from you."));
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (email.trim()) invite.mutate();
  }

  return (
    <div className="card card--sunk stack-sm privacy-box" id="mentor">
      {mine ? (
        <>
          <h3 className="h3">{mine.status === "active" ? t("Mentor: {name}", { name: mine.mentorName }) : t("Invite sent to {name}", { name: mine.mentorName })}</h3>
          <p className="small">{mine.status === "active" ? t("Sees only the reports you send.") : t("Waiting for them to accept. They will only see what you send.")}</p>
          <div>
            <Button size="sm" onClick={() => setConfirmEnd(true)}>
              {mine.status === "active" ? t("End connection") : t("Cancel invite")}
            </Button>
          </div>
          <Dialog
            open={confirmEnd}
            title={mine.status === "active" ? t("End the connection with {name}?", { name: mine.mentorName }) : t("Cancel the invite?")}
            onClose={() => setConfirmEnd(false)}
            footer={
              <>
                <Button onClick={() => setConfirmEnd(false)}>{t("Keep it")}</Button>
                <Button variant="primary" busy={end.isPending} busyLabel={t("Ending…")} onClick={() => end.mutate(mine.id)}>
                  {mine.status === "active" ? t("End connection") : t("Cancel invite")}
                </Button>
              </>
            }
          >
            <p>{t("Reports and requests you already sent stay with them. Nothing new is shared. You can connect again later.")}</p>
          </Dialog>
        </>
      ) : (
        <form className="stack-sm" onSubmit={submit}>
          <h3 className="h3">{t("No mentor connected")}</h3>
          <p className="small">{t("Invite your mentor. They only see the reports you choose to send.")}</p>
          <TextField label={t("Mentor's email")} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          {invite.isError && <Notice tone="error">{errorMessage(invite.error)}</Notice>}
          <div>
            <Button size="sm" type="submit" busy={invite.isPending} busyLabel={t("Sending…")}>
              {t("Send invite")}
            </Button>
          </div>
          <div className="stack-sm code-box">
            <p className="small strong">{t("Or share a code")}</p>
            {code.data ? (
              <>
                <p className="share-code" aria-label={code.data.code.split("").join(" ")}>
                  {code.data.code}
                </p>
                <p className="small muted">
                  {t("Give this code to your mentor. They type it in Boost under Connect a student. It works once, until {day}.", {
                    day: new Date(code.data.expiresAt).toLocaleDateString(currentLocale(), { timeZone: currentZone(), month: "short", day: "numeric" }),
                  })}
                </p>
              </>
            ) : (
              <p className="small muted">{t("Handy if your mentor uses a different email for Boost.")}</p>
            )}
            {code.isError && <Notice tone="error">{errorMessage(code.error)}</Notice>}
            <div>
              <Button size="sm" busy={code.isPending} onClick={() => code.mutate()}>
                {code.data ? t("Make a new code") : t("Make a code")}
              </Button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

function AiCard() {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const { profile, setProfile } = useSession();
  const status = useAssistStatus();
  const [asking, setAsking] = useState(false);
  const save = useMutation({
    mutationFn: (on: boolean) => api<Profile>("/me", { method: "PATCH", body: { aiHelper: on } }),
    onSuccess: async (p, on) => {
      setProfile(p);
      setAsking(false);
      await qc.invalidateQueries({ queryKey: ["assist-status"] });
      await qc.invalidateQueries({ queryKey: ["meetings"] });
      toast(on ? t("AI suggestions turned on") : t("AI suggestions turned off. Boost uses its built-in rules."));
    },
  });
  if (!profile) return null;
  const since = profile.aiHelperChangedAt ? new Date(profile.aiHelperChangedAt).toLocaleDateString(currentLocale(), { timeZone: currentZone(), month: "short", day: "numeric" }) : null;
  const available = status.data?.aiAvailable ?? true;
  return (
    <div className="card card--sunk stack-sm privacy-box" id="ai">
      <h3 className="h3">{t("AI and speech")}</h3>
      <p className="small">
        {t("Speech-to-text runs on Boost's own server.")}{" "}
        {profile.aiHelper
          ? since
            ? t("AI suggestions: allowed since {date}.", { date: since })
            : t("AI suggestions: allowed.")
          : available
            ? t("AI suggestions: off. Boost uses its simple built-in rules.")
            : t("AI suggestions aren't set up on this Boost server.")}
      </p>
      {!profile.aiHelper && !available && (
        <p className="small muted" id="ai-not-set-up">
          {t("To offer them, the person who runs Boost adds a Gemini key to the server and starts Boost again. Until then, Boost uses its built-in rules.")}
        </p>
      )}
      <div>
        {profile.aiHelper ? (
          <Button size="sm" busy={save.isPending} busyLabel={t("Turning off…")} onClick={() => save.mutate(false)}>
            {t("Turn off AI suggestions")}
          </Button>
        ) : (
          <Button size="sm" disabled={!available} aria-describedby={available ? undefined : "ai-not-set-up"} onClick={() => setAsking(true)}>
            {t("Turn on AI suggestions")}
          </Button>
        )}
      </div>
      <Dialog
        open={asking}
        title={t("Turn on AI suggestions?")}
        onClose={() => setAsking(false)}
        footer={
          <>
            <Button onClick={() => setAsking(false)}>{t("Not now")}</Button>
            <Button variant="primary" busy={save.isPending} busyLabel={t("Turning on…")} onClick={() => save.mutate(true)}>
              {t("Turn on")}
            </Button>
          </>
        }
      >
        <div className="stack-sm">
          <p>{t("When you use a helper feature, Boost sends the text for that request to Google Gemini and shows you the answer as a suggestion. Nothing is saved until you choose. Recordings are never sent.")}</p>
          <Notice tone="attention" title={t("This is a test version")}>
            {t("It uses Google's free AI service, which may keep what is sent to improve Google's products. Please use test data only: no real names, client details or private information.")}
          </Notice>
          <p className="small muted">{t("You can turn it off here at any time.")}</p>
          {save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
        </div>
      </Dialog>
    </div>
  );
}

export function PrivacySettings() {
  const t = useT();
  const navigate = useNavigate();
  const toast = useToast();
  const { signOut } = useSession();
  const { value, save, error } = useProfileSection("privacy", "/me/privacy");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmWellbeing, setConfirmWellbeing] = useState(false);
  const qc = useQueryClient();
  const clearWellbeing = useMutation({
    mutationFn: () => api("/wellbeing", { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["wellbeing"] });
      setConfirmWellbeing(false);
      toast(t("All wellbeing data is deleted."));
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });
  if (!value) return null;
  const privacy = value as Privacy;

  async function download() {
    try {
      await downloadFile("/me/export", "boost-my-data.json");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function deleteAccount() {
    setDeleting(true);
    try {
      await api("/me", { method: "DELETE" });
      await signOut();
      navigate("/signin", { replace: true });
    } catch (err) {
      toast(errorMessage(err), "error");
      setDeleting(false);
    }
  }

  const rows: { what: string; who: string; kept: React.ReactNode }[] = [
    { what: "Tasks, plans and calendar", who: "Only you", kept: t("Until you delete them") },
    {
      what: "Check-ins, mood and masking",
      who: "Only you",
      kept: <KeepFor field="checkinsDays" options={[30, 90, 180, 365]} privacy={privacy} onChange={save} label={t("Keep check-ins, mood and masking for")} />,
    },
    {
      what: "Meeting transcripts",
      who: "Only you",
      kept: <KeepFor field="transcriptsDays" options={[7, 30, 90, 365]} privacy={privacy} onChange={save} label={t("Keep meeting transcripts for")} />,
    },
    { what: "Meeting audio", who: "Nobody", kept: t("Deleted after notes are made") },
    { what: "Captures", who: "Only you", kept: <KeepFor field="capturesDays" options={[7, 30, 90]} privacy={privacy} onChange={save} label={t("Keep captures for")} /> },
    { what: "Reports you send", who: "You and the person you send them to", kept: t("Until you delete them") },
    { what: "Problems you report to the support team", who: "You and the Boost support team", kept: t("Until you delete your account") },
  ];

  return (
    <SettingsCard title={t("What Boost keeps")} id="privacy">
      <div className="table-wrap">
        <table className="privacy-table">
          <thead>
            <tr>
              <th scope="col">{t("What")}</th>
              <th scope="col">{t("Who can see it")}</th>
              <th scope="col">{t("Kept for")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.what}>
                <th scope="row">{t(r.what)}</th>
                <td>{t(r.who)}</td>
                <td>{r.kept}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="grid-2">
        <MentorCard />
        <AiCard />
      </div>
      <div className="row" id="wellbeing">
        <Button onClick={download}>{t("Download my data")}</Button>
        <Button onClick={() => setConfirmWellbeing(true)}>{t("Delete all wellbeing data…")}</Button>
        <button type="button" className="link-button link-button--danger strong" onClick={() => setConfirmDelete(true)}>
          {t("Delete my account…")}
        </button>
      </div>
      <Dialog
        open={confirmDelete}
        title={t("Delete your account?")}
        onClose={() => setConfirmDelete(false)}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>{t("Keep my account")}</Button>
            <Button variant="danger" busy={deleting} busyLabel={t("Deleting…")} onClick={deleteAccount}>
              {t("Delete everything")}
            </Button>
          </>
        }
      >
        <p>{t("Your tasks, plans, notes, meetings, check-ins and files will be deleted. This can't be undone. You can download your data first.")}</p>
      </Dialog>
      <Dialog
        open={confirmWellbeing}
        title={t("Delete all wellbeing data?")}
        onClose={() => setConfirmWellbeing(false)}
        footer={
          <>
            <Button onClick={() => setConfirmWellbeing(false)}>{t("Keep it")}</Button>
            <Button variant="danger" busy={clearWellbeing.isPending} busyLabel={t("Deleting…")} onClick={() => clearWellbeing.mutate()}>
              {t("Delete wellbeing data")}
            </Button>
          </>
        }
      >
        <p>{t("Every check-in, mood, masking day, workplace condition and your lists will be deleted. Tasks and everything else stay. This can't be undone.")}</p>
      </Dialog>
    </SettingsCard>
  );
}
