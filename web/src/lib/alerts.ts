/**
 * Alerts that can happen in several Boost windows at once ("Time's up", the heads-up before the
 * next task, "Time to start"). Each one makes its sound once, however many windows are open, and a
 * system notification shows only when Boost isn't the window in front.
 */

const KEY = "boost.alerts";
const KEEP_MS = 24 * 60 * 60 * 1000;

type Seen = Record<string, { at: number; by: string }>;

const me = Math.random().toString(36).slice(2) + Date.now().toString(36);

function read(): Seen {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") as Seen;
  } catch {
    return {};
  }
}

function write(seen: Seen) {
  try {
    localStorage.setItem(KEY, JSON.stringify(seen));
  } catch {
    /* storage can be blocked in private windows: then each window plays its own sound */
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Resolves true in exactly one window for each event, false in the others and on later calls.
 * Every window that wants it writes its name, waits a moment, and only the last name written wins.
 */
export async function claimOnce(event: string, { now = Date.now(), settle = 150 } = {}): Promise<boolean> {
  if (read()[event]) return false;
  await wait(Math.random() * settle);
  const seen = read();
  if (seen[event]) return false;
  const kept = Object.fromEntries(Object.entries(seen).filter(([, v]) => now - v.at < KEEP_MS));
  kept[event] = { at: now, by: me };
  write(kept);
  await wait(settle);
  return read()[event]?.by === me;
}

/** A system notification, only while Boost is in the background and the person allowed them. */
export function notifyIfHidden(title: string, body: string, tag: string) {
  if (typeof document === "undefined" || !document.hidden) return;
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const note = new Notification(title, { body, tag });
    note.onclick = () => {
      window.focus();
      note.close();
    };
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}
