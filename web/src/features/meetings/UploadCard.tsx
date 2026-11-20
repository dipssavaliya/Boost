import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import { Link } from "react-router";
import { Button, Checkbox, Icon, Notice, ProgressBar, TextArea, TextField, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import { useAssistStatus } from "../../lib/assist";
import { todayString, tr } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { uploadMeeting } from "../../lib/meetings";

const TYPES = [".mp3", ".m4a", ".wav", ".mp4", ".webm", ".ogg", ".aac", ".mov"];
const MAX_MB = 500;

function checkFile(file: File): string | null {
  const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
  if (!TYPES.includes(ext)) return tr("That file type can't be used. Please choose an MP3, M4A, WAV, MP4 or WebM recording.");
  if (file.size > MAX_MB * 1024 * 1024) return tr("This file is bigger than {n} MB. Try a shorter recording, or an audio-only file (MP3 or M4A).", { n: MAX_MB });
  if (file.size === 0) return tr("This file is empty. Please choose the recording again.");
  return null;
}

function sizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function UploadCard({
  prefill,
  onRecordInstead,
}: {
  prefill: { title: string; date: string; description?: string; key: number } | null;
  onRecordInstead: () => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const status = useAssistStatus();
  const aiOn = Boolean(status.data?.aiOn);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(todayString());
  const [file, setFile] = useState<File | null>(null);
  const [notes, setNotes] = useState(true);
  const [tone, setTone] = useState(true);
  const [keepAudio, setKeepAudio] = useState(false);
  const [consent, setConsent] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const hintId = useId();

  useEffect(() => {
    if (!prefill) return;
    setTitle(prefill.title);
    setDescription(prefill.description ?? "");
    setDate(prefill.date);
    setFile(null);
    titleRef.current?.scrollIntoView({ block: "center" });
    input.current?.focus();
  }, [prefill]);

  function choose(f: File | undefined | null) {
    if (!f) return;
    const problem = checkFile(f);
    setError(problem);
    setFile(problem ? null : f);
    if (!problem && !title.trim()) setTitle(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 120));
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    choose(e.dataTransfer.files?.[0]);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError(t("Please choose a recording first."));
    if (!consent) return setError(t("Please confirm that everyone in the meeting agreed to be recorded."));
    if (!notes && !(tone && aiOn)) return setError(t("Pick at least one thing for Boost to make."));
    setError(null);
    setPercent(0);
    try {
      await uploadMeeting(
        { file, fileName: file.name, title: title.trim() || t("Meeting"), description, date, notes, tone: tone && aiOn, keepAudio, consent },
        setPercent,
      );
      toast(t("Uploaded. Boost is making the notes now."));
      setTitle("");
      setDescription("");
      setFile(null);
      setConsent(false);
      if (input.current) input.current.value = "";
      await qc.invalidateQueries({ queryKey: ["meetings"] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPercent(null);
    }
  }

  const uploading = percent !== null;
  return (
    <form className="card stack upload-card" onSubmit={submit} aria-labelledby="upload-title">
      <h2 id="upload-title">{t("Upload a recording")}</h2>
      <div ref={titleRef}>
        <TextField label={t("Meeting name")} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={t("For example: Client check-in")} />
      </div>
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
      <TextField label={t("Date")} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
      <div
        className={`drop-zone drop-zone--stack${dragging ? " is-over" : ""}${file ? " has-file" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input ref={input} id="meeting-file" type="file" className="visually-hidden" accept={TYPES.join(",") + ",audio/*,video/*"} aria-describedby={hintId} onChange={(e) => choose(e.target.files?.[0])} />
        <Icon name={file ? "check" : "upload"} size={26} />
        {file ? (
          <p>
            <span className="strong">{file.name}</span> <span className="small muted">({sizeLabel(file.size)})</span>
            <br />
            <label htmlFor="meeting-file" className="link-button">
              {t("Choose a different file")}
            </label>
          </p>
        ) : (
          <p className="strong">
            {t("Drop a file or")}{" "}
            <label htmlFor="meeting-file" className="link-button">
              {t("choose one")}
            </label>
          </p>
        )}
        <p className="small muted" id={hintId}>
          {t("MP3, M4A, WAV, MP4 or WebM · up to {n} MB", { n: MAX_MB })}
        </p>
      </div>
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
      {error && <Notice tone="error">{error}</Notice>}
      {uploading && <ProgressBar value={percent ?? 0} label={t("Uploading")} />}
      <Button type="submit" variant="primary" className="btn--block" busy={uploading} busyLabel={t("Uploading…")}>
        {t("Upload and make notes")}
      </Button>
      <p className="small muted">
        {t("Speech is turned into text on Boost's own server, so the recording never leaves Boost.")}{" "}
        {aiOn ? t("With the AI helper on, the written transcript is sent to Google Gemini to make the notes.") : t("Notes are made with Boost's built-in rules.")}
      </p>
      <button type="button" className="link-button strong" style={{ justifySelf: "start" }} onClick={onRecordInstead}>
        {t("Record a meeting live instead")}
      </button>
    </form>
  );
}
