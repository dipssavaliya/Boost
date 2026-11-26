import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from "react";
import { Button, Icon, IconButton, useToast } from "../../components/ui";
import { useSavedDraft, writeWithBoost, type Channel, type Tweak, type WriteLength, type WriteResult, type WriteTone } from "../../lib/assist";
import { useT } from "../../lib/i18n";
import { ChangeBox, Chips, ChooseOrType, Decide, Discarded, GrowingText, LengthPicker, phaseLabel, ResultCard, useAudiences, useCopy, useKeep, WhatBoostDid, WriteError } from "./parts";
import { CHANNELS, type ModeProps } from "./shared";
import { useWriteFiles, WriteFiles } from "./WriteFiles";

const TONES: { value: WriteTone; label: string }[] = [
  { value: "friendly", label: "Friendly" },
  { value: "neutral", label: "Neutral" },
  { value: "formal", label: "Formal" },
];

const TWEAKS: { value: Tweak; label: string }[] = [
  { value: "shorter", label: "Shorter" },
  { value: "warmer", label: "Warmer" },
  { value: "bullets", label: "Use bullet points" },
];

/** Your points, in order: drag (or use the arrow keys on the handle) to reorder, × to remove. */
function Points({ points, onChange }: { points: string[]; onChange: (p: string[]) => void }) {
  const t = useT();
  const [adding, setAdding] = useState<string | null>(null);
  const dragged = useRef<number | null>(null);

  function move(from: number, to: number) {
    if (to < 0 || to >= points.length || from === to) return;
    const next = [...points];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  }

  function onKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const to = e.key === "ArrowUp" ? i - 1 : i + 1;
      move(i, to);
      window.setTimeout(() => document.querySelectorAll<HTMLButtonElement>(".point__handle")[Math.max(0, Math.min(points.length - 1, to))]?.focus(), 0);
    }
  }

  function add(e?: FormEvent) {
    e?.preventDefault();
    if (adding?.trim()) onChange([...points, adding.trim()]);
    setAdding(null);
  }

  return (
    <section className="card stack-sm" aria-labelledby="points-title">
      <div className="card-head">
        <h2 id="points-title" className="h3">
          {t("Your points, in order")}
        </h2>
        <p className="small muted">{t("Drag to reorder · remove what you don't need")}</p>
      </div>
      <ol className="points">
        {points.map((p, i) => (
          <li
            key={`${i}-${p}`}
            className="point"
            draggable
            onDragStart={(e: DragEvent) => {
              dragged.current = i;
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (dragged.current !== null) move(dragged.current, i);
              dragged.current = null;
            }}
          >
            <span className="point__number" aria-hidden="true">
              {i + 1}.
            </span>
            <input
              className="point__text"
              aria-label={t("Point {n}", { n: i + 1 })}
              defaultValue={p}
              maxLength={200}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== p) onChange(points.map((x, j) => (j === i ? v : x)));
              }}
            />
            <button type="button" className="point__handle" aria-label={t("Move point {n}. Use the up and down arrow keys.", { n: i + 1 })} onKeyDown={(e) => onKey(e, i)}>
              <Icon name="drag" size={18} />
            </button>
            <IconButton icon="close" className="step-row__remove" label={t("Remove point {n}", { n: i + 1 })} onClick={() => onChange(points.filter((_, j) => j !== i))} />
          </li>
        ))}
        {adding !== null && (
          <li className="point">
            <span className="point__number" aria-hidden="true">
              {points.length + 1}.
            </span>
            <form onSubmit={add} className="point__add">
              <input className="input" aria-label={t("Add your point")} placeholder={t("Add your point")} autoFocus value={adding} maxLength={200} onChange={(e) => setAdding(e.target.value)} onBlur={() => add()} />
            </form>
          </li>
        )}
      </ol>
      {adding === null && (
        <button type="button" className="link-button strong" style={{ justifySelf: "start" }} onClick={() => setAdding("")}>
          + {t("Add a point")}
        </button>
      )}
    </section>
  );
}

