import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Button, Dialog, Notice, PageHeader, TextField, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { currentLocale, currentZone } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { useSession } from "../../lib/session";

interface MentorLink {
  id: string;
  studentId: string;
  mentorName: string;
  mentorEmail: string;
  status: "pending" | "active";
  emailed?: boolean | null;
}

/** Connect a mentor by email or with a code, see who it is, or end the connection. */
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
    <div className="card stack-sm my-mentor">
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
                  {t("Give this code to your mentor. They type it when they create their Boost account, or under Connect a student if they already have one. It works once, until {day}.", {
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

/** My mentor: its own place in the menu, next to Notifications, Ask for help and Settings. */
export function MyMentorPage() {
  const t = useT();
  return (
    <div className="stack">
      <PageHeader title={t("My mentor")} description={t("Connect your mentor so you can share reports with them. They only see what you choose to send.")} />
      <MentorCard />
      <p className="small muted">
        {t("Reports are sent from Progress.")} <Link to="/progress">{t("Open Progress")}</Link>
      </p>
    </div>
  );
}
