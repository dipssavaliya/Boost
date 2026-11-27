import { useEffect, useMemo } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router";
import { Icon, LinkButton, PageHeader, type IconName } from "../../components/ui";
import { KEY_LABEL } from "../../lib/capture";
import { useT } from "../../lib/i18n";
import { usePreferences } from "../../lib/preferences";

/** A named part of a page, like Inbox on Tasks. */
interface Part {
  name: string;
  text: string;
}

interface GuideStep {
  slug: string;
  icon: IconName;
  title: string;
  /** The real page, for "Open ...". */
  to: string;
  where: string;
  what: string;
  when: string[];
  how: string[];
  parts?: Part[];
  know: string[];
}

/** One page for each part of Boost, in the same order as the tour: Today first, where people land. */
function useGuideSteps(): GuideStep[] {
  const t = useT();
  const { preferences } = usePreferences();
  const key = t(KEY_LABEL[preferences.captureKey]);
  return useMemo(
    () => [
      {
        slug: "today",
        icon: "today",
        title: t("Today"),
        to: "/today",
        where: t("First in the menu list. On a phone: Today in the bar at the bottom."),
        what: t("Your plan for today: what is happening now, what comes next, and your meetings. Boost opens on this page."),
        when: [t("You start your workday."), t("You want to know what to do next."), t("Your plans changed and your day needs a new order.")],
        how: [
          t("Read Your morning review: what you finished yesterday and what moved to today."),
          t("Press Plan my day and pick the tasks that fit today. Boost places them around your meetings, with breaks."),
          t("Follow your plan. The task happening now is at the top, and the next one is under it."),
          t("When something changes, press Change today's plan."),
        ],
        know: [
          t("Nothing is ever marked late. Unfinished tasks move to the next day by themselves."),
          t("On the right you see notifications, gentle reminders like moving or resting, and your energy check-in. Stop seeing this hides a card; Show again, under Hidden from Today, brings it back."),
          t("At the end of the day, Evening review in Progress helps you close the day."),
        ],
      },
      {
        slug: "tasks",
        icon: "tasks",
        title: t("Tasks"),
        to: "/tasks",
        where: t("Second in the menu list. On a phone: Tasks in the bar at the bottom."),
        what: t("Everything you need to do, in one place and sorted into lists. Open a task to break it into small steps."),
        when: [t("You get a new piece of work."), t("A task feels too big to start."), t("You want to see everything you have to do.")],
        parts: [
          { name: t("Inbox"), text: t("New tasks wait here until you give them a day.") },
          { name: t("Lists"), text: t("Your own groups of tasks, like Work or Learning. Add, rename or delete a list under Task lists.") },
          { name: t("Routines and templates"), text: t("Tasks that come back, like a weekly update, and ready-made sets of steps.") },
          { name: t("Brain dump"), text: t("Type, say or take photos of everything on your mind. Boost turns it into tasks.") },
        ],
        how: [
          t("Type a task in the box at the top and press Enter. Or press Speak and say it."),
          t("Open a task to add steps, minutes, how hard it feels, a day, a time or a deadline. Break it down suggests the steps for you."),
          t("Tick the box when a task is done. Untick it to bring it back."),
          t("Use Show as to switch between List and Board, and the filters to see one list or one tag."),
        ],
        know: [
          t("Nothing is ever marked late. Unfinished tasks move forward by themselves."),
          t("Let it go for now hides a task from your plans without deleting it. You can bring it back."),
          t("The bin button deletes a task. Deleting a list asks if its tasks should go too."),
        ],
      },
      {
        slug: "calendar",
        icon: "calendar",
        title: t("Calendar"),
        to: "/calendar",
        where: t("Third in the menu list. On a phone: Calendar in the bar at the bottom."),
        what: t("Your days and weeks at a glance, with your tasks and the meetings from your own calendar."),
        when: [t("You want to see how busy a day or a week is."), t("You want to give a task a time."), t("You want to add an event.")],
        how: [
          t("Pick Day, Week or Month at the top."),
          t("Drag a task from Not scheduled yet onto a day, or click an empty time to add a task or an event there."),
          t("Click a task to open it, take it off the calendar, or delete it."),
          t("Press Update now to bring in changes from Google, Outlook or Apple straight away."),
        ],
        know: [
          t("Connect Google Calendar, Outlook or Apple Calendar in Settings, under Calendars and apps."),
          t("Google and Outlook work both ways: your tasks show in that calendar, and moving or deleting them there changes them in Boost too."),
          t("Boost never moves your meetings."),
        ],
      },
      {
        slug: "meetings",
        icon: "meetings",
        title: t("Meetings"),
        to: "/meetings",
        where: t("In the menu list, under Calendar. On a phone: under More."),
        what: t("Turns a meeting recording into clear notes, the next steps people asked of you, and labels about tone."),
        when: [t("You had a meeting and want to remember it."), t("You aren't sure what someone meant, or what they asked you to do.")],
        how: [
          t("Upload a recording, or press Record a meeting live."),
          t("Wait while Boost works on it. You can leave the page: Boost lets you know when the notes are ready."),
          t("Open the meeting to read the notes, the next steps and the tone labels."),
          t("Use Search meetings to find an older one."),
        ],
        know: [
          t("Speech is turned into text on Boost's own server. The recording is deleted afterwards unless you keep it."),
          t("Tone labels are Boost's best guess, not a fact. When you aren't sure, it's fine to ask the person."),
          t("You can pause the work and carry on later. What is done so far is kept."),
        ],
      },
      {
        slug: "wellbeing",
        icon: "wellbeing",
        title: t("Wellbeing"),
        to: "/wellbeing",
        where: t("In the menu list, under Meetings. On a phone: under More."),
        what: t("Optional check-ins about your energy, your mood and masking, and about what drains you or helps you recover. Only you can see this page."),
        when: [t("You want to notice how you are doing before you get too tired."), t("You want to see patterns over a few weeks.")],
        how: [
          t("Press Start today's check-in. It takes about 2 minutes."),
          t("Log your mood. You log one mood a day."),
          t("Tap what drained you or what helped you today."),
          t("Look at the charts for patterns, like many high-masking days in a row."),
        ],
        know: [
          t("Everything here is optional. Skip anything you like."),
          t("Your mentor never sees this page."),
          t("You can choose how long it is kept, or delete all of it, in Settings, under Privacy."),
        ],
      },
      {
        slug: "support",
        icon: "support",
        title: t("Support"),
        to: "/support",
        where: t("In the menu list, under Wellbeing. On a phone: under More."),
        what: t("Tools for hard moments, ready-made work messages, Sapphire resources, your files, and help with Boost."),
        when: [t("You feel overwhelmed and need a moment."), t("You need words for a hard message."), t("You want a guide or a contact from Sapphire.")],
        parts: [
          { name: t("Calm Kit"), text: t("Short, calm steps for hard moments, like a 2-minute reset.") },
          { name: t("Templates"), text: t("Messages for common work situations. Copy one, or change it in Write with Boost.") },
          { name: t("Resources"), text: t("Guides and contacts from Sapphire.") },
          { name: t("My files"), text: t("Documents you want to keep in Boost.") },
          { name: t("Ask for help"), text: t("Tell the Boost team about a problem with Boost.") },
        ],
        how: [t("Pick a part at the top of the page."), t("In Calm Kit, pick what's happening and follow the steps."), t("In Templates, press Use to open a message in Write with Boost.")],
        know: [t("For help with your work itself, talk to your mentor or supervisor. Ask for help is only for problems with Boost.")],
      },
      {
        slug: "progress",
        icon: "progress",
        title: t("Progress"),
        to: "/progress",
        where: t("Last in the menu list. On a phone: under More."),
        what: t("How your work is going: what you have done, your milestones, and a weekly report you can choose to share."),
        when: [t("You want to see what you did this week."), t("You want to send your mentor an update."), t("You want to close your day.")],
        how: [
          t("Look at Tasks done and Insights."),
          t("Add internship milestones, like the end of a project."),
          t("Make your weekly report: choose what to include, check the text, then copy it, download it, or share it with your mentor."),
          t("Open Evening review to close your day in about 3 minutes."),
        ],
        know: [t("Missing a day never takes away your progress."), t("Your mentor only sees the reports you choose to send.")],
      },
      {
        slug: "focus",
        icon: "timer",
        title: t("Focus timer"),
        to: "/focus",
        where: t("The Start a focus timer button, under Progress in the menu."),
        what: t("A timer that helps you work on one thing at a time. Use it with a task, or just as a timer."),
        when: [t("You want to focus on one thing."), t("You often lose track of time.")],
        how: [
          t("Press Start a focus timer in the menu."),
          t("Choose Just a timer or A task, and how long: 15, 25, 45 or 60 minutes, or your own time."),
          t("Press Start. The focus screen opens and shows the time left."),
          t("Pause, add more time, or stop when you're ready."),
        ],
        know: [
          t("While the timer runs, the time left shows in the menu."),
          t("Notifications stay quiet while you focus."),
          t("Press Capture a thought on the focus screen to save an idea without losing your place."),
        ],
      },
      {
        slug: "capture",
        icon: "capture",
        title: t("Capture"),
        to: "/capture",
        where: t("At the top of the menu, with its shortcut. On a phone: Capture in the bar at the bottom."),
        what: t("A quick way to save a thought, a screenshot, a voice note or a short screen video, without leaving what you're doing. Everything is kept by time on the Capture page."),
        when: [t("A thought comes while you are busy with something else."), t("You want to remember what was on your screen."), t("Someone tells you something you need to keep.")],
        how: [
          t("Press {key} on any Boost page, or press Capture in the menu.", { key }),
          t("Type your thought, or press Screenshot, Audio or Video to record one. Clips stop at 60 seconds."),
          t("Press Save and go back. You are back where you were."),
          t("Later, open Capture to see everything by day. Make a capture into a task, or add it to a task you already have."),
        ],
        know: [
          t("The shortcut works while a Boost page is open. It can't open over other apps."),
          t("You can change the shortcut in Settings, under Comfort."),
          t("Your captures are private. Only you see them."),
        ],
      },
      {
        slug: "write",
        icon: "write",
        title: t("Write with Boost"),
        to: "/write",
        where: t("At the top of the menu, under Capture. On a phone: under More."),
        what: t("Help with emails and messages at work, and with getting ready for a conversation. You check every word. Boost never sends anything for you."),
        when: [
          t("You don't know how to start a message."),
          t("You want a message to sound softer, clearer or more formal."),
          t("You got a message and don't know how to reply."),
          t("You have a hard conversation coming up."),
        ],
        how: [
          t("At the top, pick what you need: Draft something new, Rewrite my text, Ask for something, Reply to a message or Prepare to talk."),
          t("Fill in the boxes. You can add photos or PDFs, like an email thread, as background: as many as you like, up to 8,000 characters of text."),
          t("Pick a tone and a length, then press the main button."),
          t("Read the result. Change it, or press Shorter or Warmer, then copy it into your email or chat."),
        ],
        know: [t("Write with Boost uses the AI helper. Turn it on in Settings, under Privacy."), t("Templates, at the top right, has ready-made messages to start from.")],
      },
      {
        slug: "notifications",
        icon: "bell",
        title: t("Notifications"),
        to: "/notifications",
        where: t("In the lower part of the menu. A number shows how many are new. On a phone: under More."),
        what: t("Reminders and updates from Boost in one list, like a deadline reminder or a task your mentor suggested."),
        when: [t("You see a number next to Notifications."), t("You want to check what you missed.")],
        how: [t("Open Notifications. The new ones are at the top."), t("Press the link in a notification to go to what it is about."), t("Press Mark all read when you have seen them.")],
        know: [
          t("Boost stays silent during focus and meetings."),
          t("Choose which reminders you get in Settings, under Reminders and notifications."),
          t("Turn on pop-ups to see reminders even when Boost is in the background."),
        ],
      },
      {
        slug: "help",
        icon: "help",
        title: t("Ask for help"),
        to: "/support/help",
        where: t("In the lower part of the menu. On a phone: under More."),
        what: t("A way to tell the Boost support team about a problem with Boost itself, like something that doesn't work or isn't clear."),
        when: [t("A button doesn't work, or something looks wrong."), t("You aren't sure how to use a part of Boost.")],
        how: [t("Open Ask for help."), t("Fill in the short form: what isn't working, what happened, and what you were trying to do."), t("Send it. The team replies by email.")],
        know: [t("For help with your work itself, talk to your mentor or supervisor. Write with Boost can help you word that message.")],
      },
      {
        slug: "mentor",
        icon: "people",
        title: t("My mentor"),
        to: "/my-mentor",
        where: t("In the lower part of the menu. On a phone: under More."),
        what: t("Where you connect your mentor, so you can send them reports. They only see what you choose to send."),
        when: [t("Your mentor asks to connect with you."), t("You want to share your weekly report.")],
        how: [
          t("Type your mentor's email and press Send invite. Or press Make a code and give the code to your mentor."),
          t("When they accept, their name shows on this page and under your name in the menu."),
          t("Send them reports from Progress."),
        ],
        know: [t("Your mentor can't see your tasks, calendar, check-ins, moods, meetings or captures."), t("You can end the connection at any time.")],
      },
      {
        slug: "settings",
        icon: "settings",
        title: t("Settings"),
        to: "/settings/comfort",
        where: t("At the bottom of the menu. On a phone: under More."),
        what: t("Where you make Boost work your way."),
        when: [t("Text is hard to read, or the screen feels busy."), t("You want fewer or different reminders."), t("You want to connect a calendar or change your password.")],
        parts: [
          { name: t("Comfort"), text: t("Text size, font, colours, contrast, motion and the capture shortcut.") },
          { name: t("Sounds"), text: t("Which sounds Boost plays.") },
          { name: t("Language and time zone"), text: t("English or French, and your time zone.") },
          { name: t("Reminders and notifications"), text: t("Body reminders like meals, stretching and rest, the cards on Today, quiet hours, and pop-ups.") },
          { name: t("Calendars and apps"), text: t("Connect Google Calendar, Outlook or Apple Calendar.") },
          { name: t("Privacy"), text: t("The AI helper, and downloading or deleting your data.") },
          { name: t("Account and security"), text: t("Your name, email, password and two-step sign-in.") },
        ],
        how: [t("Pick a part on the left."), t("Change what you like. Changes save by themselves and show straight away.")],
        know: [t("You can take the tour or replay the welcome steps from the top of Settings.")],
      },
    ],
    [t, key],
  );
}

