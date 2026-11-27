import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Button, LinkButton, LoadingState, Notice, PageHeader, StatusNote } from "../../components/ui";
import { useAssistStatus, type WriteMode } from "../../lib/assist";
import { useT } from "../../lib/i18n";
import { useMeeting, type Meeting } from "../../lib/meetings";
import { TEMPLATES } from "../support/content";
import { AskMode } from "./AskMode";
import { DraftMode } from "./DraftMode";
import { PrepareMode } from "./PrepareMode";
import { ReplyMode } from "./ReplyMode";
import { RewriteMode } from "./RewriteMode";
import { useCopy } from "./parts";
import type { Copyable, ModeProps } from "./shared";

const MODES: { value: WriteMode; label: string; copy: string }[] = [
  { value: "draft", label: "Draft something new", copy: "Copy draft" },
  { value: "rewrite", label: "Rewrite my text", copy: "Copy new version" },
  { value: "ask", label: "Ask for something", copy: "Copy draft" },
  { value: "reply", label: "Reply to a message", copy: "Copy reply" },
  { value: "prepare", label: "Prepare to talk", copy: "Copy plan" },
];

/** Which mode each Support template opens. */
const TEMPLATE_MODE: Record<string, WriteMode> = { accommodation: "ask", instructions: "ask", disclosure: "prepare", "sick-day": "draft" };

function meetingNotes(m: Meeting): string {
  const lines = [`Notes from the meeting "${m.title}" (${m.date}):`, ...m.summary.map((s) => `- ${s}`)];
  if (m.actions.length) lines.push("Action items:", ...m.actions.map((a) => `- ${a.text}${a.owner ? ` (for ${a.owner})` : ""}${a.due ? `, due ${a.due}` : ""}`));
  return lines.join("\n");
}

function isMode(value: string | null): value is WriteMode {
  return MODES.some((m) => m.value === value);
}

/** Write with Boost: draft, rewrite, ask, reply, or get ready to talk. */
export function WritePage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const status = useAssistStatus();
  const aiOn = Boolean(status.data?.aiOn);
  const copy = useCopy();
  const meetingId = params.get("meeting");
  const meeting = useMeeting(meetingId ?? undefined);
  const template = TEMPLATES.find((x) => x.slug === params.get("template"));
  const asked = params.get("mode");
  const mode: WriteMode = isMode(asked) ? asked : template ? (TEMPLATE_MODE[template.slug] ?? "ask") : "draft";
  const [copyable, setCopyable] = useState<Partial<Record<WriteMode, Copyable | null>>>({});
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    document.title = `${t("Write with Boost")} · Boost`;
  }, [t]);

  const onCopyable = useCallback((m: WriteMode, value: Copyable | null) => {
    setCopyable((cur) => (cur[m]?.text === value?.text && cur[m]?.note === value?.note ? cur : { ...cur, [m]: value }));
  }, []);

  const current = copyable[mode] ?? null;
  useEffect(() => setCopied(null), [mode, current?.text]);

  // Filled in from the link that opened this page.
  const start = useMemo<Record<WriteMode, ModeProps["start"]>>(() => {
    const none: Record<WriteMode, ModeProps["start"]> = { draft: null, rewrite: null, ask: null, reply: null, prepare: null };
    if (template) none[TEMPLATE_MODE[template.slug] ?? "ask"] = { goal: t(template.goal), audience: template.audience, source: t("From the template: {title}", { title: t(template.title) }) };
    if (params.get("goal") === "more-time") none.ask = { goal: t("Ask for more time on: "), audience: "My manager" };
    // "Email supervisor" on Wellbeing: a starting point for telling them you're overwhelmed, to change as you like.
    if (params.get("goal") === "overwhelmed")
      none.ask = {
        goal: t("Let my supervisor know I'm feeling overwhelmed today and finding it hard to keep up. Ask if we can look at my priorities together, and if some of my tasks can wait or have a later deadline. Suggest a short check-in today or tomorrow."),
        audience: "My manager",
        source: t("A starting point from Wellbeing. Change any words you like, then press Write my message."),
      };
    if (meeting.data) {
      const m = meeting.data;
      const asker = m.paragraphs.find((p) => p.tone?.label === "directive" && p.speaker)?.speaker ?? undefined;
      none.draft = { goal: t('A short follow-up after the meeting "{title}"', { title: m.title }), audience: asker, text: meetingNotes(m), source: t("Boost will use your notes from {title}.", { title: m.title }) };
    }
    return none;
  }, [meeting.data, params, t, template]);

  function pick(next: WriteMode) {
    const p = new URLSearchParams(params);
    p.set("mode", next);
    setParams(p, { replace: true });
  }

  const props = (m: WriteMode): ModeProps => ({ aiOn, onCopyable, start: start[m] });
  const copyLabel = MODES.find((m) => m.value === mode)!.copy;

  return (
    <div className="stack">
      <PageHeader
        title={t("Write with Boost")}
        description={t("Draft, rewrite or reply to emails and messages, or get ready for a conversation.")}
        actions={
          <>
            <LinkButton to="/support/templates">{t("Templates")}</LinkButton>
            <Button
              variant="primary"
              icon={copied ? "check" : undefined}
              disabled={!current}
              onClick={async () => {
                if (current && (await copy(current.text))) setCopied(current.note);
              }}
            >
              {copied ? t("Copied") : t(copyLabel)}
            </Button>
          </>
        }
      />
      <div className="seg seg--fit write-tabs" role="group" aria-label={t("What do you need?")}>
        {MODES.map((m) => (
          <button key={m.value} type="button" aria-pressed={mode === m.value} onClick={() => pick(m.value)}>
            {t(m.label)}
          </button>
        ))}
      </div>
      {copied && <StatusNote>{copied}</StatusNote>}
      {status.data && !aiOn && (
        <Notice tone="attention" title={t("Write with Boost needs the AI helper")}>
          {status.data.aiAvailable ? (
            <>
              <p>{t("You can turn it on in Settings, under Privacy → AI and speech.")}</p>
              <LinkButton to="/settings/privacy#ai" size="sm" icon="settings">
                {t("Open AI settings")}
              </LinkButton>
            </>
          ) : (
            t("The AI helper isn't set up on this Boost server yet.")
          )}
        </Notice>
      )}
      {meetingId && meeting.isLoading ? (
        <LoadingState label={t("Opening the meeting notes")} />
      ) : (
        <>
          <div hidden={mode !== "draft"}>
            <DraftMode {...props("draft")} />
          </div>
          <div hidden={mode !== "rewrite"}>
            <RewriteMode {...props("rewrite")} />
          </div>
          <div hidden={mode !== "ask"}>
            <AskMode {...props("ask")} />
          </div>
          <div hidden={mode !== "reply"}>
            <ReplyMode {...props("reply")} />
          </div>
          <div hidden={mode !== "prepare"}>
            <PrepareMode {...props("prepare")} />
          </div>
        </>
      )}
    </div>
  );
}
