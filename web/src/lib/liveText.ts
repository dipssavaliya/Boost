import { useCallback, useRef, useState } from "react";
import { transcribeVoiceNote } from "./assist";
import { tr } from "./format";
import { useRecorder } from "./voice";

/** How often the words so far are written out while someone is still talking (at the start). */
const EVERY_SECONDS = 4;
/** On a slow computer the in-between updates come less often, so they don't hold up the final text. */
const SLOWEST_SECONDS = 30;
/** The final text should never keep someone waiting without an answer. */
const FINAL_LIMIT_MS = 3 * 60 * 1000;

class TookTooLong extends Error {}

/**
 * Speaking with the words showing up as you go. Every few seconds the recording so far is turned
 * into text on Boost's server; when you stop, the whole recording is written out once more, carefully.
 * If that takes too long, the recording is kept so it can be sent again.
 */
export function useLiveText({ limit = 10 * 60, onFinal }: { limit?: number; onFinal: (text: string) => void }) {
  const [partial, setPartial] = useState("");
  const [finishing, setFinishing] = useState(false);
  const [finalError, setFinalError] = useState<unknown>(null);
  const [canRetry, setCanRetry] = useState(false);
  const chunks = useRef<Blob[]>([]);
  const busy = useRef(false);
  const sentAt = useRef(0);
  const gap = useRef(EVERY_SECONDS);
  const inBetween = useRef<AbortController | null>(null);
  const lastRecording = useRef<Blob | null>(null);
  const generation = useRef(0);
  const final = useRef(onFinal);
  final.current = onFinal;

  const writeOut = useCallback(async (blob: Blob) => {
    const mine = generation.current;
    setFinishing(true);
    setFinalError(null);
    setCanRetry(false);
    const stopper = new AbortController();
    const timer = window.setTimeout(() => stopper.abort(new TookTooLong()), FINAL_LIMIT_MS);
    try {
      const res = await transcribeVoiceNote(blob, stopper.signal);
      if (mine === generation.current) {
        lastRecording.current = null;
        final.current(res.text);
      }
    } catch (err) {
      if (mine !== generation.current) return;
      const slow = stopper.signal.aborted;
      setFinalError(slow ? new Error(tr("Writing down what you said is taking too long. Your recording is kept, so you can try again.")) : err);
      setCanRetry(true);
    } finally {
      window.clearTimeout(timer);
      if (mine === generation.current) setFinishing(false);
    }
  }, []);

  const recorder = useRecorder(
    (rec) => {
      // The in-between update isn't needed any more; the final text starts straight away.
      inBetween.current?.abort();
      inBetween.current = null;
      lastRecording.current = rec.blob;
      void writeOut(rec.blob);
    },
    {
      source: "mic",
      limit,
      onChunk: (chunk) => {
        chunks.current.push(chunk);
        if (busy.current || chunks.current.length - sentAt.current < gap.current) return;
        busy.current = true;
        sentAt.current = chunks.current.length;
        const mine = generation.current;
        const soFar = new Blob(chunks.current, { type: chunk.type || "audio/webm" });
        const controller = new AbortController();
        inBetween.current = controller;
        const began = Date.now();
        transcribeVoiceNote(soFar, controller.signal)
          .then((res) => {
            if (mine === generation.current && res.text) setPartial(res.text);
            const took = (Date.now() - began) / 1000;
            gap.current = took > gap.current * 0.75 ? Math.min(SLOWEST_SECONDS, gap.current * 2) : Math.max(EVERY_SECONDS, gap.current / 2);
          })
          // A missed in-between update doesn't matter; the full text comes when they stop.
          .catch(() => undefined)
          .finally(() => {
            busy.current = false;
            if (inBetween.current === controller) inBetween.current = null;
          });
      },
    },
  );

  const start = useCallback(() => {
    generation.current += 1;
    chunks.current = [];
    sentAt.current = 0;
    gap.current = EVERY_SECONDS;
    lastRecording.current = null;
    setPartial("");
    setFinalError(null);
    setCanRetry(false);
    void recorder.start();
  }, [recorder]);

  const cancel = useCallback(() => {
    generation.current += 1;
    inBetween.current?.abort();
    recorder.cancel();
    lastRecording.current = null;
    setPartial("");
    setFinishing(false);
    setFinalError(null);
    setCanRetry(false);
  }, [recorder]);

  /** Sends the kept recording again, after an error or when it took too long. */
  const retry = useCallback(() => {
    if (lastRecording.current) void writeOut(lastRecording.current);
  }, [writeOut]);

  return { ...recorder, start, cancel, retry, canRetry, partial, finishing, finalError };
}
