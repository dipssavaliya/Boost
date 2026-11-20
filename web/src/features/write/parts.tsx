import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, Icon, IconButton, LinkButton, Notice, useToast } from "../../components/ui";
import { ApiError, errorMessage } from "../../lib/api";
import { useDraftKeeper, type WriteMode } from "../../lib/assist";
import { useLiveText } from "../../lib/liveText";
import { useT } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { AUDIENCES } from "./shared";

/** A problem from Write with Boost. When the AI helper is off, a button goes straight to where it is turned on. */
export function WriteError({ error }: { error: unknown }) {
  const t = useT();
  const helperOff = error instanceof ApiError && error.code === "helper_off";
  return (
    <Notice tone="error">
      <p>{errorMessage(error)}</p>
      {helperOff && (
        <LinkButton to="/settings/privacy#ai" size="sm" icon="settings">
          {t("Open AI settings")}
        </LinkButton>
      )}
    </Notice>
  );
}

/** The usual readers, with the mentor's name when there is one. */
export function useAudiences(): string[] {
  const { profile } = useSession();
  const mentor = profile?.mentor?.name.split(" ")[0];
  return AUDIENCES.map((a) => (a === "My mentor" && mentor ? `My mentor (${mentor})` : a));
}

/** A list to pick from, with "Type my own…" at the end for anything else. */
export function ChooseOrType({ id, label, options, value, onChange, placeholder }: { id: string; label: string; options: string[]; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const t = useT();
  const known = options.includes(value);
  const [typing, setTyping] = useState(!known && value !== "");
  useEffect(() => {
    if (value && !options.includes(value)) setTyping(true);
  }, [value, options]);
  const own = useRef<HTMLInputElement>(null);
  return (
    <div className="field">
      <label htmlFor={id} className="field__label">
        {label}
      </label>
      <select
        id={id}
        className="input input--select"
        value={typing ? "__own" : value}
        onChange={(e) => {
          if (e.target.value === "__own") {
            setTyping(true);
            onChange("");
            window.setTimeout(() => own.current?.focus(), 0);
          } else {
            setTyping(false);
            onChange(e.target.value);
          }
        }}
      >
        {!value && !typing && <option value="">{t("Choose…")}</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {t(o)}
          </option>
        ))}
        <option value="__own">{t("Type my own…")}</option>
      </select>
      {typing && <input ref={own} className="input" aria-label={t("{label} (your own words)", { label })} value={value} maxLength={80} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}

/** Choice chips: one at a time, or several. An "own words" field sits under them. */
export function Chips<T extends string>({
  legend,
  options,
  value,
  onChange,
  multi,
  own,
  onOwn,
  ownLabel,
}: {
  legend: string;
  options: { value: T; label: string }[];
  value: T[];
  onChange: (v: T[]) => void;
  multi?: boolean;
  own?: string;
  onOwn?: (v: string) => void;
  ownLabel?: string;
}) {
  const t = useT();
  const id = useId();
  return (
    <fieldset className="fieldset chips-field">
      <legend className="field__label">{legend}</legend>
      <div className="row chip-row">
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              className="toggle-chip"
              aria-pressed={on}
              onClick={() => onChange(multi ? (on ? value.filter((v) => v !== o.value) : [...value, o.value]) : on ? [] : [o.value])}
            >
              {t(o.label)}
            </button>
          );
        })}
      </div>
      {onOwn && (
        <>
          <label htmlFor={`${id}-own`} className="visually-hidden">
            {ownLabel}
          </label>
          <input id={`${id}-own`} className="input" value={own ?? ""} maxLength={120} placeholder={ownLabel} onChange={(e) => onOwn(e.target.value)} />
        </>
      )}
    </fieldset>
  );
}

/** Short / Medium / Detailed, or a length in your own words. */
export function LengthPicker<T extends string>({ value, onChange, own, onOwn }: { value: T; onChange: (v: T) => void; own: string; onOwn: (v: string) => void }) {
  const t = useT();
  const options = [
    ["short", t("Short")],
    ["medium", t("Medium")],
    ["detailed", t("Detailed")],
  ] as const;
  return (
    <fieldset className="fieldset chips-field">
      <legend className="field__label">{t("Length")}</legend>
      <div className="seg seg--fit" role="group">
        {options.map(([v, label]) => (
          <button key={v} type="button" aria-pressed={value === v && !own.trim()} onClick={() => (onChange(v as T), onOwn(""))}>
            {label}
          </button>
        ))}
      </div>
      <input className="input" aria-label={t("Or type your own length")} value={own} maxLength={80} placeholder={t("Or type your own length")} onChange={(e) => onOwn(e.target.value)} />
    </fieldset>
  );
}

