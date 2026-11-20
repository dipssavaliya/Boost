import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { tr } from "../../lib/format";

/**
 * The quiet line that confirms what just happened, with a way back:
 * "✓ Added to Upcoming for Monday.   Undo"
 */
export function StatusNote({ children, onUndo, undoLabel = tr("Undo"), busy, className }: { children: ReactNode; onUndo?: () => void; undoLabel?: string; busy?: boolean; className?: string }) {
  return (
    <div className={["status-note", className].filter(Boolean).join(" ")} role="status">
      <Icon name="check" size={18} />
      <p className="status-note__text">{children}</p>
      {onUndo && (
        <button type="button" className="link-button strong" disabled={busy} onClick={onUndo}>
          {undoLabel}
        </button>
      )}
    </div>
  );
}
