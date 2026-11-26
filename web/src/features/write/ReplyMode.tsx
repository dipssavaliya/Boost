import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Icon, IconButton, useToast } from "../../components/ui";
import { api, errorMessage } from "../../lib/api";
import { readPicture, useSavedDraft, writeWithBoost, type ReplyAnswer, type WriteResult, type WriteTone } from "../../lib/assist";
import { clock, clockLong, minutesNow, todayString } from "../../lib/format";
import { useT } from "../../lib/i18n";
import type { Task } from "../../lib/tasks";
import { ChangeBox, Chips, Decide, Discarded, GrowingText, phaseLabel, ResultCard, useCopy, useKeep, WhatBoostDid, WriteError } from "./parts";
import type { ModeProps } from "./shared";
import { useWriteFiles, WriteFiles } from "./WriteFiles";

const ANSWERS: { value: ReplyAnswer; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "yes-but", label: "Yes, but..." },
  { value: "no", label: "No" },
  { value: "more-time", label: "I need more time" },
  { value: "question", label: "I have a question" },
];

const TONES: { value: WriteTone; label: string }[] = [
  { value: "direct", label: "Polite and direct" },
  { value: "warm", label: "Warm" },
  { value: "formal", label: "Formal" },
];

const KIND_WORDS: Record<string, string> = {
  request: "Request",
  question: "Question",
  information: "Information",
  invitation: "Invitation",
  feedback: "Feedback",
  complaint: "Complaint",
};
const SURE_WORDS: Record<string, string> = { sure: "sure", "fairly sure": "fairly sure", "not sure": "not sure" };

