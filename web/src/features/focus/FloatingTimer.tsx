import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CheckRow, Icon } from "../../components/ui";
import { useFocus, useFocusAction, breakSecondsLeft, countdown, secondsLeft, useNow, type FocusState } from "../../lib/focus";
import { clock } from "../../lib/format";
import { useT } from "../../lib/i18n";
import { clashFor, type Clash } from "./AddTime";

/**
 * The small timer that floats over other windows, using Document Picture-in-Picture (Chrome and
 * Edge). Other browsers don't have it, so the switch is turned off there and says why.
 */
interface PipApi {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
  window: Window | null;
}

function pipApi(): PipApi | null {
  return (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture ?? null;
}

export function floatingSupported(): boolean {
  return Boolean(pipApi());
}

function copyLook(target: Window) {
  for (const node of document.querySelectorAll('style, link[rel="stylesheet"]')) target.document.head.appendChild(node.cloneNode(true));
  const root = document.documentElement;
  for (const [key, value] of Object.entries(root.dataset)) if (value) target.document.documentElement.dataset[key] = value;
  target.document.documentElement.lang = root.lang;
  target.document.documentElement.style.cssText = root.style.cssText;
  target.document.body.className = "floating-body";
  target.document.title = "Boost timer";
}

interface FloatingValue {
  open: () => Promise<void>;
  close: () => void;
  isOpen: boolean;
}

const FloatingContext = createContext<FloatingValue | null>(null);

export function FloatingTimerProvider({ children }: { children: ReactNode }) {
  const [pip, setPip] = useState<Window | null>(null);

  const open = useCallback(async () => {
    const api = pipApi();
    if (!api) return;
    if (api.window) {
      setPip(api.window);
      return;
    }
    const win = await api.requestWindow({ width: 340, height: 96 });
    copyLook(win);
    win.addEventListener("pagehide", () => setPip(null));
    setPip(win);
  }, []);

  const close = useCallback(() => {
    pip?.close();
    setPip(null);
  }, [pip]);

  const value = useMemo(() => ({ open, close, isOpen: Boolean(pip) }), [open, close, pip]);
  return (
    <FloatingContext.Provider value={value}>
      {children}
      {pip && createPortal(<FloatingWidget />, pip.document.body)}
    </FloatingContext.Provider>
  );
}

export function useFloatingTimer() {
  const ctx = useContext(FloatingContext);
  if (!ctx) throw new Error("useFloatingTimer must be used inside FloatingTimerProvider");
  return ctx;
}

/** What shows in the floating window: the focus countdown, or the break and what's next. */
export function FloatingWidget() {
  const t = useT();
  const focus = useFocus();
  const action = useFocusAction();
  const now = useNow();
  // +5 that would run into the next thing: ask first, right here in the small window.
  const [ask, setAsk] = useState<Clash | null>(null);
  const state = focus.data;
  if (!state) return null;
  if (state.rest) {
    return (
      <div className="float-timer">
        <span className="float-timer__grip" aria-hidden="true">
          ⋮⋮
        </span>
        <div className="float-timer__time">
          <span className="float-timer__label">{t("Break")}</span>
          <span className="float-timer__count">{countdown(Math.max(0, breakSecondsLeft(state.rest, now)))}</span>
        </div>
        {state.rest.next && <span className="float-timer__next">{t("Next: {title}", { title: state.rest.next.title })}</span>}
        <button type="button" className="float-timer__btn" aria-label={t("Open Boost")} onClick={() => window.opener?.focus?.() ?? window.focus()}>
          <Icon name="forward" size={18} />
        </button>
      </div>
    );
  }
  const timer = state.current;
  if (!timer) {
    return (
      <div className="float-timer">
        <span className="float-timer__label">{t("No timer running")}</span>
      </div>
    );
  }
  if (ask) {
    return (
      <div className="float-timer" role="alertdialog" aria-label={t("This runs into your next task")}>
        <span className="float-timer__next">{t('Runs into "{title}" at {time}.', { title: ask.title, time: clock(ask.start) })}</span>
        <button
          type="button"
          className="float-timer__btn"
          aria-label={t("Add 5 minutes anyway")}
          onClick={() => {
            setAsk(null);
            action.mutate({ kind: "extend", minutes: 5 });
          }}
        >
          +5
        </button>
        <button type="button" className="float-timer__btn" aria-label={t("Cancel")} onClick={() => setAsk(null)}>
          <Icon name="close" size={16} />
        </button>
      </div>
    );
  }
  return (
    <div className="float-timer">
      <span className="float-timer__grip" aria-hidden="true">
        ⋮⋮
      </span>
      <div className="float-timer__time">
        <span className="float-timer__label">{timer.state === "paused" ? t("Paused") : t("Focus")}</span>
        <span className="float-timer__count">{countdown(timer.openEnded ? Math.max(0, secondsLeft(timer, now)) : secondsLeft(timer, now))}</span>
      </div>
      <button
        type="button"
        className="float-timer__btn float-timer__btn--main"
        aria-label={timer.state === "running" ? t("Pause") : t("Resume")}
        onClick={() => action.mutate(timer.state === "running" ? { kind: "pause" } : { kind: "resume", id: timer.id })}
      >
        <Icon name={timer.state === "running" ? "pause" : "play"} size={18} />
      </button>
      {timer.canExtend && !timer.openEnded && (
        <button
          type="button"
          className="float-timer__btn"
          aria-label={t("Add 5 minutes")}
          onClick={() => {
            const clash = clashFor(state, timer, 5, now);
            if (clash) setAsk(clash);
            else action.mutate({ kind: "extend", minutes: 5 });
          }}
        >
          +5
        </button>
      )}
    </div>
  );
}

export function FloatingTimerToggle({ state }: { state: FocusState }) {
  const t = useT();
  const action = useFocusAction();
  const floating = useFloatingTimer();
  const supported = floatingSupported();

  // Turned on in an earlier visit: show a button to bring the window back (it needs a click).
  useEffect(() => {
    if (!state.floating) floating.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.floating]);

  return (
    <section className="focus-card" aria-labelledby="focus-float">
      <h2 id="focus-float" className="h3">
        {t("Floating timer")}
      </h2>
      <CheckRow
        label={<span style={{ fontWeight: 400 }}>{t("Float a small timer over other apps")}</span>}
        checked={state.floating}
        disabled={!supported}
        onChange={(on) => {
          action.mutate({ kind: "floating", on });
          if (on) void floating.open();
          else floating.close();
        }}
      />
      <p className="small muted">
        {!supported
          ? t("This browser can't float a timer. Chrome and Edge can.")
          : state.floating
            ? t("Drag it anywhere on your screen.")
            : t("Turn this on to keep the timer in view while you work in other apps.")}
      </p>
      {supported && state.floating && !floating.isOpen && (
        <button type="button" className="link-button" onClick={() => void floating.open()}>
          {t("Show the floating timer")}
        </button>
      )}
    </section>
  );
}
