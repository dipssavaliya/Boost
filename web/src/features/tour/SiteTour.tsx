import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { Button } from "../../components/ui";
import { api } from "../../lib/api";
import { KEY_LABEL } from "../../lib/capture";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";
import { useSession } from "../../lib/session";
import type { Profile } from "../../lib/types";
import { placeCard, type Box, type Side } from "./placement";

/** One stop: the screen it opens, the part of the menu it points at (data-tour), and what to say about it. */
interface Stop {
  path: string;
  /** The first of these that is on screen gets the highlight. "more" is the phone bar's More button. */
  spots: string[];
  title: string;
  text: string;
}

/** Same order as the menu, starting from Today, where people land. */
function useStops(): Stop[] {
  const t = useT();
  const { preferences } = usePreferences();
  const key = t(KEY_LABEL[preferences.captureKey]);
  return useMemo(
    () => [
      { path: "/today", spots: ["today"], title: t("Today"), text: t("Your plan for today: what's happening now and what's next. Start here each morning, and use Plan My Day to build your day.") },
      { path: "/tasks", spots: ["tasks"], title: t("Tasks"), text: t("Everything you need to do, in lists. Open a task to break it into small steps and see how long it may take.") },
      { path: "/calendar", spots: ["calendar"], title: t("Calendar"), text: t("Your week at a glance, with meetings from your connected calendar. Drag a task to give it a time.") },
      { path: "/meetings", spots: ["meetings", "more"], title: t("Meetings"), text: t("Upload or record a meeting. Boost turns it into notes, next steps and tone labels.") },
      { path: "/wellbeing", spots: ["wellbeing", "more"], title: t("Wellbeing"), text: t("Optional check-ins about your energy and mood, and what drains you or helps you recover. Only you can see them.") },
      { path: "/support", spots: ["support", "more"], title: t("Support"), text: t("Calm Kit for hard moments, message templates, Sapphire resources and your files.") },
      { path: "/progress", spots: ["progress", "more"], title: t("Progress"), text: t("What you've done, and a report you can choose to share with your mentor.") },
      { path: "/progress", spots: ["focus"], title: t("Focus timer"), text: t("Start a focus timer here, on a task or just a timer. While it runs, the time left shows in this spot.") },
      { path: "/capture", spots: ["capture"], title: t("Capture"), text: t("Save a thought or a screenshot without leaving what you're doing. Press {key} from anywhere in Boost.", { key }) },
      { path: "/write", spots: ["write", "more"], title: t("Write with Boost"), text: t("Get help drafting, softening or replying to a message before you send it.") },
      { path: "/guide/today", spots: ["guide", "more"], title: t("Platform guide"), text: t("A page for each part of Boost: what it is, when to use it and how. Open it whenever you want to learn or remind yourself.") },
      { path: "/support/help", spots: ["help", "more"], title: t("Ask for help"), text: t("Something not working in Boost? Tell the support team here, and they reply by email.") },
      { path: "/my-mentor", spots: ["mentor", "more"], title: t("My mentor"), text: t("Connect your mentor here, by email or with a code. They only see the reports you choose to send.") },
      { path: "/settings/comfort", spots: ["settings", "more"], title: t("Settings"), text: t("Text size, colours, sounds, reminders, calendars and privacy. You can take this tour again from here.") },
    ],
    [t, key],
  );
}

interface TourControls {
  touring: boolean;
  start: () => void;
}

const TourContext = createContext<TourControls>({ touring: false, start: () => undefined });

export function useTour() {
  return useContext(TourContext);
}

/**
 * The tour of the screens. Offered once to a new intern after the welcome steps, and again from
 * Settings or Ask for help. Finishing it, ending it early or saying "Not now" all count as done.
 */
export function TourProvider({ children }: { children: ReactNode }) {
  const { profile, setProfile } = useSession();
  const navigate = useNavigate();
  const [step, setStep] = useState<number | null>(null); // null: closed, -1: the offer, 0 and up: a stop
  const offered = useRef(false);

  useEffect(() => {
    if (!profile || offered.current || profile.role === "mentor" || !profile.welcomeDone || profile.tourDone) return;
    offered.current = true;
    setStep(-1);
  }, [profile]);

  const end = useCallback(
    (goTo?: string) => {
      setStep(null);
      if (goTo) navigate(goTo);
      // The page was out of reach during the tour; put focus back on its heading.
      window.setTimeout(() => document.getElementById("page-title")?.focus(), 0);
      if (profile && !profile.tourDone) {
        api<Profile>("/me/tour-done", { method: "POST" })
          .then(setProfile)
          .catch(() => undefined); // offered again next time, nothing else is lost
      }
    },
    [navigate, profile, setProfile],
  );

  const controls = useMemo(() => ({ touring: step !== null, start: () => setStep(0) }), [step]);
  return (
    <TourContext.Provider value={controls}>
      {children}
      {step !== null && <TourCard step={step} onStep={setStep} onEnd={end} />}
    </TourContext.Provider>
  );
}