/** Say it instead of typing. The words show up as you speak and are added when you stop. */
export function VoiceButton({ onText, label }: { onText: (text: string) => void; label?: string }) {
  const t = useT();
  const toast = useToast();
  const live = useLiveText({
    limit: 3 * 60,
    onFinal: (words) => {
      if (words.trim()) onText(words.trim());
      else toast(t("Boost didn't hear any words. Try again a little closer to the microphone."), "error");
    },
  });
  const recording = live.state === "recording";
  useEffect(() => {
    if (live.error) toast(t(live.error), "error");
  }, [live.error, t, toast]);
  return (
    <>
      <IconButton
        icon={recording ? "stop" : "mic"}
        className={`mic-button${recording ? " is-recording" : ""}`}
        label={recording ? t("Stop and add what I said") : (label ?? t("Say it instead of typing"))}
        aria-pressed={recording}
        disabled={live.finishing || live.state === "asking"}
        onClick={() => (recording ? live.stop() : live.start())}
      />
      {(recording || live.finishing) && (
        <p className="small muted live-words" aria-live="polite">
          {live.finishing ? t("Writing out what you said…") : live.partial || t("Listening…")}
        </p>
      )}
    </>
  );
}

/** "Tell Boost what to change", with a microphone and Send. */
export function ChangeBox({ placeholder, onSend, busy, disabled }: { placeholder: string; onSend: (text: string) => void; busy?: boolean; disabled?: boolean }) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState("");
  function send(e: FormEvent) {
    e.preventDefault();
    const words = text.trim();
    if (!words) return;
    onSend(words);
    setText("");
  }
  return (
    <form className="change-box" onSubmit={send}>
      <label htmlFor={id} className="visually-hidden">
        {t("Tell Boost what to change")}
      </label>
      <input id={id} className="input" value={text} maxLength={500} disabled={disabled} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />
      <VoiceButton onText={(words) => setText((cur) => (cur.trim() ? `${cur.trim()} ${words}` : words))} label={t("Say what to change")} />
      <Button type="submit" disabled={disabled || !text.trim()} busy={busy} busyLabel={t("Writing…")}>
        {t("Send")}
      </Button>
    </form>
  );
}

/** The dashed box every suggestion from Boost sits in, with what state it is in. */
export function ResultCard({ id, title, status, children, className }: { id: string; title: string; status: string; children: ReactNode; className?: string }) {
  return (
    <section className={["preview", "stack-sm", className].filter(Boolean).join(" ")} aria-labelledby={id} tabIndex={-1}>
      <div className="card-head">
        <h2 id={id}>{title}</h2>
        <p className="made-by" aria-live="polite">
          {status}
        </p>
      </div>
      {children}
    </section>
  );
}