/** Minutes from midnight for "17:00". */
function minuteOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Reply to a message: paste it (or a screenshot), say what you want to answer, get a reply. */
export function ReplyMode({ aiOn, onCopyable, start }: ModeProps) {
  const t = useT();
  const toast = useToast();
  const copy = useCopy();
  const qc = useQueryClient();
  const saved = useSavedDraft("reply");
  const keep = useKeep("reply");
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(start?.text ?? "");
  const files = useWriteFiles(aiOn);
  const [shot, setShot] = useState<{ url: string; app: string | null } | null>(null);
  const [answer, setAnswer] = useState<ReplyAnswer[]>(["yes"]);
  const [answerWords, setAnswerWords] = useState("");
  const [tone, setTone] = useState<WriteTone>("direct");
  const [toneWords, setToneWords] = useState("");
  const [from, setFrom] = useState<string | null>(start?.audience ?? null);
  const [result, setResult] = useState<WriteResult | null>(null);
  const [body, setBody] = useState("");
  const [reminder, setReminder] = useState<Task | null>(null);

  useEffect(() => {
    if (saved.data && !result) {
      setResult({ mode: "reply", reply: null, whatBoostDid: [], madeBy: "ai", draft: saved.data.text });
      setBody(saved.data.text);
      setFrom(saved.data.audience);
      keep.setPhase("saved");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved.data]);

  useEffect(() => () => (shot ? URL.revokeObjectURL(shot.url) : undefined), [shot]);

  const read = useMutation({
    mutationFn: (file: File) => readPicture(file, "message"),
    onSuccess: (res, file) => {
      if (!res.text.trim()) {
        toast(t("Boost couldn't find a message in that picture. Try a closer screenshot, or paste the text."), "error");
        return;
      }
      setText(res.text);
      setFrom(res.from ?? null);
      setShot({ url: URL.createObjectURL(file), app: res.app ?? null });
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });

  const write = useMutation({
    mutationFn: ({ instruction, fresh }: { instruction?: string; fresh?: boolean }) =>
      writeWithBoost({
        mode: "reply",
        context: files.context,
        channel: "email",
        text: text.trim(),
        audience: from,
        answer: answerWords.trim() ? null : (answer[0] ?? null),
        answerWords: answerWords.trim() || null,
        tone: toneWords.trim() ? null : tone,
        toneWords: toneWords.trim() || null,
        length: "short",
        previous: fresh || !result ? null : body,
        instruction: instruction ?? null,
      }),
    onSuccess: (res, { fresh }) => {
      const first = !result || fresh || keep.phase === "discarded";
      setResult(res);
      setBody(res.draft ?? "");
      keep.setPhase(first ? "fresh" : "new");
    },
  });

  const name = from?.split(" ")[0] ?? null;

  useEffect(() => {
    onCopyable(
      "reply",
      result && body.trim() && keep.phase !== "discarded" ? { text: body, note: name ? t("Copied. Paste it into your reply to {name}.", { name }) : t("Copied. Paste it into your reply.") } : null,
    );
  }, [body, keep.phase, name, onCopyable, result, t]);

  const remind = useMutation({
    mutationFn: (at: number) =>
      api<Task>("/tasks", {
        method: "POST",
        body: {
          title: name ? t("Reply to {name}", { name }) : t("Reply to the message"),
          notes: result?.asking?.request || null,
          day: todayString(),
          startMinute: at,
          minutes: 10,
          reminders: [0],
        },
      }),
    onSuccess: (task) => {
      setReminder(task);
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    },
    onError: (err) => toast(errorMessage(err), "error"),
  });

  const undoReminder = useMutation({
    mutationFn: (id: string) => api(`/tasks/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      setReminder(null);
      void qc.invalidateQueries({ queryKey: ["tasks"] });
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    write.mutate({ fresh: true });
  }

  const editing = keep.phase === "editing";
  const asking = result?.asking;
  const by = asking?.by ? minuteOf(asking.by) : null;
  const remindAt = by !== null ? Math.max(0, by - 30) : null;
  const canRemind = remindAt !== null && remindAt > minutesNow();

  return (
    <div className="write-layout">
      <form className="card stack" onSubmit={submit} aria-label={t("The message you got")}>
        <div className="field">
          <label htmlFor="reply-text" className="field__label">
            {t("Paste the message you got")}
          </label>
          <textarea id="reply-text" className="input input--area" rows={6} value={text} maxLength={6000} onChange={(e) => setText(e.target.value)} />
        </div>
        {shot ? (
          <div className="attachment">
            <img src={shot.url} alt="" className="attachment__thumb" />
            <div>
              <p className="strong">{shot.app ? t("Screenshot from {app}", { app: shot.app }) : t("Screenshot")}</p>
              <p className="small tone-done">{t("Boost read the message into the box above.")}</p>
            </div>
            <IconButton icon="close" label={t("Remove the screenshot")} onClick={() => setShot(null)} />
          </div>
        ) : (
          <>
            <Button icon="image" disabled={!aiOn} busy={read.isPending} busyLabel={t("Reading the screenshot…")} onClick={() => fileRef.current?.click()}>
              {t("Upload a screenshot instead")}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/heic"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) read.mutate(file);
                e.target.value = "";
              }}
            />
          </>
        )}
        <Chips
          legend={t("What do you want to say?")}
          options={ANSWERS}
          value={answerWords.trim() ? [] : answer}
          onChange={(v) => v.length && (setAnswer(v), setAnswerWords(""))}
          own={answerWords}
          onOwn={setAnswerWords}
          ownLabel={t("Or type your own answer")}
        />
        <Chips legend={t("Tone")} options={TONES} value={toneWords.trim() ? [] : [tone]} onChange={(v) => v[0] && (setTone(v[0]), setToneWords(""))} own={toneWords} onOwn={setToneWords} ownLabel={t("Or describe the tone yourself")} />
        <WriteFiles files={files} />
        <Button type="submit" variant="primary" className="btn--block" disabled={!aiOn || !text.trim() || files.notes.reading} busy={write.isPending && Boolean(write.variables?.fresh)} busyLabel={t("Writing…")}>
          {t("Write my reply")}
        </Button>
      </form>

      <div className="stack">
        {write.isError && <WriteError error={write.error} />}
        {asking?.request && (
          <section className="card stack-sm" aria-labelledby="asking-title">
            <h2 id="asking-title" className="h3">
              {t("What the message is asking")}
            </h2>
            <ul className="bullets">
              <li>
                <strong>{t("The request:")}</strong> {asking.request}
              </li>
              {asking.when && (
                <li>
                  <strong>{t("When to answer:")}</strong> {asking.when}
                </li>
              )}
            </ul>
            <p className="small">
              <span className="tag tag--info">
                {t(KIND_WORDS[asking.kind] ?? "Request")} · {t(SURE_WORDS[asking.sure] ?? "fairly sure")}
              </span>{" "}
              {asking.note && <span className="muted">{asking.note}</span>}
            </p>
          </section>
        )}
        {result ? (
          <ResultCard id="reply-result" title={t("Your reply")} status={keep.phase === "discarded" ? "" : phaseLabel(t, keep.phase, t("Written by Boost · not saved yet"))}>
            {keep.phase === "discarded" ? (
              <Discarded onNew={() => (setResult(null), setBody(""), keep.setPhase("fresh"), document.getElementById("reply-text")?.focus())}>
                <ChangeBox placeholder={t("Tell Boost what to change, e.g. 'say I can start Monday'")} disabled={!aiOn} busy={write.isPending} onSend={(instruction) => write.mutate({ instruction, fresh: true })} />
              </Discarded>
            ) : (
              <>
                <GrowingText label={t("Your reply")} value={body} readOnly={!editing} onChange={setBody} className="draft-body" minRows={6} />
                <WhatBoostDid title={t("What Boost did")} items={result.whatBoostDid} />
                <Decide
                  phase={keep.phase}
                  useLabel={t("Use this reply")}
                  copyLabel={t("Copy reply")}
                  savedNote={t("Saved. Copy it into your reply when you're ready.")}
                  busy={keep.busy}
                  onUse={() => keep.use(body, null, from)}
                  onEdit={() => keep.edit(body)}
                  onSaveEdit={() => keep.use(body, null, from)}
                  onCancelEdit={() => keep.cancelEdit((b) => setBody(b))}
                  onDiscard={keep.discard}
                  onUndo={keep.undo}
                  onCopy={async () => (await copy(body)) && toast(t("Copied. Paste it into your reply."))}
                />
                <ChangeBox placeholder={t("Tell Boost what to change, e.g. 'say I can start Monday'")} disabled={!aiOn || editing} busy={write.isPending && Boolean(write.variables?.instruction)} onSend={(instruction) => write.mutate({ instruction })} />
                {by !== null && (
                  <div className="tone-box tone-box--attention row reply-by">
                    {reminder ? (
                      <>
                        <p className="strong tone-attention" role="status">
                          <Icon name="check" size={16} /> {t("Reminder set for {time}. Boost will nudge you once.", { time: clockLong(remindAt ?? 0) })}
                        </p>
                        <button type="button" className="link-button strong" disabled={undoReminder.isPending} onClick={() => undoReminder.mutate(reminder.id)}>
                          {t("Undo")}
                        </button>
                      </>
                    ) : (
                      <>
                        <p className="strong tone-attention">{t("Reply by {time} today", { time: clockLong(by) })}</p>
                        {canRemind && (
                          <Button size="sm" className="btn--attention-outline" busy={remind.isPending} onClick={() => remind.mutate(remindAt!)}>
                            {t("Remind me at {time}", { time: clock(remindAt!) })}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
          </ResultCard>
        ) : (
          !write.isPending && <p className="card muted small">{t("Paste the message on the left (or upload a screenshot), pick what you want to say, then press Write my reply. Boost first says plainly what the message is asking.")}</p>
        )}
      </div>
    </div>
  );
}
