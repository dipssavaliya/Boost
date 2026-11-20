import { useId, useRef, useState, type FormEvent } from "react";
import { Button, Checkbox, Icon, type IconName } from "../../components/ui";
import { clock, dayShort, zoneDay, zoneMinute } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { COLOURS, type Colour } from "../../lib/tasks";

export const TASK_ICONS: { value: string; icon: IconName; label: string }[] = [
  { value: "envelope", icon: "envelope", label: "Envelope" },
  { value: "document", icon: "document", label: "Document" },
  { value: "phone", icon: "phone", label: "Phone" },
  { value: "code", icon: "code", label: "Code" },
  { value: "book", icon: "book", label: "Book" },
  { value: "people", icon: "people", label: "People" },
];

export function Segmented<T extends string>({
  legend,
  value,
  options,
  onChange,
  hint,
}: {
  legend: string;
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  hint?: string;
}) {
  return (
    <fieldset className="fieldset">
      <legend className="field__label">{legend}</legend>
      <div className="seg" role="group">
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
      {hint && <p className="field__hint field__hint--accent">{hint}</p>}
    </fieldset>
  );
}

export function ColourIconPicker({
  colour,
  icon,
  onChange,
  icons = TASK_ICONS,
}: {
  colour: Colour | null;
  icon: string | null;
  onChange: (changes: { colour?: Colour | null; icon?: string | null }) => void;
  icons?: { value: string; icon: IconName; label: string }[];
}) {
  const t = useT();
  return (
    <fieldset className="fieldset">
      <legend className="field__label">{t("Colour and icon")}</legend>
      <div className="row swatch-btns">
        {COLOURS.map((c) => (
          <button key={c.value} type="button" className={`swatch-btn swatch--${c.value}`} aria-label={t(c.label)} aria-pressed={colour === c.value} onClick={() => onChange({ colour: colour === c.value ? null : c.value })} />
        ))}
      </div>
      <div className="row icon-choices">
        {icons.map((i) => (
          <button key={i.value} type="button" className="icon-choice" aria-label={t("{name} icon", { name: t(i.label) })} aria-pressed={icon === i.value} onClick={() => onChange({ icon: icon === i.value ? null : i.value })}>
            <Icon name={i.icon} size={18} />
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function TagEditor({ tags, onChange, label }: { tags: string[]; onChange: (tags: string[]) => void; label?: string }) {
  const t = useT();
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const id = useId();
  function add(e?: FormEvent) {
    e?.preventDefault();
    const tag = value.trim().replace(/^#/, "").toLowerCase().replace(/\s+/g, "-");
    if (tag && !tags.includes(tag)) onChange([...tags, tag]);
    setValue("");
    setOpen(false);
  }
  return (
    <div className="field">
      <span className="field__label">{label ?? t("Tags")}</span>
      <div className="row tag-row">
        {tags.map((tag) => (
          <span key={tag} className="chip chip--outline">
            #{tag}
            <button type="button" aria-label={t("Remove tag {tag}", { tag })} onClick={() => onChange(tags.filter((x) => x !== tag))}>
              ×
            </button>
          </span>
        ))}
        {open ? (
          <span className="row tag-row">
            <label htmlFor={id} className="visually-hidden">
              {t("New tag")}
            </label>
            <input
              id={id}
              className="input input--sm tag-input"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") add(e);
                if (e.key === "Escape") setOpen(false);
              }}
              autoFocus
              maxLength={30}
              placeholder="#"
            />
            <Button size="sm" onClick={() => add()}>
              {t("Add tag")}
            </Button>
          </span>
        ) : (
          <button type="button" className="link-button strong" onClick={() => setOpen(true)}>
            + {t("Tag")}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Shows a value the friendly way ("Thu, Oct 22", "10:00") and opens the computer's own date or time
 * picker when pressed. Where the picker can't be opened from a button, the plain field shows instead.
 */
export function PickerField({
  label,
  type,
  value,
  display,
  onChange,
  min,
  hideLabel = false,
}: {
  label: string;
  type: "date" | "time" | "datetime-local";
  value: string;
  display: string;
  onChange: (value: string) => void;
  min?: string;
  hideLabel?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const [plain, setPlain] = useState(false);
  function open() {
    const input = ref.current;
    if (!input) return;
    try {
      if (typeof input.showPicker === "function") {
        input.showPicker();
        return;
      }
    } catch {
      // Some browsers refuse; the plain field below works everywhere.
    }
    setPlain(true);
    window.setTimeout(() => ref.current?.focus(), 0);
  }
  return (
    <div className="field picker">
      <label className={hideLabel ? "visually-hidden" : "field__label"} htmlFor={plain ? id : `${id}-btn`}>
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        type={type}
        className={plain ? "input" : "picker__native"}
        value={value}
        min={min}
        onChange={(e) => onChange(e.target.value)}
        tabIndex={plain ? 0 : -1}
        aria-hidden={plain ? undefined : true}
        onBlur={() => setPlain(false)}
      />
      {!plain && (
        <button id={`${id}-btn`} type="button" className="input picker__button" onClick={open}>
          {display}
        </button>
      )}
    </div>
  );
}

export function MinutesField({ label, value, placeholder, onChange }: { label: string; value: number | null; placeholder?: number | null; onChange: (v: number | null) => void }) {
  const id = useId();
  const t = useT();
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <span className="input input--suffix">
        <input id={id} type="number" min={1} max={720} placeholder={placeholder ? String(placeholder) : ""} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} />
        <span aria-hidden="true">{t("min")}</span>
      </span>
    </div>
  );
}

export const REMINDER_CHOICES = [0, 15, 60, 180, 1440, 2880, 10080];

/** "1 hour before", "1 day before", or "At 9:00" for a reminder at the time itself. */
export function reminderLabel(t: ReturnType<typeof useT>, minutes: number, at: number | null): string {
  if (minutes === 0) return at != null ? t("At {time}", { time: clock(at) }) : t("At the time");
  if (minutes % 10080 === 0) return minutes === 10080 ? t("1 week before") : t("{n} weeks before", { n: minutes / 10080 });
  if (minutes % 1440 === 0) return minutes === 1440 ? t("1 day before") : t("{n} days before", { n: minutes / 1440 });
  if (minutes % 60 === 0) return minutes === 60 ? t("1 hour before") : t("{n} hours before", { n: minutes / 60 });
  return t("{n} minutes before", { n: minutes });
}

/** Reminder chips with "+ Reminder", and the email choice. */
export function ReminderChips({
  reminders,
  onChange,
  at,
  email,
  onEmail,
  canRemind,
}: {
  reminders: number[];
  onChange: (r: number[]) => void;
  /** The minute of the day a reminder "at the time" means, for its label. */
  at: number | null;
  email: boolean;
  onEmail: (on: boolean) => void;
  /** False when there's nothing to count back from (no deadline and no start time). */
  canRemind: boolean;
}) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const unused = REMINDER_CHOICES.filter((m) => !reminders.includes(m));
  if (!canRemind) return <p className="field__hint">{t("Add a deadline or a start time to set reminders.")}</p>;
  return (
    <>
      <div className="row tag-row">
        {reminders.map((m) => (
          <span key={m} className="chip chip--accent">
            {reminderLabel(t, m, at)}
            <button type="button" aria-label={t("Remove the reminder {when}", { when: reminderLabel(t, m, at) })} onClick={() => onChange(reminders.filter((r) => r !== m))}>
              ×
            </button>
          </span>
        ))}
        {adding ? (
          <select
            className="input input--select input--sm"
            aria-label={t("When to remind you")}
            defaultValue=""
            autoFocus
            onBlur={() => setAdding(false)}
            onChange={(e) => {
              if (e.target.value !== "") onChange([...reminders, Number(e.target.value)].sort((a, b) => b - a));
              setAdding(false);
            }}
          >
            <option value="">{t("Pick a time…")}</option>
            {unused.map((m) => (
              <option key={m} value={m}>
                {reminderLabel(t, m, at)}
              </option>
            ))}
          </select>
        ) : (
          unused.length > 0 && (
            <button type="button" className="link-button strong" onClick={() => setAdding(true)}>
              + {t("Reminder")}
            </button>
          )
        )}
      </div>
      <Checkbox label={t("Also send reminders by email")} checked={email} onChange={onEmail} />
    </>
  );
}

/** "Fri, Oct 23 at 9:00" */
export function deadlineText(t: ReturnType<typeof useT>, iso: string | null): string {
  if (!iso) return t("No deadline");
  return t("{day} at {time}", { day: dayShort(zoneDay(iso)), time: clock(zoneMinute(iso)) });
}
