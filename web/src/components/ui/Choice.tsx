import { useId, type ReactNode } from "react";
import { tr } from "../../lib/format";

/**
 * On/off setting. A real button with role="switch", the state written in words ("On"/"Off")
 * so it never relies on colour or position alone.
 */
export function Switch({
  label,
  description,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  description?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="switch-row">
      <div className="switch-row__text">
        <span className="switch-row__label" id={`${id}-label`}>
          {label}
        </span>
        {description && (
          <span className="switch-row__description" id={`${id}-desc`}>
            {description}
          </span>
        )}
      </div>
      <button
        type="button"
        role="switch"
        className="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={description ? `${id}-desc` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="switch__track" aria-hidden="true">
          <span className="switch__thumb" />
        </span>
        <span className="switch__state" aria-hidden="true">
          {checked ? tr("On") : tr("Off")}
        </span>
      </button>
    </div>
  );
}

/** A small set of choices shown side by side (native radio buttons, so arrow keys work). */
export function ChoiceGroup<T extends string | number>({
  legend,
  hideLegend,
  hint,
  name,
  value,
  options,
  onChange,
}: {
  legend: string;
  hideLegend?: boolean;
  hint?: string;
  name: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <fieldset className="choice-group" aria-describedby={hint ? `${id}-hint` : undefined}>
      <legend className={hideLegend ? "visually-hidden" : "field__label"}>{legend}</legend>
      {hint && (
        <p className="field__hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      <div className="choice-group__options">
        {options.map((o) => (
          <label key={String(o.value)} className="choice">
            <input type="radio" name={name} value={String(o.value)} checked={o.value === value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Checkbox({ label, checked, onChange, disabled, describedBy }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; describedBy?: string }) {
  return (
    <label className="checkbox">
      <input type="checkbox" checked={checked} disabled={disabled} aria-describedby={describedBy} onChange={(e) => onChange(e.target.checked)} />
      <span className="checkbox__label">{label}</span>
    </label>
  );
}

/**
 * A setting on one line: words on the left, a checkbox on the right (as in Settings).
 * The whole row is the label, so it's a big target.
 */
export function CheckRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="check-row">
      <label className="check-row__label" htmlFor={id}>
        <span className="check-row__text">
          <span className="check-row__title">{label}</span>
          {description && (
            <span className="check-row__description" id={`${id}-desc`}>
              {description}
            </span>
          )}
        </span>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-describedby={description ? `${id}-desc` : undefined}
          onChange={(e) => onChange(e.target.checked)}
        />
      </label>
      {children && <div className="check-row__extra">{children}</div>}
    </div>
  );
}

/** Radio buttons drawn as cards (Appearance, app icon). */
export function CardChoice<T extends string>({
  legend,
  name,
  value,
  options,
  onChange,
  className,
}: {
  legend: string;
  name: string;
  value: T;
  options: { value: T; label: string; preview: ReactNode }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <fieldset className={["card-choice", className].filter(Boolean).join(" ")}>
      <legend className="field__label">{legend}</legend>
      <div className="card-choice__options">
        {options.map((o) => (
          <label key={o.value} className="card-choice__option">
            {o.preview}
            <span className="card-choice__name">
              <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
              <span>{o.label}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