export function WhatBoostDid({ title, items, list }: { title: string; items: string[]; list?: boolean }) {
  if (!items.length) return null;
  return (
    <div className="info-box">
      <p className="strong small">{title}</p>
      {list ? (
        <ul className="bullets small">
          {items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      ) : (
        <p className="small">{items.join(" · ")}</p>
      )}
    </div>
  );
}

/** Where a suggestion is: just written, a new version, saved, being edited, or turned down. */
export type Phase = "fresh" | "new" | "saved" | "editing" | "discarded";

export function phaseLabel(t: ReturnType<typeof useT>, phase: Phase, fresh: string): string {
  if (phase === "new") return t("New version just now · not saved yet");
  if (phase === "saved") return t("Saved");
  if (phase === "editing") return t("Editing · not saved yet");
  return fresh;
}

/** Use / Edit / No thanks, and what each one turns into. */
export function Decide({
  phase,
  useLabel,
  copyLabel,
  savedNote,
  busy,
  onUse,
  onEdit,
  onSaveEdit,
  onCancelEdit,
  onDiscard,
  onUndo,
  onCopy,
}: {
  phase: Phase;
  useLabel: string;
  copyLabel: string;
  savedNote: string;
  busy?: boolean;
  onUse: () => void;
  onEdit: () => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onDiscard: () => void;
  onUndo: () => void;
  onCopy: () => void;
}) {
  const t = useT();
  if (phase === "saved")
    return (
      <div className="row decide">
        <Button icon="copy" onClick={onCopy}>
          {copyLabel}
        </Button>
        <p className="small tone-done strong" role="status">
          <Icon name="check" size={16} /> {savedNote}
        </p>
        <button type="button" className="link-button strong" disabled={busy} onClick={onUndo}>
          {t("Undo")}
        </button>
      </div>
    );
  if (phase === "editing")
    return (
      <div className="row decide">
        <Button variant="primary" busy={busy} onClick={onSaveEdit}>
          {t("Save changes")}
        </Button>
        <Button onClick={onCancelEdit}>{t("Cancel")}</Button>
      </div>
    );
  return (
    <div className="row decide">
      <Button variant="primary" busy={busy} onClick={onUse}>
        {useLabel}
      </Button>
      <Button onClick={onEdit}>{t("Edit")}</Button>
      <button type="button" className="link-button strong muted-link" onClick={onDiscard}>
        {t("No thanks")}
      </button>
    </div>
  );
}

export function Discarded({ onNew, children }: { onNew: () => void; children?: ReactNode }) {
  const t = useT();
  return (
    <div className="stack-sm">
      <p role="status">{t("Discarded. Nothing was saved.")}</p>
      <button type="button" className="link-button strong" style={{ justifySelf: "start" }} onClick={onNew}>
        {t("Write a new one")}
      </button>
      {children}
    </div>
  );
}

/** A text box that grows with its text, for editing a suggestion in place. */
export function GrowingText({ value, onChange, label, readOnly, className, minRows = 3 }: { value: string; onChange?: (v: string) => void; label: string; readOnly?: boolean; className?: string; minRows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || el.offsetParent === null) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  });
  // Hidden tabs have no size yet; measure again when the box comes into view.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = 0;
    const watch = new ResizeObserver(([entry]) => {
      if (Math.abs(entry.contentRect.width - width) < 1) return;
      width = entry.contentRect.width;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <textarea
      ref={ref}
      className={["input", "input--area", "growing", className].filter(Boolean).join(" ")}
      aria-label={label}
      rows={minRows}
      value={value}
      readOnly={readOnly}
      onChange={(e) => onChange?.(e.target.value)}
    />
  );
}

/** "Sam" from "My manager (Sam)" or "Sam"; null for "My team". */
export function readerName(audience: string): string | null {
  const inBrackets = audience.match(/\(([^)]+)\)/);
  if (inBrackets) return inBrackets[1].trim().split(" ")[0];
  const plain = audience.trim();
  if (!plain || /^(my|a|an|the)\s/i.test(plain) || plain.toUpperCase() === plain) return null;
  return plain.split(" ")[0];
}

/** "Manager" from "My manager", "Team" from "My team": who is talking, when there's no name. */
export function roleName(audience: string): string {
  const role = audience.replace(/\(.*\)/, "").replace(/^(my|a|an|the)\s+/i, "").trim();
  return role ? role.charAt(0).toUpperCase() + role.slice(1) : "";
}

/** Copy to the clipboard and say so; returns whether it worked. */
export function useCopy() {
  const t = useT();
  const toast = useToast();
  return async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      toast(t("Copying didn't work here. Select the text and copy it instead."), "error");
      return false;
    }
  };
}

/**
 * Use / Edit / No thanks for one mode. "Use" keeps the version on Boost's server, so it is still here
 * next time; Undo forgets it again.
 */
export function useKeep(mode: WriteMode) {
  const keeper = useDraftKeeper(mode);
  const toast = useToast();
  const [phase, setPhase] = useState<Phase>("fresh");
  const before = useRef<{ phase: Phase; subject: string; body: string } | null>(null);
  const fail = (err: unknown) => toast(errorMessage(err), "error");
  return {
    phase,
    setPhase,
    busy: keeper.save.isPending || keeper.forget.isPending,
    use: (body: string, subject?: string | null, audience?: string | null) =>
      keeper.save.mutate({ text: body, subject: subject || null, audience: audience || null }, { onSuccess: () => setPhase("saved"), onError: fail }),
    undo: () => keeper.forget.mutate(undefined, { onSuccess: () => setPhase("fresh"), onError: fail }),
    edit: (body: string, subject = "") => {
      before.current = { phase, subject, body };
      setPhase("editing");
    },
    cancelEdit: (restore: (body: string, subject: string) => void) => {
      if (before.current) restore(before.current.body, before.current.subject);
      setPhase(before.current?.phase ?? "fresh");
    },
    discard: () => {
      if (phase === "saved") keeper.forget.mutate(undefined, { onError: fail });
      setPhase("discarded");
    },
  };
}
