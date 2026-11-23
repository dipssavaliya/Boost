import { useEffect } from "react";

/**
 * Things that must not be cut off by the "signed out when not used" rule: a recording, an upload,
 * a focus timer. While any of them is going, Boost counts as in use even without a click.
 */
let holds = 0;

export function holdAwake(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds = Math.max(0, holds - 1);
  };
}

export function isHeldAwake(): boolean {
  return holds > 0;
}

/** Keeps the person signed in while `active` is true (for example while recording). */
export function useKeepAwake(active: boolean) {
  useEffect(() => (active ? holdAwake() : undefined), [active]);
}

/** Minutes without any activity before Boost signs out. 0 turns it off. Set on the server. */
export function idleMinutes(): number {
  const fromServer = typeof window !== "undefined" ? window.BOOST_CONFIG?.idleMinutes : undefined;
  return typeof fromServer === "number" && fromServer >= 0 ? fromServer : 25;
}