/** The highlighted part of the menu for this stop, if one is on screen. */
function findSpot(spots: string[]): { box: Box | null; underMore: boolean } {
  for (const name of spots) {
    const el = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)).find((e) => e.getClientRects().length > 0);
    if (!el) continue;
    let r = el.getBoundingClientRect();
    // Only when it is cut off (a short window with a long menu). Scrolling otherwise can shift the page.
    if (r.top < 0 || r.bottom > window.innerHeight) {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      r = el.getBoundingClientRect();
    }
    return { box: { top: r.top, left: r.left, width: r.width, height: r.height }, underMore: name === "more" };
  }
  return { box: null, underMore: false };
}

function TourCard({ step, onStep, onEnd }: { step: number; onStep: (n: number) => void; onEnd: (goTo?: string) => void }) {
  const t = useT();
  const stops = useStops();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const titleId = useId();
  const textId = useId();
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [spot, setSpot] = useState<{ box: Box | null; underMore: boolean }>({ box: null, underMore: false });
  const [place, setPlace] = useState<{ top: number; left: number; side: Side } | null>(null);

  const stop = step >= 0 ? stops[step] : null;
  const path = stop?.path;
  const spots = stop ? stop.spots.join(" ") : "";
  const last = step === stops.length - 1;

  // Open the screen this stop is about, so it can be seen behind the card.
  useEffect(() => {
    if (path && pathname !== path) navigate(path);
  }, [path, pathname, navigate]);

  const measure = useCallback(() => setSpot(spots ? findSpot(spots.split(" ")) : { box: null, underMore: false }), [spots]);

  useLayoutEffect(measure, [measure, pathname]);

  useEffect(() => {
    // The menu can shift a little once the new page has loaded, so look again shortly after.
    const again = window.setTimeout(measure, 250);
    window.addEventListener("resize", measure);
    return () => {
      window.clearTimeout(again);
      window.removeEventListener("resize", measure);
    };
  }, [measure, pathname]);

  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    setPlace(placeCard(spot.box, { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }));
  }, [spot, step]);

  useEffect(() => {
    const timer = window.setTimeout(() => heading.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [step]);

  // Escape ends the tour; Tab stays inside the card.
  function keys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      onEnd();
      return;
    }
    if (e.key !== "Tab" || !card.current) return;
    const items = Array.from(card.current.querySelectorAll<HTMLElement>("button:not([disabled])"));
    if (items.length === 0) return;
    const first = items[0];
    const lastItem = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) {
      e.preventDefault();
      lastItem.focus();
    } else if (!e.shiftKey && document.activeElement === lastItem) {
      e.preventDefault();
      first.focus();
    }
  }

  const box = spot.box;
  return (
    <div className={box ? "tour" : "tour tour--plain"}>
      {box && <div className="tour__spot" aria-hidden="true" style={{ top: box.top - 6, left: box.left - 6, width: box.width + 12, height: box.height + 12 }} />}
      <div
        ref={card}
        className={`tour__card tour__card--${place?.side ?? "center"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        style={place ? { top: place.top, left: place.left } : { visibility: "hidden" }}
        onKeyDown={keys}
      >
        {stop ? (
          <>
            <div className="tour__top">
              <p className="eyebrow">{t("Step {n} of {total}", { n: step + 1, total: stops.length })}</p>
              {!last && (
                <button type="button" className="link-button small" onClick={() => onEnd()}>
                  {t("End the tour")}
                </button>
              )}
            </div>
            <h2 id={titleId} ref={heading} tabIndex={-1}>
              {stop.title}
            </h2>
            <p id={textId}>{stop.text}</p>
            {spot.underMore && <p className="small muted">{t("On a small screen, it's under More.")}</p>}
            <div className="tour__nav">
              <Button size="sm" onClick={() => onStep(step - 1)} disabled={step === 0}>
                {t("Back")}
              </Button>
              {last ? (
                <Button size="sm" variant="primary" onClick={() => onEnd("/today")}>
                  {t("Finish")}
                </Button>
              ) : (
                <Button size="sm" variant="primary" onClick={() => onStep(step + 1)}>
                  {t("Next: {step}", { step: stops[step + 1].title })}
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="eyebrow">{t("Welcome to Boost")}</p>
            <h2 id={titleId} ref={heading} tabIndex={-1}>
              {t("Want a quick look around?")}
            </h2>
            <p id={textId}>{t("Boost can show you each screen, one at a time. It takes about 2 minutes, and nothing changes while you look.")}</p>
            <p className="small muted">{t("You can take the tour any time from Settings.")}</p>
            <div className="tour__nav">
              <button type="button" className="link-button" onClick={() => onEnd()}>
                {t("Not now")}
              </button>
              <Button size="sm" variant="primary" onClick={() => onStep(0)}>
                {t("Show me around")}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
