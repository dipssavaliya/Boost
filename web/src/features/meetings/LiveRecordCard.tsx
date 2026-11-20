import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Button, Checkbox, Dialog, Icon, Notice, ProgressBar, TextArea, TextField, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { useAssistStatus } from "../../lib/assist";
import { todayString } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { useMeetingRecorder } from "../../lib/liveMeeting";
import { stamp, uploadMeeting } from "../../lib/meetings";

/** Record a meeting as it happens: rough live text on the way, full notes after you stop. */
export function LiveRecordCard({ onUploadInstead }: { onUploadInstead: () => void }) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const status = useAssistStatus();
  const aiOn = Boolean(status.data?.aiOn);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [computerSound, setComputerSound] = useState(false);
  const [notes, setNotes] = useState(true);
  const [tone, setTone] = useState(true);
  const [keepAudio, setKeepAudio] = useState(false);
  const [consent, setConsent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const textRef = useRef<HTMLDivElement>(null);
  const finishRef = useRef<() => void>(() => undefined);
  const rec = useMeetingRecorder({ onLimit: () => finishRef.current() });
  const date = useRef(todayString());

  useEffect(() => {
    const box = textRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [rec.lines.length]);

  // Leaving the page by accident shouldn't lose a meeting.
  useEffect(() => {
    if (rec.state !== "recording") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [rec.state]);

  function begin(e: FormEvent) {
    e.preventDefault();
    if (!consent) return setProblem(t("Please confirm that everyone in the meeting agreed to be recorded."));
    if (!notes && !(tone && aiOn)) return setProblem(t("Pick at least one thing for Boost to make."));
    setProblem(null);
    date.current = todayString();
    void rec.start(computerSound);
  }

  async function finish() {
    const blob = await rec.stop();
    if (!blob) {
      setProblem(t("Nothing was recorded. Please try again."));
      return;
    }
    const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
    setPercent(0);
    try {
      const meeting = await uploadMeeting(
        {
          file: blob,
          fileName: `meeting-${date.current}.${ext}`,
          title: title.trim() || t("Meeting"),
          description,
          date: date.current,
          notes,
          tone: tone && aiOn,
          keepAudio,
          consent: true,
        },
        setPercent,
      );
      await qc.invalidateQueries({ queryKey: ["meetings"] });
      toast(t("Recording saved. Boost is making the notes now."));
      navigate(`/meetings/${meeting.id}`);
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setPercent(null);
    }
  }
  finishRef.current = () => void finish();

  const recording = rec.state === "recording" || rec.state === "stopping";

  if (recording || percent !== null) {
    return (
      <section className="card stack live-card" aria-labelledby="live-title">
        <div className="card-head">
          <h2 id="live-title">{title.trim() || t("Meeting")}</h2>
          <p className="live-card__clock strong" role="timer" aria-label={t("Recording time")}>
            <Icon name="mic" size={18} /> {t("Recording")} · {stamp(rec.seconds)}
          </p>
        </div>
        <div className="live-text" ref={textRef} aria-live="polite" aria-label={t("Live text")} tabIndex={0}>
          {rec.lines.length ? rec.lines.map((line, i) => <p key={i}>{line}</p>) : <p className="muted">{t("Live text shows up here every few seconds.")}</p>}
          {rec.waiting > 0 && <p className="small muted">{t("Writing out the last few seconds…")}</p>}
        </div>
        <p className="small muted">{t("Live text is rough. Boost writes the full notes from the whole recording after you stop.")}</p>
        {percent !== null && <ProgressBar value={percent} label={t("Saving the recording")} />}
        {problem && <Notice tone="error">{problem}</Notice>}
        <div className="row">
          <Button variant="primary" icon="stop" busy={rec.state === "stopping" || percent !== null} busyLabel={t("Saving…")} onClick={finish}>
            {t("Stop and make notes")}
          </Button>
          <Button disabled={percent !== null} onClick={() => setConfirmCancel(true)}>
            {t("Cancel recording")}
          </Button>
        </div>
        <p className="small muted">{t("Recording stops by itself after 2 hours.")}</p>
        <Dialog
          open={confirmCancel}
          title={t("Throw away this recording?")}
          onClose={() => setConfirmCancel(false)}
          footer={
            <>
              <Button onClick={() => setConfirmCancel(false)}>{t("Keep recording")}</Button>
              <Button
                variant="danger"
                onClick={() => {
                  rec.cancel();
                  setConfirmCancel(false);
                  toast(t("Recording thrown away. Nothing was saved."));
                }}
              >
                {t("Throw it away")}
              </Button>
            </>
          }
        >
          <p>{t("Nothing from this meeting will be kept, and no notes will be made.")}</p>
        </Dialog>
      </section>
    );
  }

  return (
    <form className="card stack upload-card" onSubmit={begin} aria-labelledby="live-title">
      <h2 id="live-title">{t("Record a meeting live")}</h2>
      <TextField label={t("Meeting name")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={t("For example: Client check-in")} />
      <TextArea
        label={t("Description")}
        optional
        rows={2}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        maxLength={1000}
        placeholder={t("For example: Weekly check-in with Sam about the export feature")}
        hint={t("Helps you find this meeting later. You can change it any time.")}
      />
      <fieldset className="fieldset fieldset--tight">
        <legend className="field__label">{t("Record")}</legend>
        <Checkbox label={t("My microphone (always on)")} checked disabled onChange={() => undefined} />
        <Checkbox
          label={
            <>
              {t("Sound from this computer too")} <span className="small muted">· {t("for online meetings. Your browser asks which tab or window to use.")}</span>
            </>
          }
          checked={computerSound}
          onChange={setComputerSound}
        />
      </fieldset>
      <fieldset className="fieldset fieldset--tight">
        <legend className="field__label">{t("Make")}</legend>
        <Checkbox label={t("Summary and action items")} checked={notes} onChange={setNotes} />
        <Checkbox
          label={
            <>
              {t("Tone Radar labels")}
              {!aiOn && (
                <span className="small muted">
                  {" "}
                  · {t("needs the")} <Link to="/settings/privacy#ai">{t("AI helper")}</Link>
                </span>
              )}
            </>
          }
          checked={tone && aiOn}
          disabled={!aiOn}
          onChange={setTone}
        />
        <Checkbox label={t("Keep the audio file afterwards")} checked={keepAudio} onChange={setKeepAudio} />
      </fieldset>
      <div className="consent-box">
        <Checkbox label={t("Everyone in this meeting agreed to be recorded.")} checked={consent} onChange={setConsent} />
      </div>
      {(problem || rec.error) && <Notice tone="error">{problem ?? t(rec.error ?? "")}</Notice>}
      <Button type="submit" variant="primary" icon="mic" className="btn--block" busy={rec.state === "asking"} busyLabel={t("Waiting for the microphone…")}>
        {t("Start recording")}
      </Button>
      <p className="small muted">{t("Speech is turned into text on Boost's own server. Live text is rough; the full notes come after you stop.")}</p>
      <button type="button" className="link-button strong" style={{ justifySelf: "start" }} onClick={onUploadInstead}>
        {t("Upload a recording instead")}
      </button>
    </form>
  );
}
