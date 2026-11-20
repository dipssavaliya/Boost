import { useEffect, useState, type ReactNode } from "react";
import { errorMessage } from "../../lib/api";
import { Button } from "./Button";
import { tr } from "../../lib/format";

/**
 * Loading, empty and error states. Every list and page uses these, so the app never shows
 * a blank screen or a spinner that never ends without explaining what's going on.
 */
export function LoadingState({ label = tr("Loading") }: { label?: string }) {
  // Wait a moment before showing anything, so fast loads don't flash.
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setVisible(true), 250);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div className="state state--loading" role="status" aria-live="polite">
      {visible && (
        <>
          <span className="loading-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span>{label}…</span>
        </>
      )}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state state--empty">
      <p className="state__title">{title}</p>
      {children && <div className="state__text">{children}</div>}
      {action && <div className="state__action">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = tr("This didn't load") }: { error: unknown; onRetry?: () => void; title?: string }) {
  return (
    <div className="state state--error" role="alert">
      <p className="state__title">{title}</p>
      <p className="state__text">{errorMessage(error)}</p>
      {onRetry && (
        <div className="state__action">
          <Button onClick={onRetry}>{tr("Try again")}</Button>
        </div>
      )}
    </div>
  );
}
