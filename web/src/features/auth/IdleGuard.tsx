import { useEffect, useRef, useState } from "react";
import { Button, Dialog } from "../../components/ui";
import { runOverTooLong, useFocus } from "../../lib/focus";
import { useT } from "../../lib/i18n";
import { idleMinutes, isHeldAwake } from "../../lib/idle";
import { useSession } from "../../lib/session";

/** Activity in one Boost tab counts for the others too. */
const SHARED_KEY = "boost.lastActive";
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;
/** The warning comes a minute before (or sooner when the time without use is set very short). */
const WARN_SECONDS = 60;

function sharedLast(): number {
  try {
    return Number(localStorage.getItem(SHARED_KEY)) || 0;
  } catch {
    return 0;
  }
}

/**
 * Signs out after a few minutes without any use (25 by default), with a one-minute warning first.
 * A running focus timer (until it is ten minutes past its time), a break, a recording or an upload
 * count as use, so they are never cut off.
 */
export function IdleGuard() {
  const t = useT();
  const { signOut } = useSession();
  const focus = useFocus();
  const minutes = idleMinutes();
  const [left, setLeft] = useState<number | null>(null);
  const last = useRef(Date.now());
  const shared = useRef(0);
  // A running timer counts as use, until it is more than ten minutes past its time.
  const busyWithTimer = useRef<() => boolean>(() => false);
  busyWithTimer.current = () => {
    const timer = focus.data?.current;
    return (timer?.state === "running" && !runOverTooLong(timer)) || Boolean(focus.data?.rest);
  };

  useEffect(() => {
    if (!minutes) return;
    const limit = minutes * 60_000;
    const warnAt = Math.min(WARN_SECONDS, Math.round((minutes * 60) / 4));
    let signingOut = false;

    const markActive = () => {
      const now = Date.now();
      last.current = now;
      if (now - shared.current > 5000) {
        shared.current = now;
        try {
          localStorage.setItem(SHARED_KEY, String(now));
        } catch {
          /* private windows may block storage */
        }
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === SHARED_KEY && e.newValue) last.current = Math.max(last.current, Number(e.newValue) || 0);
    };
    const check = () => {
      if (signingOut) return;
      const now = Date.now();
      if (isHeldAwake() || busyWithTimer.current()) markActive();
      const idle = now - Math.max(last.current, sharedLast());
      const remaining = Math.ceil((limit - idle) / 1000);
      if (remaining <= 0) {
        signingOut = true;
        setLeft(null);
        void signOut(minutes === 1 ? "You were signed out because Boost wasn't used for 1 minute." : `You were signed out because Boost wasn't used for ${minutes} minutes.`);
      } else {
        setLeft(remaining <= warnAt ? remaining : null);
      }
    };

    markActive();
    ACTIVITY.forEach((name) => window.addEventListener(name, markActive, { passive: true, capture: true }));
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, 1000);
    return () => {
      ACTIVITY.forEach((name) => window.removeEventListener(name, markActive, { capture: true }));
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(timer);
    };
  }, [minutes, signOut]);

  const stay = () => {
    last.current = Date.now();
    setLeft(null);
  };

  return (
    <Dialog
      open={left !== null}
      title={t("Are you still there?")}
      onClose={stay}
      footer={
        <>
          <Button onClick={() => void signOut()}>{t("Sign out now")}</Button>
          <Button variant="primary" onClick={stay}>
            {t("Stay signed in")}
          </Button>
        </>
      }
    >
      <p>{minutes === 1 ? t("For your privacy, Boost signs out after 1 minute without any use.") : t("For your privacy, Boost signs out after {n} minutes without any use.", { n: minutes })}</p>
      <p className="strong" role="timer">
        {t("You'll be signed out in {n} seconds.", { n: left ?? 0 })}
      </p>
    </Dialog>
  );
}
