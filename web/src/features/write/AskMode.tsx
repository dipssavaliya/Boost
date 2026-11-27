import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "../../components/ui";
import { writeWithBoost, type Channel, type Tweak, type WriteLength, type WriteResult, type WriteTone } from "../../lib/assist";
import { useT } from "../../lib/i18n";
import { ChangeBox, Chips, ChooseOrType, GrowingText, LengthPicker, readerName, ResultCard, useAudiences, WhatBoostDid, WriteError } from "./parts";
import { CHANNELS, type ModeProps } from "./shared";
import { useWriteFiles, WriteFiles } from "./WriteFiles";

const TONES: { value: WriteTone; label: string }[] = [
  { value: "direct", label: "Polite and direct" },
  { value: "warm", label: "Warm" },
  { value: "formal", label: "Formal" },
];

const TWEAKS: { value: Tweak; label: string }[] = [
  { value: "shorter", label: "Shorter" },
  { value: "formal", label: "More formal" },
  { value: "clearer", label: "Clearer" },
];

const SURE_WORDS: Record<string, string> = { sure: "Sure", "fairly sure": "Fairly sure", "not sure": "Not sure" };

interface Line {
  from: "me" | "boost";
  text: string;
}

/** Ask for something: time, help or a change. Talk to Boost on the right; the draft updates as you go. */
export function AskMode({ aiOn, onCopyable, start }: ModeProps) {
  const t = useT();
  const audiences = useAudiences();
  const [goal, setGoal] = useState(start?.goal ?? "");
  const files = useWriteFiles(aiOn);
  const [audience, setAudience] = useState(start?.audience ?? "My manager");
  const [channel, setChannel] = useState<Channel>("email");
  const [tone, setTone] = useState<WriteTone>("direct");
  const [toneWords, setToneWords] = useState("");
  const [length, setLength] = useState<WriteLength>("short");
  const [lengthWords, setLengthWords] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [result, setResult] = useState<WriteResult | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState("");
  const [showRead, setShowRead] = useState(false);
  const goalRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (start?.goal) window.setTimeout(() => {
      const el = goalRef.current;
      if (!el) return;
      el.focus();
      if (el.value.endsWith(" ")) {
        el.setSelectionRange(el.value.length, el.value.length); // "Ask for more time on: " waits for the rest
      } else {
        // A whole starting text: the box shows all of it, from the first word.
        if (el.offsetParent !== null) el.style.height = `${el.scrollHeight + 2}px`;
        el.setSelectionRange(0, 0);
        el.scrollTop = 0;
      }
    }, 0);
  }, [start?.goal]);

  const write = useMutation({
    mutationFn: ({ tweak, instruction, fresh }: { tweak?: Tweak; instruction?: string; fresh?: boolean }) =>
      writeWithBoost({
        mode: "ask",
        context: files.context,
        channel,
        audience: audience.trim() || null,
        goal: goal.trim() || null,
        tone: toneWords.trim() ? null : tone,
        toneWords: toneWords.trim() || null,
        length,
        lengthWords: lengthWords.trim() || null,
        text: start?.text ?? null,
        previous: fresh || !result ? null : body,
        tweak: tweak ?? null,
        instruction: instruction ?? null,
      }),
    onSuccess: (res, { tweak }) => {
      const first = !result;
      setResult(res);
      setBody(res.draft ?? "");
      setSubject(res.subject ?? "");
      if (res.reply) setLines((l) => [...l, { from: "boost", text: res.reply as string }]);
      setStatus(first ? t("Written by Boost · edit freely") : t("New version just now · edit freely"));
      if (tweak) setShowRead(false);
    },
  });

  const name = readerName(audience);

  useEffect(() => {
    onCopyable(
      "ask",
      result && body.trim()
        ? { text: body, note: channel === "email" ? (name ? t("Copied. Paste it into your email to {name}.", { name }) : t("Copied. Paste it into your email.")) : t("Copied. Paste it into your message.") }
        : null,
    );
  }, [body, channel, name, onCopyable, result, t]);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (goal.trim()) setLines((l) => [...l, { from: "me", text: goal.trim() }]);
    write.mutate({ fresh: true });
  }

  function say(instruction: string) {
    setLines((l) => [...l, { from: "me", text: instruction }]);
    write.mutate({ instruction });
  }

  const busyTweak = write.isPending ? write.variables?.tweak : undefined;
  const readTitle = name ? t("How {name} might read it", { name }) : t("How they might read it");

  return (
    <div className="write-layout">
      <form className="card stack" onSubmit={submit} aria-label={t("About the message")}>
        <div className="field">
          <label htmlFor="ask-goal" className="field__label">
            {t("What do you want to happen?")}
          </label>
          <textarea ref={goalRef} id="ask-goal" className="input input--area" rows={4} value={goal} maxLength={1000} onChange={(e) => setGoal(e.target.value)} placeholder={t("For example: get 3 more days for the export feature")} />
          {start?.source && <p className="field__hint">{start.source}</p>}
        </div>
        <ChooseOrType id="ask-audience" label={t("Who is it for?")} options={audiences} value={audience} onChange={setAudience} placeholder={t("For example: My manager (Sam)")} />
        <div className="field">
          <label htmlFor="ask-channel" className="field__label">
            {t("Where will you send it?")}
          </label>
          <select id="ask-channel" className="input input--select" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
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
        <Button type="submit" variant="primary" className="btn--block" disabled={!aiOn || !goal.trim() || files.notes.reading} busy={write.isPending && Boolean(write.variables?.fresh)} busyLabel={t("Writing…")}>
          {result ? t("Write it again") : t("Write my message")}
        </Button>
      </form>

      <div className="stack">
        <section className="card stack-sm" aria-label={t("Talk to Boost about the message")}>
          {lines.length === 0 ? (
            <p className="muted small">{t("Say what you need on the left, or tell Boost here in your own words, for example: 'I need 3 more days for the export. I'm worried it sounds like I can't do my job.'")}</p>
          ) : (
            <ol className="chat__lines" aria-live="polite">
              {lines.map((l, i) => (
                <li key={i} className={`bubble bubble--${l.from}`}>
                  <span className="visually-hidden">{l.from === "me" ? t("You:") : t("Boost:")} </span>
                  {l.text}
                </li>
              ))}
            </ol>
          )}
          {write.isError && <WriteError error={write.error} />}
          <ChangeBox
            placeholder={result ? t("Tell Boost what to change, e.g. 'mention the test data'") : t("Tell Boost what you need, e.g. 'I need 3 more days for the export'")}
            disabled={!aiOn}
            busy={write.isPending && Boolean(write.variables?.instruction)}
            onSend={say}
          />
        </section>

        {result && (
          <ResultCard id="ask-result" title={t("Draft")} status={status}>
            {channel === "email" && (
              <div className="field">
                <label htmlFor="ask-subject" className="field__label">
                  {t("Subject")}
                </label>
                <input id="ask-subject" className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />
              </div>
            )}
            <GrowingText label={t("Message")} value={body} onChange={setBody} className="draft-body" minRows={6} />
            {showRead && result.howItMayRead ? (
              <div className="info-box">
                <p className="strong small">{readTitle}</p>
                <p className="small">
                  {result.howItMayRead} <span className="muted">{t("{sure} · this is a guess, not a fact.", { sure: t(SURE_WORDS[result.sure ?? "fairly sure"]) })}</span>
                </p>
              </div>
            ) : (
              <WhatBoostDid title={t("What Boost did")} items={result.whatBoostDid} />
            )}
            <div className="row" role="group" aria-label={t("Change the draft")}>
              {TWEAKS.map((x) => (
                <Button key={x.value} size="sm" disabled={!aiOn || write.isPending} busy={busyTweak === x.value} busyLabel={t("Changing…")} onClick={() => write.mutate({ tweak: x.value })}>
                  {t(x.label)}
                </Button>
              ))}
              {result.howItMayRead && (
                <Button size="sm" aria-pressed={showRead} onClick={() => setShowRead((v) => !v)}>
                  {name ? t("How might {name} read this?", { name }) : t("How might they read this?")}
                </Button>
              )}
            </div>
          </ResultCard>
        )}

        {result?.inPerson && result.inPerson.length > 0 && (
          <section className="card stack-sm" aria-labelledby="in-person-title">
            <h2 id="in-person-title" className="h3">
              {t("If you'd rather say it in person")}
            </h2>
            <ul className="bullets">
              {result.inPerson.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
