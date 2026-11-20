import type { ReactNode } from "react";
import { Icon } from "./Icon";

type Tone = "info" | "success" | "attention" | "error";

/**
 * A calm inline message. Errors are announced immediately (role="alert");
 * everything else politely (role="status"), so screen readers aren't interrupted.
 */
export function Notice({ tone = "info", title, children, action }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={`notice notice--${tone}`} role={tone === "error" ? "alert" : "status"}>
      <Icon name={tone === "success" ? "check" : "info"} />
      <div className="notice__body">
        {title && <p className="notice__title">{title}</p>}
        {children && <div className="notice__text">{children}</div>}
        {action && <div className="notice__action">{action}</div>}
      </div>
    </div>
  );
}

/** Small text label, e.g. "Now", "Carried forward", "Demo". Text, not colour, carries the meaning. */
export function Tag({ tone = "neutral", children }: { tone?: "neutral" | "info" | "done" | "attention" | "highlight"; children: ReactNode }) {
  return <span className={`tag tag--${tone}`}>{children}</span>;
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="progress">
      <div className="progress__label">
        <span>{label}</span>
        <span>{value}%</span>
      </div>
      <div className="progress__track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label}>
        <div className="progress__fill" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}
