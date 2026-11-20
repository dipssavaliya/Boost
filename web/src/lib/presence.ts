/**
 * Knows whether this page is a fresh start of Boost: the browser was opened again, or a closed tab
 * was brought back. A fresh start always asks for the password again, even if the tab was closed a
 * moment ago. Refreshing the page, a second Boost tab next to an open one, and windows Boost opens
 * itself (Quick access) keep the person signed in.
 */

const KEY = "boost.openTabs";
const BEAT_MS = 5000;
// Browsers slow down timers in background tabs (to about once a minute), so an open tab can go quiet
// for a while. A tab that closes says so straight away, so this only matters for tabs left open.
const ALIVE_MS = 75_000;
const me = Math.random().toString(36).slice(2) + Date.now().toString(36);

type Tabs = Record<string, number>;

function read(): Tabs {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}") as Tabs;
  } catch {
    return {};
  }
}

function write(tabs: Tabs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(tabs));
  } catch {
    // Storage can be blocked in private windows; the page still works, it just can't tell.
  }
}

function reloaded(): boolean {
  const entry = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  return entry?.type === "reload";
}

function openedByBoost(): boolean {
  try {
    return Boolean(window.opener && window.opener.location.origin === window.location.origin);
  } catch {
    return false;
  }
}

function anotherTabOpen(now = Date.now()): boolean {
  return Object.entries(read()).some(([id, beat]) => id !== me && now - beat < ALIVE_MS);
}

/** Worked out once, as the page opens, before this tab says it is open. */
export const freshStart = !reloaded() && !openedByBoost() && !anotherTabOpen();

function beat() {
  const now = Date.now();
  const tabs = Object.fromEntries(Object.entries(read()).filter(([, t]) => now - t < ALIVE_MS * 5));
  tabs[me] = now;
  write(tabs);
}

function leave() {
  const tabs = read();
  delete tabs[me];
  write(tabs);
}

let started = false;

/** This tab tells other Boost tabs it is open, and says goodbye when it closes. */
export function startPresence() {
  if (started || typeof window === "undefined") return;
  started = true;
  beat();
  window.setInterval(beat, BEAT_MS);
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) beat();
  });
}
