import { useCallback, useEffect, useRef, useState } from "react";
import { transcribeVoiceNote } from "./assist";
import { meetingStream, pickType } from "./voice";

/** Each short piece is written out on its own, so live text keeps up however long the meeting is. */
const PIECE_SECONDS = 12;
/** A forgotten recording stops by itself. */
const LIMIT_SECONDS = 2 * 60 * 60;

export type LiveState = "idle" | "asking" | "recording" | "stopping";

/**
 * Records a meeting in one piece for the notes, and in short pieces for live text on the way.
 * The short pieces are turned into text on Boost's server, in order, while the meeting goes on.
 */
export function useMeetingRecorder({ onLimit }: { onLimit?: () => void } = {}) {
  const [state, setState] = useState<LiveState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [lines, setLines] = useState<string[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const extra = useRef<MediaStream[]>([]);
  const main = useRef<MediaRecorder | null>(null);
  const piece = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const pieceTimer = useRef<number | null>(null);
  const running = useRef(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  const limitFn = useRef(onLimit);
  limitFn.current = onLimit;

  const stopTracks = useCallback(() => {
    if (timer.current) window.clearInterval(timer.current);
    if (pieceTimer.current) window.clearTimeout(pieceTimer.current);
    timer.current = null;
    pieceTimer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    extra.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    extra.current = [];
    stream.current = null;
  }, []);

  const writeOut = useCallback((blob: Blob) => {
    const mine = generation.current;
    setWaiting((n) => n + 1);
    queue.current = queue.current
      .then(() => transcribeVoiceNote(blob))
      .then((res) => {
        if (mine === generation.current && res.text.trim()) setLines((l) => [...l, res.text.trim()]);
      })
      // One missed piece only leaves a gap in the live text; the notes use the whole recording.
      .catch(() => undefined)
      .finally(() => {
        if (mine === generation.current) setWaiting((n) => Math.max(0, n - 1));
      });
  }, []);

  const startPiece = useCallback(
    (type: string | undefined) => {
      if (!stream.current || !running.current) return;
      const rec = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined);
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      rec.onstop = () => {
        const blob = new Blob(parts, { type: rec.mimeType || type || "audio/webm" });
        if (blob.size > 2000) writeOut(blob);
        if (running.current) startPiece(type);
      };
      piece.current = rec;
      rec.start();
      pieceTimer.current = window.setTimeout(() => rec.state !== "inactive" && rec.stop(), PIECE_SECONDS * 1000);
    },
    [writeOut],
  );

  /** withComputerSound: also record what the computer plays (an online meeting in another tab or app). */
  const start = useCallback(
    async (withComputerSound: boolean) => {
      setError(null);
      if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices) {
        setError("This browser can't record. Try Chrome, Edge or Firefox.");
        return;
      }
      setState("asking");
      try {
        if (withComputerSound) {
          const both = await meetingStream();
          stream.current = both.stream;
          extra.current = both.extra;
        } else {
          stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
      } catch {
        setState("idle");
        setError("Boost wasn't allowed to use the microphone. Allow it in the browser's address bar, then try again.");
        return;
      }
      generation.current += 1;
      const type = pickType(false);
      const rec = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined);
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      main.current = rec;
      rec.start(1000);
      running.current = true;
      setLines([]);
      setWaiting(0);
      setSeconds(0);
      setState("recording");
      startPiece(type);
      let counted = 0;
      timer.current = window.setInterval(() => {
        counted += 1;
        setSeconds(counted);
        if (counted >= LIMIT_SECONDS) limitFn.current?.();
      }, 1000);
    },
    [startPiece],
  );

  /** Stops and hands back the whole recording. */
  const stop = useCallback(
    () =>
      new Promise<Blob | null>((resolve) => {
        const rec = main.current;
        running.current = false;
        if (piece.current && piece.current.state !== "inactive") piece.current.stop();
        if (!rec || rec.state === "inactive") {
          stopTracks();
          setState("idle");
          return resolve(null);
        }
        setState("stopping");
        rec.onstop = () => {
          const blob = new Blob(chunks.current, { type: rec.mimeType || "audio/webm" });
          stopTracks();
          main.current = null;
          setState("idle");
          resolve(blob.size ? blob : null);
        };
        rec.stop();
      }),
    [stopTracks],
  );

  const cancel = useCallback(() => {
    generation.current += 1;
    running.current = false;
    if (piece.current && piece.current.state !== "inactive") piece.current.stop();
    if (main.current && main.current.state !== "inactive") {
      main.current.onstop = null;
      main.current.stop();
    }
    main.current = null;
    stopTracks();
    setLines([]);
    setWaiting(0);
    setState("idle");
  }, [stopTracks]);

  useEffect(
    () => () => {
      running.current = false;
      generation.current += 1;
      if (main.current && main.current.state !== "inactive") main.current.stop();
      if (piece.current && piece.current.state !== "inactive") piece.current.stop();
      stopTracks();
    },
    [stopTracks],
  );

  return { state, seconds, lines, waiting, error, start, stop, cancel, limit: LIMIT_SECONDS };
}
