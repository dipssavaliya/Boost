# Putting Boost on Google Cloud

One script does the work: `deploy/google-cloud.sh`. Run it the first time to set everything up, and
again whenever the code changes. Google builds Boost for you (Python packages, the website and the
Whisper speech model), so nothing needs installing on your own computer.

## What gets made

| Piece | Google Cloud product | What it does |
|---|---|---|
| `boost` | Cloud Run service | The website and the API, at one address |
| `boost-worker` | Cloud Run Job | Turns each uploaded or recorded meeting into text and notes |
| Database | Firestore | Accounts, tasks, plans, meetings and everything else. Made by the script (in Toronto unless you change `REGION`), and locked with `firebase/firestore.rules` so only the Boost server can change it |
| `<project>-boost-files` | Cloud Storage | Recordings, screenshots and files people add |
| `boost-jobs` | Cloud Scheduler | Every 5 minutes: reminders, clean-up and calendar sync |
| `boost-data-key` and others | Secret Manager | Keys and passwords, never written in the code |

Sign-in uses Firebase Authentication. Speech to text runs inside Boost with Whisper; recordings never go
to an outside service. The AI helper uses the Gemini API.

## What goes on GitHub

Push the whole Boost folder (`git add .`). The same code runs on your computer and on Google Cloud. Only
the settings are different, and the script sets them.

These never go to GitHub, and Git already leaves them out:

- `api/.env` and `web/.env`: your computer's settings and keys.
- `api/keys/`: a Firebase private key, if you made one for your computer.
- `deploy/settings.env`: your Google Cloud settings.
- `.emulator-data/`: test accounts from the local test database.

On Google Cloud, Boost signs in to Firestore with its own server account, which the script makes. It
doesn't need a key file. Keys and passwords live in Secret Manager.

## Before you start

- **A Google account** with a billing account. Cloud Run, Cloud Build and Cloud Scheduler need billing turned
  on, even when use stays inside the free amounts. Set a small budget alert in
  **Billing → Budgets & alerts** so there are no surprises.
- **Gemini free tier:** Google may use what is sent on the free tier to improve its products. Use test
  recordings and test accounts only until you move to a paid key.

## Step 1. Make the Firebase project

