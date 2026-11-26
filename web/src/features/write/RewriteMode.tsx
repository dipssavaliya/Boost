import { useMutation } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Checkbox, useToast } from "../../components/ui";
import { useSavedDraft, writeWithBoost, type Sound, type Tweak, type WriteResult } from "../../lib/assist";
import { useT } from "../../lib/i18n";
import { ChangeBox, Chips, ChooseOrType, Decide, Discarded, GrowingText, phaseLabel, ResultCard, useAudiences, useCopy, useKeep, WhatBoostDid, WriteError } from "./parts";
import type { ModeProps } from "./shared";
import { useWriteFiles, WriteFiles } from "./WriteFiles";

const SOUNDS: { value: Sound; label: string }[] = [
  { value: "formal", label: "More formal" },
  { value: "softer", label: "Softer" },
  { value: "direct", label: "More direct" },
  { value: "shorter", label: "Shorter" },
  { value: "clearer", label: "Clearer" },
];

/** Rewrite my text: your words on the left, a clearer version on the right, and what changed. */
export function RewriteMode({ aiOn, onCopyable, start }: ModeProps) {
  const t = useT();
  const toast = useToast();
  const copy = useCopy();
  const audiences = useAudiences();
  const saved = useSavedDraft("rewrite");
  const keep = useKeep("rewrite");
  const [text, setText] = useState(start?.text ?? "");
  const files = useWriteFiles(aiOn);
  const [sounds, setSounds] = useState<Sound[]>(["clearer"]);
  const [own, setOwn] = useState("");
  const [audience, setAudience] = useState(start?.audience ?? "My manager");
  const [keepWords, setKeepWords] = useState(true);
  const [original, setOriginal] = useState("");
  const [result, setResult] = useState<WriteResult | null>(null);
  const [body, setBody] = useState("");
  const [wordByWord, setWordByWord] = useState(false);

  useEffect(() => {
    if (saved.data && !result) {
      setResult({ mode: "rewrite", reply: null, whatBoostDid: [], madeBy: "ai", draft: saved.data.text, changes: [], words: [] });
      setBody(saved.data.text);
      if (saved.data.audience) setAudience(saved.data.audience);
      keep.setPhase("saved");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved.data]);

  const write = useMutation({
    mutationFn: ({ tweak, instruction, fresh }: { tweak?: Tweak; instruction?: string; fresh?: boolean }) =>
      writeWithBoost({
        mode: "rewrite",
        context: files.context,
        text: (fresh ? text : original || text).trim(),
        sounds,
        toneWords: own.trim() || null,
        audience: audience.trim() || null,
        keepWords,
        previous: fresh || !result || tweak === "again" ? null : body,
        tweak: tweak ?? null,
        instruction: instruction ?? null,
      }),
    onSuccess: (res, { fresh }) => {
      const first = !result || fresh || keep.phase === "discarded";
      if (fresh || !original) setOriginal(text.trim());
      setResult(res);
      setBody(res.draft ?? "");
      keep.setPhase(first ? "fresh" : "new");
    },
  });

  useEffect(() => {
    onCopyable("rewrite", result && body.trim() && keep.phase !== "discarded" ? { text: body, note: t("Copied. Paste it where you were writing.") } : null);
  }, [body, keep.phase, onCopyable, result, t]);

  function submit(e: FormEvent) {
    e.preventDefault();
    setWordByWord(false);
    write.mutate({ fresh: true });
  }

  const editing = keep.phase === "editing";
  const busyTweak = write.isPending ? write.variables?.tweak : undefined;
  const changed = keep.phase === "new";

  return (
    <div className="write-layout">
      <form className="card stack" onSubmit={submit} aria-label={t("Your text")}>
        <div className="field">
          <label htmlFor="rewrite-text" className="field__label">
            {t("Paste your text")}
          </label>
          <textarea id="rewrite-text" className="input input--area" rows={7} value={text} maxLength={6000} onChange={(e) => setText(e.target.value)} />
        </div>
        <Chips legend={t("How should it sound?")} options={SOUNDS} value={sounds} onChange={setSounds} multi own={own} onOwn={setOwn} ownLabel={t("Or say how, in your own words")} />
        <ChooseOrType id="rewrite-audience" label={t("Who will read it?")} options={audiences} value={audience} onChange={setAudience} />
        <Checkbox label={t("Keep my own words where I can")} checked={keepWords} onChange={setKeepWords} />
        <WriteFiles files={files} />
        <Button type="submit" variant="primary" className="btn--block" disabled={!aiOn || !text.trim() || files.notes.reading} busy={write.isPending && Boolean(write.variables?.fresh)} busyLabel={t("Rewriting…")}>
          {t("Rewrite")}
        </Button>
      </form>

      <div className="stack">
        {write.isError && <WriteError error={write.error} />}
        {result ? (
          <ResultCard id="rewrite-result" title={t("Before and after")} status={keep.phase === "discarded" ? "" : phaseLabel(t, keep.phase, t("Rewritten by Boost · not saved yet"))}>
            {keep.phase === "discarded" ? (
              <Discarded onNew={() => (setResult(null), setBody(""), keep.setPhase("fresh"), document.getElementById("rewrite-text")?.focus())}>
                <ChangeBox placeholder={t("Tell Boost what to change, e.g. 'keep my first sentence'")} disabled={!aiOn} busy={write.isPending} onSend={(instruction) => write.mutate({ instruction, fresh: true })} />
              </Discarded>
            ) : (
              <>
                <div className="before-after">
                  {original && (
                    <div className="stack-sm">
                      <p className="eyebrow">{t("Your text")}</p>
                      <p className="before-after__was">{original}</p>
                    </div>
                  )}
                  <div className="stack-sm">
                    <p className="eyebrow tone-accent">{t("New version")}</p>
                    <GrowingText label={t("New version")} value={body} readOnly={!editing} onChange={setBody} className="before-after__now" minRows={5} />
                  </div>
                </div>
                {wordByWord && result.words?.length ? (
                  <div className="info-box">
                    <p className="strong small">{t("Word by word")}</p>
                    <ul className="word-changes small">
                      {result.words.map((w, i) => (
                        <li key={i}>
                          <del>{w.was === "(nothing)" ? t("(nothing)") : w.was}</del> <span aria-hidden="true">→</span>
                          <span className="visually-hidden">{t("became")}</span> <strong>{w.now}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <WhatBoostDid title={t("What changed")} items={result.changes ?? []} list />
                )}
                <Decide
                  phase={keep.phase}
                  useLabel={t("Use this version")}
                  copyLabel={t("Copy new version")}
                  savedNote={t("Saved. Your text on the left is now the new version.")}
                  busy={keep.busy}
                  onUse={() => {
                    keep.use(body, null, audience);
                    setText(body);
                  }}
                  onEdit={() => keep.edit(body)}
                  onSaveEdit={() => {
                    keep.use(body, null, audience);
                    setText(body);
                  }}
                  onCancelEdit={() => keep.cancelEdit((b) => setBody(b))}
                  onDiscard={keep.discard}
                  onUndo={() => {
                    keep.undo();
                    if (original) setText(original);
                  }}
                  onCopy={async () => (await copy(body)) && toast(t("Copied. Paste it where you were writing."))}
                />
                <div className="row" role="group" aria-label={t("Change the new version")}>
                  <Button size="sm" disabled={!aiOn || write.isPending || editing} busy={busyTweak === "again"} busyLabel={t("Trying again…")} onClick={() => write.mutate({ tweak: "again" })}>
                    {t("Try again")}
                  </Button>
                  <Button size="sm" disabled={!aiOn || write.isPending || editing} busy={busyTweak === "even-shorter"} busyLabel={t("Changing…")} onClick={() => write.mutate({ tweak: "even-shorter" })}>
                    {t("Even shorter")}
                  </Button>
                  {(result.words?.length ?? 0) > 0 && (
                    <Button size="sm" aria-pressed={wordByWord} onClick={() => setWordByWord((v) => !v)}>
                      {wordByWord ? t("Show what changed") : t("Show changes word by word")}
                    </Button>
                  )}
                </div>
                <ChangeBox placeholder={t("Tell Boost what to change, e.g. 'keep my first sentence'")} disabled={!aiOn || editing} busy={write.isPending && Boolean(write.variables?.instruction)} onSend={(instruction) => write.mutate({ instruction })} />
                {keep.phase !== "saved" && <p className="small muted">{changed ? t("Your original text stays on the left until you choose a version.") : t("Your original text stays here until you choose a version.")}</p>}
              </>
            )}
          </ResultCard>
        ) : (
          !write.isPending && <p className="card muted small">{t("Paste your text on the left, pick how it should sound, then press Rewrite. You'll see your text and the new version side by side.")}</p>
        )}
      </div>
    </div>
  );
}
