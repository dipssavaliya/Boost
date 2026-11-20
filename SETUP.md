# Setting up Boost on your computer

This guide gets Boost running on your own computer, step by step.
You don't need anything installed before you start.

- **Time:** about 45 minutes the first time (most of it is waiting for downloads).
- **Space:** about 3 GB free on your disk.
- **Internet:** yes, for the downloads.

The steps are written for **Windows**. On a Mac, see [the box at the end](#on-a-mac).

---

## Part 1. Install four free programs

You only do this part once. Install them in this order.

### 1. Git (gets the code from GitHub)

1. Go to **https://git-scm.com/downloads** and press **Windows**.
2. Download the installer and open it.
3. Press **Next** on every screen, then **Install**. The normal choices are fine.

### 2. Python (runs the Boost server)

1. Go to **https://www.python.org/downloads/windows/**.
2. Find **Python 3.13** (or 3.12) and download the **Windows installer (64-bit)**.
   Don't pick a newer version yet; some parts of Boost may not work with it.
3. Open the installer.
4. **Important:** at the bottom of the first screen, tick **"Add python.exe to PATH"**.
5. Press **Install Now**.

### 3. Node.js (builds the Boost website)

1. Go to **https://nodejs.org**.
2. Download the version marked **LTS**.
3. Open it and press **Next** on every screen, then **Install**.

### 4. Java (runs the test database on your computer)

1. Go to **https://adoptium.net/temurin/releases/?version=21**.
2. Download the **.msi** file for **Windows, x64, JDK 21**.
3. Open it. On the screen with a list of features, find **"Set JAVA_HOME variable"**,
   click it, and choose **"Will be installed on local hard drive"**.
4. Press **Next**, then **Install**.

**Restart your computer now.** This makes Windows notice the new programs.

---

## Part 2. Get the Boost code

1. Make a folder where you want Boost to live, for example **C:\Projects**.
2. Open that folder in File Explorer.
3. Click the **address bar** at the top (where it shows the folder path), type `powershell`
   and press **Enter**. A blue or black window opens. This is the **terminal**.
4. Type this, with the GitHub link for Boost that you were given instead of `<link>`,
   and press **Enter**:

   ```
   git clone <link> Boost
   ```

5. Then go into the new folder:

   ```
   cd Boost
   ```

You now have a **Boost** folder with all the code.

---

## Part 3. Set up Boost (once)

In the same terminal, inside the **Boost** folder:

1. Check that the four programs are ready:

   ```
   python scripts/dev.py check
   ```

   ✅ You should see **ok** next to Python, Node, Java and Git.
   If something says "not found", look at [When something goes wrong](#when-something-goes-wrong).

2. Install everything Boost needs:

   ```
   python scripts/dev.py setup
   ```

   This takes 10 to 20 minutes. It downloads a lot, including the speech-to-text model.
   Leave the window open and wait.

   ✅ It is finished when you see **"All set."**

---

## Part 4. Turn on the AI helper (optional, but recommended)

Without this, Boost still works, but "Write with Boost", Tone Radar and smart task steps stay off.

1. Go to **https://aistudio.google.com/apikey** and sign in with a Google account.
2. Press **Create API key** and copy the key. It starts with `AIza`.
3. In the Boost folder, open the **api** folder, then open the file **.env** with Notepad.
   (Right-click it, choose **Open with**, then **Notepad**.) Use **.env**, not **.env.example**.
4. Find these two lines and change them like this. Paste **your** key after the `=`,
   with no spaces:

   ```
   AI_SERVICE=gemini
   GEMINI_API_KEY=AIza...your key...
   ```

5. Save the file and close Notepad.

Every person makes **their own** key. Never share it, and never put it on GitHub.
The free key is for testing: only type made-up test text, never real or private information.

---

## Part 5. Start Boost

Every time you want to use Boost:

1. Open the terminal in the **Boost** folder (address bar → `powershell` → Enter).
2. Type:

   ```
   python scripts/dev.py start
   ```

3. Wait about 30 seconds, until the text stops moving.
4. Open your web browser and go to **http://localhost:5173**.
5. The first time, press **Create account**. Use any email and a made-up password.
   This account only lives on your computer.

   If you did Part 4: go to **Settings → Privacy** and press **Turn on AI suggestions**.

**To stop Boost:** click the terminal window and press **Ctrl + C**.
Your test accounts and data are saved, so they're still there next time.

> If Windows asks whether to allow **Java** or **Node.js** on your network, choose **Allow**
> (private networks are enough).

---

## Part 6. Use a real Firebase project (optional)

Normally Boost uses a **test database** that lives only on your computer. That is the easiest
way to work, and you can skip this part.

Do this part only if you want Boost on your computer to use a **real Firebase project**, for
example to try sign-in exactly as it works online. Then accounts and data are kept in Firebase,
not on your computer.

> **Use a separate project for testing**, for example `boost-test`. Don't use the project that
> Sapphire's interns use, so a test can never change real data.

### 1. Make the project (once)

1. Go to **https://console.firebase.google.com** and sign in with a Google account.
2. Press **Create a project** (or **Add project**). Name it, for example, `boost-test`.
   You can turn Google Analytics off. Press **Create project**.

### 2. Turn on sign-in (once)

1. In the menu on the left, open **Build → Authentication** and press **Get started**.
2. On the **Sign-in method** tab, choose **Email/Password**, turn it **on**, and press **Save**.
3. Press **Add new provider**, choose **Google**, turn it **on**, pick a support email and press **Save**.

### 3. Make the database (once)

1. Open **Build → Firestore Database** and press **Create database**.
2. Location: **northamerica-northeast2 (Toronto)**. You can't change it later.
3. Choose **Start in production mode** and press **Create**.

### 4. Copy the website settings (once)

1. Press the **gear icon** next to *Project Overview*, then **Project settings**.
2. Under **Your apps**, press the **web icon `</>`**. Nickname: `Boost`. Press **Register app**.
3. You will see a box with `apiKey`, `authDomain`, `projectId` and `appId`. Keep this page open.
   Careful: `authDomain` ends in **.firebaseapp.com**. Don't copy `storageBucket` by mistake;
   Google sign-in doesn't work with it.

### 5. Download the private key (once)

1. Still in **Project settings**, open the **Service accounts** tab.
2. Press **Generate new private key**, then **Generate key**. A `.json` file downloads.
3. In the Boost folder, open the **api** folder and make a new folder called **keys**.
4. Move the downloaded file into **api\keys** and rename it to **firebase-key.json**.

**This key is like a password to the whole database.** Never send it to anyone, never paste it in
a chat, and never put it on GitHub. (The `keys` folder is already left out of Git.)

### 6. Change the settings

Open **api/.env** with Notepad and change these lines (add any line that isn't there yet).
Use the values from step 4:

```
FIREBASE_PROJECT_ID=boost-test
USE_EMULATORS=false
FIREBASE_KEY_FILE=keys/firebase-key.json
FIREBASE_WEB_API_KEY=AIza...the apiKey...
FIREBASE_AUTH_DOMAIN=boost-test.firebaseapp.com
FIREBASE_WEB_APP_ID=1:...the appId...
```

`FIREBASE_PROJECT_ID` must be your **projectId** exactly (it may have extra numbers, like
`boost-test-1a2b3`). You don't need to change **web/.env**.

Save the file, then in the terminal:

```
python scripts/dev.py check
python scripts/dev.py start
```

✅ `check` should say **ok** for the project, the three website settings and the private key.
✅ `start` should say **Boost is starting with the real Firebase project ...**

Open **http://localhost:5173** and press **Create account**. Your old test accounts are not in the
real project, so make a new one. You can see the accounts in the Firebase console under
**Authentication → Users**, and the data under **Firestore Database**.

### 7. Two-step sign-in (optional)

New Firebase projects don't allow authenticator apps, and the Firebase console has no switch
for it. Run this once:

```
python scripts/dev.py two-step
```

✅ It should say **Done**. If it mentions *Identity Platform*: open **Authentication → Settings**,
choose **Upgrade** (it stays free for up to 3,000 people a day), and run it again.
Two-step sign-in also needs a confirmed email; Boost asks for that first.
It can't be tried with the local test database.

### If friends use the same project

- Each friend downloads their **own** private key (step 5) instead of sharing yours.
  Add them to the project first: **Project settings → Users and permissions → Add member**.
- Everyone must use the **same `DATA_KEY`** in api/.env. It locks private notes. If the keys are
  different, one person's private notes can't be read on another person's computer.
  Send it to them privately, never through GitHub.

### Go back to the test database

In **api/.env**, set `USE_EMULATORS=true` and start Boost again. Your old test accounts are
still there.

---

## Part 7. Email "Ask for help" problems (optional, needed for a demo)

Without this, "Ask for help" saves each problem in Boost but emails no one, and the screen says so.
A free Gmail account works:

1. Choose the Gmail account Boost sends from (for example a team account).
2. On that account, turn on **2-Step Verification** (Google Account → Security).
3. Open https://myaccount.google.com/apppasswords, make an app password called **Boost**, and copy the 16 letters.
4. Add these lines to `api/.env` (never to GitHub):

   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USER=the Gmail address
   SMTP_PASSWORD=the 16 letters, no spaces
   MAIL_FROM=Boost <the Gmail address>
   SUPPORT_EMAIL=the address that should get the problems
   ```

5. Stop Boost and start it again. `python scripts/dev.py check` should show **Ask for help emails: ok**.
6. Try it: Support → Ask for help → send a test. The screen should say **Sent to the Boost support team**.

## Getting new changes

When someone adds new code on GitHub:

1. Stop Boost (**Ctrl + C**).
2. In the terminal, inside the Boost folder, type these three commands, one at a time:

   ```
   git pull
   python scripts/dev.py setup
   python scripts/dev.py start
   ```

`setup` is quick after the first time. It only adds what is new. Always run it after `git pull`.

---

## When something goes wrong

| What you see | What to do |
|---|---|
| `python is not recognized` | Python wasn't added to PATH. Try `py` instead of `python` (for example `py scripts/dev.py setup`). If that fails too, run the Python installer again and tick **"Add python.exe to PATH"**. |
| `Java: not found` | Restart the computer. If it still says that, install Java again (Part 1, step 4). |
| `Node: not found` | Restart the computer. If it still says that, install Node.js again. |
| `Port ... is already in use` / `address already in use` | Boost is already running in another terminal window. Close the other window, or restart the computer. |
| A red error page in the browser that says **Failed to resolve import** | New packages are missing. Stop Boost, run `python scripts/dev.py setup`, then start again. |
| "Write with Boost needs the AI helper" | Do Part 4, then stop and start Boost again. Then turn on AI suggestions in **Settings → Privacy**. |
| "The AI helper is busy (free daily limit reached)" | The free key has a daily limit. Try again later or tomorrow. |
| `DLL load failed` ... **An Application Control policy has blocked this file** | Windows' Smart App Control is blocking the speech engine. Open **Windows Security → App & browser control → Smart App Control settings**, choose **Off**, then run `python scripts/dev.py setup` again. Everything else in Boost works without it. On a work or school laptop, ask IT to allow the `api\.venv` folder inside Boost. |
| Speech to text doesn't work, or an error mentions **DLL** (anything else) | Install the Microsoft Visual C++ Redistributable from **https://aka.ms/vs/17/release/vc_redist.x64.exe**, restart, and try again. |
| Can't sign in with an account you made before | Make a new account with **Create account**. Accounts are only kept on the computer where you made them. |

If you're stuck, take a screenshot of the terminal and the browser and send it to the team.

---

## On a Mac

Everything is the same, with these small changes:

- **Git:** open the **Terminal** app and type `git --version`. If it isn't installed, macOS offers to install it. Press **Install**.
- **Python:** download the **macOS 64-bit universal2 installer** for Python 3.13 from **https://www.python.org/downloads/macos/**.
- **Node.js and Java:** use the macOS downloads from the same websites (Java: the **.pkg** for macOS, choose **aarch64** on Apple chip Macs, **x64** on Intel Macs).
- **Terminal:** use the **Terminal** app. Go into the Boost folder with `cd`, for example `cd ~/Projects/Boost`.
- **Commands:** type `python3` instead of `python`, for example `python3 scripts/dev.py setup`.
- **The .env file:** files starting with a dot are hidden on a Mac. In Finder, press **Cmd + Shift + .** to show them, then open **api/.env** with TextEdit.
