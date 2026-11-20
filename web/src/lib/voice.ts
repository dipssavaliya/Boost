import { useCallback, useEffect, useRef, useState } from "react";
import { useKeepAwake } from "./idle";
import { appName } from "./capture";

export type RecorderState = "idle" | "asking" | "recording";
export type RecordSource = "mic" | "screen" | "meeting";

export interface Recording {
  blob: Blob;
  seconds: number;
  app: string | null;
}

const AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
const VIDEO_TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];

export function pickType(video: boolean): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return (video ? VIDEO_TYPES : AUDIO_TYPES).find((t) => MediaRecorder.isTypeSupported(t));
}

/** The microphone together with the sound of a meeting on this computer (Teams, Zoom in the browser...). */
export async function meetingStream(): Promise<{ stream: MediaStream; extra: MediaStream[] }> {
  const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
  let shared: MediaStream | null = null;
  try {
    shared = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
  } catch {
    return { stream: mic, extra: [] };
  }
  const systemAudio = shared.getAudioTracks();
  if (!systemAudio.length) {
    shared.getTracks().forEach((t) => t.stop());
    return { stream: mic, extra: [] };
  }
  const ctx = new AudioContext();
  const out = ctx.createMediaStreamDestination();
  ctx.createMediaStreamSource(mic).connect(out);
  ctx.createMediaStreamSource(new MediaStream(systemAudio)).connect(out);
  return { stream: out.stream, extra: [mic, shared] };
}

/**
 * Records the microphone, the screen, or a meeting (microphone + computer sound). stop() hands back
 * the recording through onDone; finish() does the same and also waits for it, so a Save pressed
 * while recording keeps the recording. Recording stops by itself at the limit, so a forgotten
 * recording doesn't run all day. The length comes from the clock, so a tab in the background (where
 * browsers slow timers down) still gets it right. onChunk gets each second of audio, for live text.
 */
export function useRecorder(
  onDone: (recording: Recording) => void,
  { source = "mic", limit = 10 * 60, onChunk }: { source?: RecordSource; limit?: number; onChunk?: (chunk: Blob) => void } = {},
) {
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const extra = useRef<MediaStream[]>([]);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<number | null>(null);
  const startedAt = useRef(0);
  const waiting = useRef<((r: Recording | null) => void) | null>(null);
  const app = useRef<string | null>(null);
  const cancelled = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  const chunkFn = useRef(onChunk);
  chunkFn.current = onChunk;
  useKeepAwake(state === "recording" || state === "asking");

  const cleanUp = useCallback(() => {
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    recorder.current?.stream.getTracks().forEach((t) => t.stop());
    extra.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    extra.current = [];
    recorder.current = null;
  }, []);

  const stop = useCallback(() => {
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
  }, []);

  /** Stops a running recording and waits for it. Resolves null if nothing was recording. */
  const finish = useCallback((): Promise<Recording | null> => {
    const rec = recorder.current;
    if (!rec || rec.state === "inactive") return Promise.resolve(null);
    return new Promise((resolve) => {
      waiting.current = resolve;
      rec.stop();
    });
  }, []);

  const start = useCallback(async () => {
    setError(null);
    const video = source === "screen";
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices) {
      setError("This browser can't record. Try Chrome, Edge or Firefox.");
      return;
    }
    setState("asking");
    let stream: MediaStream;
    try {
      if (source === "screen") {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
        app.current = appName(stream.getVideoTracks()[0]);
        // Stopping the share from the browser's own bar ends the clip too.
        stream.getVideoTracks()[0].addEventListener("ended", () => stop());
      } else if (source === "meeting") {
        const both = await meetingStream();
        stream = both.stream;
        extra.current = both.extra;
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    } catch {
      setState("idle");
      setError(
        source === "screen"
          ? "Nothing was shared, so nothing was recorded."
          : "Boost wasn't allowed to use the microphone. Allow it in the browser's address bar, then try again.",
      );
      return;
    }
    const type = pickType(video);
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    chunks.current = [];
    cancelled.current = false;
    rec.ondataavailable = (e) => {
      if (!e.data.size) return;
      chunks.current.push(e.data);
      chunkFn.current?.(e.data);
    };
    rec.onstop = () => {
      const blob = new Blob(chunks.current, { type: rec.mimeType || type || (video ? "video/webm" : "audio/webm") });
      const length = Math.min(limit, Math.round((Date.now() - startedAt.current) / 1000));
      cleanUp();
      setState("idle");
      const result = !cancelled.current && blob.size ? { blob, seconds: length, app: app.current } : null;
      if (result) done.current(result);
      waiting.current?.(result);
      waiting.current = null;
    };
    recorder.current = rec;
    rec.start(1000);
    startedAt.current = Date.now();
    setSeconds(0);
    setState("recording");
    timer.current = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt.current) / 1000);
      setSeconds(elapsed);
      if (elapsed >= limit) stop();
    }, 1000);
  }, [cleanUp, limit, source, stop]);

  const cancel = useCallback(() => {
    cancelled.current = true;
    stop();
  }, [stop]);

  useEffect(
    () => () => {
      cancelled.current = true;
      if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
      cleanUp();
    },
    [cleanUp],
  );

  return { state, seconds, error, start, stop, finish, cancel };
}

/** Records from the microphone for a voice note (up to 10 minutes). */
export function useVoiceRecorder(onDone: (blob: Blob) => void) {
  return useRecorder((r) => onDone(r.blob), { source: "mic", limit: 10 * 60 });
}

export function mmss(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}
