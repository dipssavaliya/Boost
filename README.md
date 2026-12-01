# Boost

A calm, private workplace companion for autistic and neurodivergent interns, built for **Sapphire**.

- **api/**: Python (FastAPI) with Firestore. Tasks, planning, meetings, speech to text, writing help, wellbeing, progress and mentoring.
- **web/**: React (Vite). The screens from the Boost App Design, in English and French, on desktop and phone.
- **firebase/**: Firestore security rules and indexes.
- **scripts/dev.py**: one place for setup, start and tests.
- **deploy/** and **Dockerfile**: putting Boost online on Google Cloud.

Design: [Boost App Design (Figma)](https://www.figma.com/proto/6Bxe6YDSGMXKgt6bUDYz1i/Boost-App-Design?node-id=11-2&t=01KbbT59n6S3DANa-0&scaling=min-zoom&content-scaling=fixed&page-id=0%3A1&starting-point-node-id=11%3A2&show-proto-sidebar=1)

Database : https://firebase.google.com/docs/firestore

Application URL : https://boost-hdwkpl2wgq-pd.a.run.app/signin

## What's in Boost

| Area | Screens |
|---|---|
| Your day | Today, Plan My Day, morning review, evening review, body reminders, notifications |
| Tasks and executive function | Tasks (list and board), task details with steps, Break it down, brain dump (type, speak or photo), routines and templates, mentor suggestions, Calendar (day, week, month) |
| Focus | Focus timer with steps, break between tasks, floating timer, Context Anchor capture (text, screenshot, audio, screen clip) |
| Meetings and communication | Upload or record a meeting live, notes and action items, Tone Radar, Write with Boost (draft, rewrite, ask, reply, prepare to talk) |
| Wellbeing and support | Daily check-in, mood and masking patterns, workplace conditions, Calm Kit, templates, Sapphire resources, my files, Ask for help (problems with Boost, sent to the support team) |
| Progress | Insights, days used, trophies, internship milestones, weekly report to copy, download or share |
| Mentor view | Shared weekly reports, suggest a task, connect with a code |
| Everywhere | Comfort settings, English and French, phone layout, quick access window (`/now`) |

## What you need

**Setting up for the first time, or new to Python and Node?** Follow **[SETUP.md](SETUP.md)**: it explains every step in plain words.

| Tool | Version | Why |
|---|---|---|
| Python | 3.11 or newer | the API |
| Node.js | 22 LTS or newer | the website and the local database tools |
| Java (Eclipse Temurin JDK) | 21 or newer | the local Firestore database |
| Git | any recent | to commit code |

Check them with `python scripts/dev.py check`.

## First time

```bash
python scripts/dev.py setup
```

This creates `api/.venv`, installs the Python and website packages, installs the Firebase emulators,
creates `api/.env` and `web/.env`, and downloads the Whisper speech model once (about 470 MB).
Add `--no-speech` to skip the speech engine.

## Every day

```bash
python scripts/dev.py start
```

| Address | What |
|---|---|
| http://localhost:5173 | Boost |
| http://localhost:4000 | Local database and sign-in console (see accounts, data, password reset links) |
| http://localhost:8000/api/docs | API reference |

Press **Ctrl+C** to stop. Test accounts and data are kept in `.emulator-data/` between runs.

## Tests

```bash
python scripts/dev.py test
```

## Putting Boost online

Boost runs on Google Cloud as one container (website, API and Whisper), plus a worker for recordings.
Google builds it for you, so nothing extra needs installing on your computer.
Follow **[deploy/README.md](deploy/README.md)**: it is one script, run the same way for the first time and every update.

## Settings

`api/.env` (never committed):

| Setting | Meaning |
|---|---|
| `AI_SERVICE` | `rules` (built in, no outside service) or `gemini` |
| `GEMINI_API_KEY` | free key from aistudio.google.com. **Free tier: test recordings only, never real student data.** |
| `SPEECH_ENGINE` / `SPEECH_MODEL` | `whisper` on this computer; model size `base`, `small` (default), `medium`, `turbo` |
| `USE_EMULATORS` | `true` for the local database, `false` for a real Firebase project |
| `DATA_KEY` | key that encrypts private notes. Keep it; old notes can't be read without it |
| `MENTOR_CODES` | codes Sapphire gives to approved mentors; asked for when someone chooses "A mentor or manager" |
| `GOOGLE_CLIENT_ID` / `MICROSOFT_CLIENT_ID` (and secrets) | optional, to connect Google or Outlook calendars |
| `SMTP_HOST` and the other `SMTP_` settings | optional, to send reminders by email |
| `SUPPORT_EMAIL` | optional: where "Ask for help" sends problems with Boost (the support team). Needs the `SMTP_` settings |
| `JOBS_IN_PROCESS` | `true` runs reminders and calendar sync inside the API (development) |
| `STORAGE_BUCKET` | empty keeps recordings and files in `FILES_DIR`; a Cloud Storage bucket name when hosted |
| `MEETING_RUNNER` | `thread` (inside the API) or `cloud-run-job` (a separate worker when hosted) |
| `WEB_DIR` | the built website (`web/dist`); when set, the API serves the website too |

When hosted, these are set by `deploy/google-cloud.sh` (see `deploy/README.md`).

## Turning on the AI helper

Boost works without any outside service: Break it down, Brain dump and meeting notes then use simple built-in rules.
For smarter results (and for Tone Radar, changing a brain dump by chatting, and Write with Boost):

1. Get a free key at aistudio.google.com.
2. In `api/.env` set `AI_SERVICE=gemini` and `GEMINI_API_KEY=<your key>`, then restart.
3. Each student turns it on for themselves in **Settings → Privacy → AI and speech**. It stays off until they do.

Only text is sent (a task name, a brain dump, a transcript, a draft). Recordings never leave Boost:
speech to text runs on Boost's own server with Whisper.

## Mentors

An intern connects a mentor in **My mentor** (in the menu), either by email invite or with a short code
(**Make a code**). Mentors are mentors from the moment they make their account:

- Someone an intern invited by email starts as a mentor, with no code.
- On **Create an account**, choosing **A mentor or manager** asks for the intern's code or Sapphire's mentor
  code. With an intern's code, the two are connected straight away.

A mentor who already has an account presses **Connect a student with a code**. From then on the mentor sees
only what the intern sends: shared weekly reports and whether a suggested task was accepted.

## Language, phones and quick access

- **Settings → Language** switches every screen to French (dates and times too).
- On a phone, Boost shows a bottom bar. Add it to the home screen from the browser menu; pressing and holding
  its icon offers Capture, Today, Start my next task and Quick access.
- **Settings → Reminders → Quick access** opens a small window with what's on now, the timer and Capture.
  **Ctrl + Shift + Space** captures a thought and **Ctrl + Shift + P** pauses or restarts the timer on any Boost screen (Cmd instead of Ctrl on a Mac).

## Trying a meeting recording

Use a short test recording (2 to 10 minutes, MP3 or M4A) of people who agreed to it, or press
**Record a meeting live** on Meetings. Live text appears every few seconds; the full notes are made from
the whole recording after you stop. On a laptop CPU, Whisper Small takes roughly a quarter to a half of the
recording's length. Only one recording is processed at a time; others wait their turn.

## Rules every screen follows

1. Same place, same name: the menu never moves.
2. One main action per screen.
3. Plain words. Buttons say what happens.
4. Comfort settings everywhere (text size, contrast, font, motion, spacing).
5. Nothing flashes, nothing shames. No "overdue", no lost streaks.
6. Time you can see: every task shows its length.
7. AI suggests, the student decides: every suggestion is a "not saved yet" preview.
8. Private by default: a mentor only sees what the student sends.