/** Draft something new: say what you want to write, check the points, get a message. */
export function DraftMode({ aiOn, onCopyable, start }: ModeProps) {
  const t = useT();
  const toast = useToast();
  const copy = useCopy();
  const audiences = useAudiences();
  const saved = useSavedDraft("draft");
  const keep = useKeep("draft");
  const goalRef = useRef<HTMLTextAreaElement>(null);
  const [goal, setGoal] = useState(start?.goal ?? "");
  const files = useWriteFiles(aiOn);
  const [audience, setAudience] = useState(start?.audience ?? "My team");
  const [channel, setChannel] = useState<Channel>("email");
  const [tone, setTone] = useState<WriteTone>("friendly");
  const [toneWords, setToneWords] = useState("");
  const [length, setLength] = useState<WriteLength>("short");
  const [lengthWords, setLengthWords] = useState("");
  const [points, setPoints] = useState<string[] | null>(null);
  const [pointsChanged, setPointsChanged] = useState(false);
  const [result, setResult] = useState<WriteResult | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  // A version kept last time comes back as "Saved".
  useEffect(() => {
    if (saved.data && !result) {
      setResult({ mode: "draft", reply: null, whatBoostDid: [], madeBy: "ai", draft: saved.data.text, subject: saved.data.subject });
      setBody(saved.data.text);
      setSubject(saved.data.subject ?? "");
      if (saved.data.audience) setAudience(saved.data.audience);
      keep.setPhase("saved");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved.data]);

  const write = useMutation({
    mutationFn: ({ tweak, instruction, fresh }: { tweak?: Tweak; instruction?: string; fresh?: boolean }) =>
      writeWithBoost({
        mode: "draft",
        context: files.context,
        channel,
        audience: audience.trim() || null,
        goal: goal.trim() || null,
        tone: toneWords.trim() ? null : tone,
        toneWords: toneWords.trim() || null,
        length,
        lengthWords: lengthWords.trim() || null,
        text: start?.text ?? null,
        points: points?.length ? points : null,
        previous: fresh || !result || keep.phase === "discarded" ? null : body,
        tweak: tweak ?? null,
        instruction: instruction ?? null,
      }),
    onSuccess: (res, { fresh }) => {
      const first = !result || fresh || keep.phase === "discarded";
      setResult(res);
      setBody(res.draft ?? "");
      setSubject(res.subject ?? "");
      if (!points?.length || keep.phase === "discarded") setPoints(res.points ?? []);
      setPointsChanged(false);
      keep.setPhase(first ? "fresh" : "new");
      if (first) window.setTimeout(() => document.getElementById("draft-result")?.closest("section")?.scrollIntoView({ block: "nearest" }), 50);
    },
  });

  useEffect(() => {
    onCopyable(
      "draft",
      result && body.trim() && keep.phase !== "discarded" ? { text: body, note: channel === "email" ? t("Copied. Paste it into your email.") : t("Copied. Paste it into your message.") } : null,
    );
  }, [body, channel, keep.phase, onCopyable, result, t]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (keep.phase === "discarded") setPoints(null);
    write.mutate({ fresh: true });
  }

  function startOver() {
    setResult(null);
    setPoints(null);
    setBody("");
    setSubject("");
    keep.setPhase("fresh");
    window.setTimeout(() => goalRef.current?.focus(), 0);
  }

  const busyTweak = write.isPending ? write.variables?.tweak : undefined;
  const editing = keep.phase === "editing";

  return (
    <div className="write-layout">
      <form className="card stack" onSubmit={submit} aria-label={t("About the message")}>
        <div className="field">
          <label htmlFor="draft-goal" className="field__label">
            {t("What do you want to write?")}
          </label>
          <textarea ref={goalRef} id="draft-goal" className="input input--area" rows={5} value={goal} maxLength={1000} onChange={(e) => setGoal(e.target.value)} placeholder={t("For example: a short weekly update for my team")} />
          {start?.source && <p className="field__hint">{start.source}</p>}
        </div>
        <ChooseOrType id="draft-audience" label={t("Who is it for?")} options={audiences} value={audience} onChange={setAudience} />
        <div className="field">
          <label htmlFor="draft-channel" className="field__label">
            {t("Where will you send it?")}
          </label>
          <select id="draft-channel" className="input input--select" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
            {CHANNELS.map((c) => (
              <option key={c.value} value={c.value}>
                {t(c.label)}
              </option>
            ))}
          </select>
        </div>
        <Chips legend={t("Tone")} options={TONES} value={toneWords.trim() ? [] : [tone]} onChange={(v) => v[0] && (setTone(v[0]), setToneWords(""))} own={toneWords} onOwn={setToneWords} ownLabel={t("Or describe the tone yourself")} />
        <LengthPicker value={length} onChange={setLength} own={lengthWords} onOwn={setLengthWords} />
        <WriteFiles files={files} />
        <Button type="submit" variant="primary" className="btn--block" disabled={!aiOn || (!goal.trim() && !points?.length) || files.notes.reading} busy={write.isPending && Boolean(write.variables?.fresh)} busyLabel={t("Writing…")}>
          {t("Write a draft")}
        </Button>
      </form>

      <div className="stack">
        {write.isError && <WriteError error={write.error} />}
        {points && keep.phase !== "discarded" && (
          <>
            <Points
              points={points}
              onChange={(p) => {
                setPoints(p);
                setPointsChanged(true);
              }}
            />
            {pointsChanged && <p className="small muted">{t("Press Write a draft to use your points.")}</p>}
          </>
        )}
        {result && (
          <ResultCard id="draft-result" title={t("Draft")} status={keep.phase === "discarded" ? "" : phaseLabel(t, keep.phase, t("Written by Boost · not saved yet"))}>
            {keep.phase === "discarded" ? (
              <Discarded onNew={startOver}>
                <ChangeBox placeholder={t("Tell Boost what to change, e.g. 'mention the deadline'")} disabled={!aiOn} busy={write.isPending} onSend={(instruction) => write.mutate({ instruction, fresh: true })} />
              </Discarded>
            ) : (
              <>
                {channel === "email" && (
                  <div className="field">
                    <label htmlFor="draft-subject" className="field__label">
                      {t("Subject")}
                    </label>
                    <input id="draft-subject" className="input" value={subject} readOnly={!editing} onChange={(e) => setSubject(e.target.value)} />
                  </div>
                )}
                <GrowingText label={t("Message")} value={body} readOnly={!editing} onChange={setBody} className="draft-body" minRows={6} />
                <WhatBoostDid title={t("What Boost did")} items={result.whatBoostDid} />
                <Decide
                  phase={keep.phase}
                  useLabel={t("Use this draft")}
                  copyLabel={t("Copy draft")}
                  savedNote={t("Saved. Copy it into your email when you're ready.")}
                  busy={keep.busy}
                  onUse={() => keep.use(body, channel === "email" ? subject : null, audience)}
                  onEdit={() => keep.edit(body, subject)}
                  onSaveEdit={() => keep.use(body, channel === "email" ? subject : null, audience)}
                  onCancelEdit={() => keep.cancelEdit((b, s) => (setBody(b), setSubject(s)))}
                  onDiscard={keep.discard}
                  onUndo={keep.undo}
                  onCopy={async () => (await copy(body)) && toast(t("Copied. Paste it into your email."))}
                />
                <div className="row" role="group" aria-label={t("Change the draft")}>
                  {TWEAKS.map((x) => (
                    <Button key={x.value} size="sm" disabled={!aiOn || write.isPending || editing} busy={busyTweak === x.value} busyLabel={t("Changing…")} onClick={() => write.mutate({ tweak: x.value })}>
                      {t(x.label)}
                    </Button>
                  ))}
                </div>
                <ChangeBox placeholder={t("Tell Boost what to change, e.g. 'mention the deadline'")} disabled={!aiOn || editing} busy={write.isPending && Boolean(write.variables?.instruction)} onSend={(instruction) => write.mutate({ instruction })} />
              </>
            )}
          </ResultCard>
        )}
        {!result && !write.isPending && (
          <p className="card muted small">{t("Say what you want to write on the left, then press Write a draft. Boost lists your points first, so you can check the order.")}</p>
        )}
      </div>
    </div>
  );
}