1. Open [console.firebase.google.com](https://console.firebase.google.com) and press **Create a project**.
   Give it a name (for example `boost-sapphire`). Google Analytics is not needed.
2. Note the **Project ID** (Project settings → General). You will need it in step 4.
3. Change the plan to **Blaze (pay as you go)** when the console asks (bottom left, **Upgrade**).

## Step 2. Turn on sign-in

1. **Build → Authentication → Get started**.
2. **Sign-in method**: turn on **Email/Password** and **Google**.

## Step 3. Register the website

1. **Project settings → General → Your apps** → press the **</>** (Web) button.
2. Name it `Boost`. Do not tick Firebase Hosting.
3. From the code it shows, copy `apiKey` and `appId`.

## Step 4. Get a Gemini key

Open [aistudio.google.com](https://aistudio.google.com), press **Get API key**, and make a key for the same
project. Keep it ready; the script asks for it once.

## Step 5. Run the script

The easiest place is **Google Cloud Shell**: a terminal in the browser with everything already installed.

1. Open [shell.cloud.google.com](https://shell.cloud.google.com).
2. Get the Boost code there:
   ```bash
   git clone <your Boost repository address> boost
   cd boost
   ```
   If the repository is private, GitHub asks for your username and a password. For the password, paste a
   **personal access token** (GitHub → Settings → Developer settings → Personal access tokens), not your
   GitHub password.
   (Or use the **⋮ → Upload** menu to upload a zip of the Boost folder, then `unzip` it.)
3. Make your settings file and fill in the three required lines (`PROJECT_ID`, `FIREBASE_WEB_API_KEY`,
   `FIREBASE_WEB_APP_ID`):
   ```bash
   cp deploy/settings.example.env deploy/settings.env
   nano deploy/settings.env
   ```
   Save with **Ctrl+O**, **Enter**, then **Ctrl+X**.
4. Run it:
   ```bash
   bash deploy/google-cloud.sh
   ```
   The first time takes about 25 minutes. It asks once for your Gemini key and the mentor codes (the text stays
   hidden while you paste it). At the end it prints Boost's address.

## Step 6. Finish in the Firebase console

**Authentication → Settings → Authorized domains → Add domain**, and add the address the script printed,
without `https://` (for example `boost-123456789.northamerica-northeast2.run.app`). Without this, the
**Continue with Google** button can't sign people in.

Open the address and create the first account. Done.

## Optional: Google Calendar

Interns can connect Google Calendar in **Settings → Calendars**. Their meetings show in Boost, their
planned tasks show in Google, and moving a task in Google moves it in Boost.

1. Google Cloud console → **APIs & Services → OAuth consent screen**. Choose **External**, fill in the app
   name (`Boost`) and your email, and save.
2. Under **Audience → Test users**, add the Google accounts that will connect (up to 100 while the app is in
   testing). To open it to everyone later, Google has to review the app because it uses calendars.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**.
   Under **Authorized redirect URIs** add:
   ```
   <Boost address>/api/connections/google/callback
   ```
4. Put the **Client ID** in `deploy/settings.env` as `GOOGLE_CLIENT_ID`, then run the script again.
   It asks for the **Client secret** once.

Outlook works the same way with an app registration in the Microsoft Entra admin center
(redirect address `<Boost address>/api/connections/outlook/callback`, permissions `Calendars.ReadWrite`,
`User.Read`, `offline_access`), using `MICROSOFT_CLIENT_ID`.

## Optional: email reminders and support requests

Fill in `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `MAIL_FROM` in `deploy/settings.env` and run the script
again. It asks for the email password once.

To send "Ask for help" problem reports to the support team by email, also set `SUPPORT_EMAIL` (for example
`boost-support@sapphire.org`). Reports are always saved in Boost, with a reference like `B-VMMN9`, even
without email.

## Updating Boost

Get the new code into Cloud Shell (`git pull`, or upload again), then:

```bash
bash deploy/google-cloud.sh
```

Nothing is lost: the database, files and keys stay. Only the code is replaced.

## Changing a key or password

```bash
bash deploy/google-cloud.sh secret GEMINI_API_KEY
bash deploy/google-cloud.sh
```

Names you can change: `GEMINI_API_KEY`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_SECRET`, `SMTP_PASSWORD`,
`MENTOR_CODES`, `JOBS_KEY`. `DATA_KEY` can't be changed, because private notes saved with it could no longer be read.

## When something doesn't work

| Where to look | What it tells you |
|---|---|
| `<Boost address>/api/health` | Whether Boost is running, and if speech and the AI helper are on |
| Cloud Run → `boost` → **Logs** | Errors from the website and API |
| Cloud Run → **Jobs** → `boost-worker` → **Executions** | Each recording that was processed, with its log |
| Cloud Scheduler → `boost-jobs` | When reminders and calendar sync last ran |

A recording that fails shows **Try again** on its page in Boost.

## Choices you can change

All in `deploy/settings.env`, then run the script again:

- `SPEECH_MODEL`: `medium` (the default here) handles accents and noisy rooms well; a 1-hour meeting takes
  about 35 to 40 minutes. `small` is about twice as fast and costs about half as much per hour of recordings,
  but is less accurate. `large-v3` is the most accurate but too slow without graphics cards. The model is
  built into the server, so changing it means one new build (the script does it).
- `REGION`: where Boost runs. Pick it before the first run; the database location can't be moved later.
- `AI_SERVICE=rules`: no Gemini at all. Boost uses simpler built-in rules and Tone Radar is off.
- `APP_URL`: set it when you connect your own domain (Cloud Run → `boost` → **Manage custom domains**).
  Then update the calendar redirect addresses and Firebase authorized domains to match.

## Running the container somewhere else

The `Dockerfile` in the Boost folder works on any computer with Docker:

```bash
docker build -t boost .
docker run -p 8080:8080 --env-file boost.env boost
```

`boost.env` holds the same settings as `api/.env.example`, for a real Firebase project
(`USE_EMULATORS=false`, `FIREBASE_PROJECT_ID`, `DATA_KEY`, and so on). Outside Google Cloud, also set
`MEETING_RUNNER=thread` so recordings are processed inside the server, and `JOBS_IN_PROCESS=true` so
reminders and calendar sync run on their own.
