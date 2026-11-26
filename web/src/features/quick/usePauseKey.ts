import { useEffect } from "react";
import { ON_MAC } from "../../lib/capture";
import { useFocus, useFocusAction } from "../../lib/focus";
import { tr } from "../../lib/format";
import { useToast } from "../../components/ui";

export const PAUSE_KEY_LABEL = ON_MAC ? "Cmd + Shift + P" : "Ctrl + Shift + P";

/** Ctrl + Shift + P pauses the running focus timer, or carries on a paused one, from any Boost screen. */
export function usePauseKey() {
  const focus = useFocus();
  const action = useFocusAction();
  const toast = useToast();
  const current = focus.data?.current && focus.data.current.state !== "finished" ? focus.data.current : null;

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== "p") return;
      e.preventDefault();
      const pausing = current.state === "running";
      action.mutate(
        { kind: pausing ? "pause" : "resume" },
        { onSuccess: () => toast(pausing ? tr("Timer paused") : tr("Timer running again")) },
      );
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [action, current, toast]);
}
