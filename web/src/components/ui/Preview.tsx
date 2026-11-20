import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { tr } from "../../lib/format";

/**
 * Every suggestion from Boost looks the same: a dashed box marked "not saved yet",
 * with the student's choices (Use / Edit / No thanks). Nothing is saved until they choose.
 */
export function Preview({ label = tr("Suggested by Boost · not saved yet"), children, actions, note }: { label?: string; children: ReactNode; actions?: ReactNode; note?: ReactNode }) {
  return (
    <section className="preview" aria-label={label}>
      <p className="preview__label">
        <Icon name="sparkle" size={16} />
        {label}
      </p>
      {children}
      {note && <p className="small muted" style={{ marginTop: "var(--space-2)" }}>{note}</p>}
      {actions && <div className="preview__actions">{actions}</div>}
    </section>
  );
}
