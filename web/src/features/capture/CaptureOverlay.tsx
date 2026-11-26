import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Button, Icon, Notice, useToast } from "../../components/ui";
import { errorMessage } from "../../lib/api";
import {
  CLIP_SECONDS,
  UPLOAD_LIMIT_MB,
  UPLOAD_TYPES,
  canRecordScreen,
  canRecordSound,
  canShareScreen,
  captureKeys,
  dropDraft,
  enterSaves,
  keepDraft,
  matchesKey,
  playLength,
  saveCapture,
  takeDraft,
  takeScreenshot,
  uploadKind,
  type CaptureKind,
} from "../../lib/capture";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import { useRecorder, mmss, type Recording } from "../../lib/voice";

interface Attachment {
  kind: Exclude<CaptureKind, "text">;
  blob: Blob;
  url: string;
  seconds: number | null;
  /** A file picked from the computer: its name. */
  name?: string;
}

interface CaptureValue {
  open: () => void;
}

const CaptureContext = createContext<CaptureValue | null>(null);

export function useCapture() {
  const ctx = useContext(CaptureContext);
  if (!ctx) throw new Error("useCapture must be used inside CaptureProvider");
  return ctx;
}

/** Where the student was when they pressed the shortcut: "Tasks", "Focus"... */
function placeName(): string {
  // The Focus and break pages start their title with the time left ("24:10 · Focus · Boost").
  return document.title.split(" · ").find((part) => !/^\+?\d+:\d{2}$/.test(part.trim())) || "Boost";
}

/**
 * The capture box: opens over any Boost screen with the shortcut (Ctrl + Shift + Space by default, Cmd on a Mac),
 * takes a thought, a screenshot, a voice note or a short screen clip, and closes again. Nothing in
 * it is ever lost: closing without saving keeps it as a draft for next time.
 */
export function CaptureProvider({ children }: { children: ReactNode }) {
  const { preferences } = usePreferences();
  const [isOpen, setOpen] = useState(false);
  const [over, setOver] = useState("Boost");
  const returnFocus = useRef<HTMLElement | null>(null);
  const openNow = useRef(false);
  openNow.current = isOpen;

  const open = useCallback(() => {
    // Already open: the shortcut does nothing (and focus still goes back to where it was).
    if (openNow.current) return;
    returnFocus.current = document.activeElement as HTMLElement | null;
    setOver(placeName());
    setOpen(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matchesKey(e, preferences.captureKey)) {
        e.preventDefault();
        open();
      }
    };
    // Heard before anything else on the page, so a text box or a menu that keeps its keys to itself
    // can't swallow the shortcut.
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [open, preferences.captureKey]);

  const close = useCallback(() => {
    setOpen(false);
    returnFocus.current?.focus?.();
  }, []);

  const value = useMemo(() => ({ open }), [open]);
  return (
    <CaptureContext.Provider value={value}>
      {children}
      {isOpen && <CaptureBox over={over} onClose={close} />}
    </CaptureContext.Provider>
  );
}

const FOCUSABLE = 'button:not([disabled]), textarea, input:not([type="hidden"]):not([hidden]), a[href], audio[controls], [tabindex]:not([tabindex="-1"])';