/**
 * Platform guide: a page for each part of Boost, in plain words, to read at any time. The list of parts
 * stays on the side; Previous and Next (or the arrow keys) turn the pages.
 */
export function GuidePage() {
  const t = useT();
  const steps = useGuideSteps();
  const { slug } = useParams();
  const navigate = useNavigate();
  const index = steps.findIndex((s) => s.slug === slug);
  const before = index > 0 ? steps[index - 1] : null;
  const after = index >= 0 && index < steps.length - 1 ? steps[index + 1] : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable='true'], [role='dialog']")) return;
      if (e.key === "ArrowRight" && after) navigate(`/guide/${after.slug}`);
      if (e.key === "ArrowLeft" && before) navigate(`/guide/${before.slug}`);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [after, before, navigate]);

  if (index < 0) return <Navigate to={`/guide/${steps[0].slug}`} replace />;
  const step = steps[index];

  return (
    <div className="stack">
      <PageHeader
        title={t("Platform guide")}
        docTitle={`${step.title} · ${t("Platform guide")}`}
        description={t("Each part of Boost, one page at a time: what it is, when to use it and how. Read at your own pace, and come back whenever you want.")}
      />
      <div className="guide">
        <article className="card guide-page" aria-labelledby="guide-step-title">
          <div className="guide-page__head">
            <span className="guide-page__icon" aria-hidden="true">
              <Icon name={step.icon} size={28} />
            </span>
            <div className="guide-page__title">
              <p className="small muted">{t("Page {n} of {total}", { n: index + 1, total: steps.length })}</p>
              <h2 id="guide-step-title">{step.title}</h2>
            </div>
            <LinkButton to={step.to} size="sm" className="guide-page__open">
              {t("Open {name}", { name: step.title })}
            </LinkButton>
          </div>
          <p className="guide-page__where small">
            <Icon name="place" size={18} /> {step.where}
          </p>

          <section className="guide-section">
            <h3 className="h3">{t("What it is")}</h3>
            <p>{step.what}</p>
          </section>
          <section className="guide-section">
            <h3 className="h3">{t("Use it when")}</h3>
            <ul className="guide-list">
              {step.when.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>
          {step.parts && (
            <section className="guide-section">
              <h3 className="h3">{t("What's on the page")}</h3>
              <dl className="guide-parts">
                {step.parts.map((part) => (
                  <div key={part.name}>
                    <dt>{part.name}</dt>
                    <dd>{part.text}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          <section className="guide-section">
            <h3 className="h3">{t("How to use it")}</h3>
            <ol className="guide-steps">
              {step.how.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
          </section>
          <section className="guide-section">
            <h3 className="h3">{t("Good to know")}</h3>
            <ul className="guide-list">
              {step.know.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </section>

          <nav className="guide-nav" aria-label={t("Turn the pages")}>
            {before && (
              <LinkButton to={`/guide/${before.slug}`} icon="back">
                {t("Previous: {name}", { name: before.title })}
              </LinkButton>
            )}
            {after ? (
              <LinkButton to={`/guide/${after.slug}`} variant="primary" className="guide-nav__next">
                {t("Next: {name}", { name: after.title })}
                <Icon name="forward" size={20} />
              </LinkButton>
            ) : (
              <LinkButton to="/today" variant="primary">
                {t("Done: go to Today")}
              </LinkButton>
            )}
          </nav>
          <p className="small muted guide-nav__tip">{t("Tip: the left and right arrow keys turn the pages too.")}</p>
        </article>

        <nav className="card guide-contents" aria-label={t("Parts of Boost")}>
          <h2 className="h3">{t("Parts of Boost")}</h2>
          <ol>
            {steps.map((s, i) => (
              <li key={s.slug}>
                <Link to={`/guide/${s.slug}`} className="guide-contents__link" aria-current={i === index ? "page" : undefined}>
                  <span className="guide-contents__number" aria-hidden="true">
                    {i + 1}
                  </span>
                  <Icon name={s.icon} size={20} />
                  <span>{s.title}</span>
                </Link>
              </li>
            ))}
          </ol>
        </nav>
      </div>
    </div>
  );
}