function CaptureBox({ over, onClose }: { over: string; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const toast = useToast();
  const [draft] = useState(takeDraft);
  const [note, setNote] = useState(draft?.note ?? "");
  const [attachment, setAttachment] = useState<Attachment | null>(() =>
    draft?.file && draft.kind !== "text" ? { kind: draft.kind, blob: draft.file, url: URL.createObjectURL(draft.file), seconds: draft.duration } : null,
  );
  const [restored, setRestored] = useState(Boolean(draft));
  const [app, setApp] = useState<string | null>(draft?.app ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  const attach = useCallback(
    (kind: Attachment["kind"]) => (r: Recording) => {
      setAttachment({ kind, blob: r.blob, url: URL.createObjectURL(r.blob), seconds: r.seconds });
      if (r.app) setApp(r.app);
      text.current?.focus();
    },
    [],
  );
  const audio = useRecorder(attach("audio"), { source: "mic", limit: CLIP_SECONDS });
  const video = useRecorder(attach("video"), { source: "screen", limit: CLIP_SECONDS });
  const recording = audio.state === "recording" ? audio : video.state === "recording" ? video : null;
  const asking = audio.state === "asking" || video.state === "asking";

  useEffect(() => {
    text.current?.focus();
  }, []);
  useEffect(() => () => {
    if (attachment) URL.revokeObjectURL(attachment.url);
  }, [attachment]);

  /** A recording still running is finished first, so it is never lost. */
  async function current(): Promise<Attachment | null> {
    if (!recording) return attachment;
    const kind = recording === audio ? "audio" : "video";
    const r = await recording.finish();
    if (!r) return attachment;
    if (r.app) setApp(r.app);
    return { kind, blob: r.blob, url: URL.createObjectURL(r.blob), seconds: r.seconds };
  }

  /** Closing without saving keeps everything as a draft for next time. */
  async function closeKeeping() {
    const kept = await current();
    keepDraft({ note, file: kept?.blob ?? null, kind: kept?.kind ?? "text", app, duration: kept?.seconds ?? null });
    onClose();
  }

  function discard() {
    dropDraft();
    setNote("");
    setAttachment(null);
    setApp(null);
    setRestored(false);
    text.current?.focus();
  }

  async function screenshot() {
    setError(null);
    // The box steps out of the way while the picture is taken.
    setHidden(true);
    try {
      const shot = await takeScreenshot();
      setAttachment({ kind: "screenshot", blob: shot.blob, url: URL.createObjectURL(shot.blob), seconds: null });
      if (shot.app) setApp(shot.app);
    } catch (err) {
      if ((err as Error).name !== "NotAllowedError") setError(errorMessage(err));
    } finally {
      setHidden(false);
      text.current?.focus();
    }
  }

  /** A picture, sound or video that is already on the computer or phone, or a photo taken now. */
  async function upload(file: File | undefined, input: HTMLInputElement | null) {
    if (input) input.value = "";
    if (!file) return;
    setError(null);
    const kind = uploadKind(file);
    if (!kind) return setError(t("That file can't be added here. Pick a picture (PNG, JPG), a sound file or a video (MP4, WebM)."));
    if (file.size > UPLOAD_LIMIT_MB * 1024 * 1024) return setError(t("That file is bigger than {n} MB. Please pick a smaller one.", { n: UPLOAD_LIMIT_MB }));
    const seconds = await playLength(file);
    setAttachment({ kind, blob: file, url: URL.createObjectURL(file), seconds, name: file.name });
    text.current?.focus();
  }

  async function save() {
    if (busy || asking) return;
    setBusy(true);
    setError(null);
    const kept = await current();
    if (!note.trim() && !kept) {
      dropDraft();
      onClose();
      return;
    }
    try {
      await saveCapture({ kind: kept?.kind ?? "text", note, app: app ?? `Boost · ${over}`, file: kept?.blob, duration: kept?.seconds });
      dropDraft();
      await qc.invalidateQueries({ queryKey: captureKeys.all });
      await qc.invalidateQueries({ queryKey: ["today"] });
      toast(t("Captured. It's in Context Anchor."));
      onClose();
    } catch (err) {
      // Not saved: everything stays in the box (and as a draft) to try again.
      if (kept && kept !== attachment) setAttachment(kept);
      keepDraft({ note, file: kept?.blob ?? null, kind: kept?.kind ?? "text", app, duration: kept?.seconds ?? null });
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  function onKeyDown(e: ReactKeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      void closeKeeping();
      return;
    }
    if ((e.target as HTMLElement).tagName === "TEXTAREA" && enterSaves({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing, keyCode: e.keyCode })) {
      e.preventDefault();
      void save();
      return;
    }
    // Tab stays inside the box.
    if (e.key === "Tab" && box.current) {
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  const hasContent = Boolean(note.trim() || attachment || recording || asking);
  const kindLabel = { screenshot: t("Screenshot"), audio: t("Voice note"), video: t("Screen clip") };
  return (
    <div
      className={`capture-backdrop${hidden ? " is-hidden" : ""}`}
      onMouseDown={(e) => {
        // A click outside closes an empty box only, so nothing typed is lost by a stray click.
        if (e.target === e.currentTarget && !hasContent) onClose();
      }}
    >
      <div ref={box} className="capture-box" role="dialog" aria-modal="true" aria-labelledby="capture-title" onKeyDown={onKeyDown}>
        <div className="capture-box__head">
          <p>
            <span id="capture-title" className="strong">
              {t("Capture")}
            </span>{" "}
            <span className="small muted">{t("over {place}", { place: t(over) })}</span>
          </p>
          <span className="small muted">{t("Esc to close")}</span>
        </div>
        {restored && (
          <p className="small capture-box__draft" role="status">
            {t("Your last capture wasn't saved, so it's back here.")}{" "}
            <button type="button" className="link-button small" onClick={discard}>
              {t("Discard it")}
            </button>
          </p>
        )}
        <label htmlFor="capture-note" className="visually-hidden">
          {t("What do you want to remember?")}
        </label>
        <textarea id="capture-note" ref={text} className="input input--area capture-box__text" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        {attachment && (
          <div className="capture-attachment">
            {attachment.kind === "screenshot" ? <img src={attachment.url} alt="" /> : <Icon name={attachment.kind === "audio" ? "mic" : "video"} />}
            <span className="small">
              {attachment.name ? t("{name} added", { name: attachment.name }) : `${kindLabel[attachment.kind]} ${t("added")}`}
              {attachment.seconds ? ` · ${mmss(attachment.seconds)}` : ""}
            </span>
            <button type="button" className="link-button small" onClick={() => setAttachment(null)}>
              {t("Remove")}
            </button>
          </div>
        )}
        <div className="capture-box__tools">
          {canShareScreen() ? (
            <Button size="sm" disabled={Boolean(recording) || asking || busy} onClick={screenshot}>
              {t("Screenshot")}
            </Button>
          ) : (
            <>
              <Button size="sm" icon="camera" disabled={Boolean(recording) || asking || busy} onClick={() => camera.current?.click()}>
                {t("Photo")}
              </Button>
              <input ref={camera} type="file" hidden accept="image/*" capture="environment" onChange={(e) => void upload(e.target.files?.[0], camera.current)} />
            </>
          )}
          {canRecordSound() &&
            (audio.state === "recording" ? (
              <Button size="sm" className="is-recording" onClick={audio.stop} aria-pressed>
                {t("Stop · {time}", { time: mmss(audio.seconds) })}
              </Button>
            ) : (
              <Button size="sm" disabled={Boolean(recording) || asking || busy} onClick={audio.start}>
                {t("Audio")}
              </Button>
            ))}
          {canRecordScreen() &&
            (video.state === "recording" ? (
              <Button size="sm" className="is-recording" onClick={video.stop} aria-pressed>
                {t("Stop · {time}", { time: mmss(video.seconds) })}
              </Button>
            ) : (
              <Button size="sm" disabled={Boolean(recording) || asking || busy} onClick={video.start}>
                {t("Video")}
              </Button>
            ))}
          <Button size="sm" icon="upload" className="capture-box__upload" disabled={Boolean(recording) || asking || busy} onClick={() => picker.current?.click()}>
            {t("Upload a screenshot, audio or video")}
          </Button>
          <input ref={picker} type="file" hidden accept={Object.values(UPLOAD_TYPES).flat().join(",")} onChange={(e) => void upload(e.target.files?.[0], picker.current)} />
        </div>
        {recording && (
          <p className="small capture-box__rec" role="status">
            <span className="rec-dot" aria-hidden="true" /> {audio.state === "recording" ? t("Recording audio. Press Stop when you are done.") : t("Recording the screen. Press Stop when you are done.")}{" "}
            {t("It stops by itself at {n} seconds.", { n: CLIP_SECONDS })}
          </p>
        )}
        {asking && (
          <p className="small muted" role="status">
            {t("Waiting for you to allow it in the browser…")}
          </p>
        )}
        {(error || audio.error || video.error) && <Notice tone="error">{t(error || audio.error || video.error || "")}</Notice>}
        <Button variant="primary" className="btn--block" busy={busy} busyLabel={recording ? t("Finishing the recording…") : t("Saving…")} disabled={asking} onClick={save}>
          {t("Save and go back · Enter")}
        </Button>
      </div>
    </div>
  );
}
