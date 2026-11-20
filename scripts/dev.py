"""Boost developer commands. Works the same on Windows, macOS and Linux.

    python scripts/dev.py setup     install everything and create the settings files
    python scripts/dev.py start     run the local database (or your real Firebase project), the API and the website
    python scripts/dev.py test      run the automated tests
    python scripts/dev.py check     check that the tools Boost needs are installed
    python scripts/dev.py two-step  allow two-step sign-in (authenticator apps) on your real Firebase project
"""

from __future__ import annotations

import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import venv
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API = ROOT / "api"
WEB = ROOT / "web"
VENV = API / ".venv"
WINDOWS = os.name == "nt"


def say(message: str) -> None:
    print(f"\n==> {message}", flush=True)


def venv_python() -> Path:
    return VENV / ("Scripts/python.exe" if WINDOWS else "bin/python")


def tool(name: str) -> str | None:
    return shutil.which(name + (".cmd" if WINDOWS and name in ("npm", "npx") else "")) or shutil.which(name)


def run(cmd: list[str], cwd: Path = ROOT, env: dict | None = None) -> None:
    print("   $", " ".join(str(c) for c in cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True, env=env)


def java_major() -> int | None:
    java = shutil.which("java")
    if not java:
        return None
    try:
        out = subprocess.run([java, "-version"], capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired):
        return None
    text = out.stderr + out.stdout
    for token in text.replace('"', " ").split():
        head = token.split(".")[0]
        if head.isdigit() and int(head) >= 1:
            major = int(head)
            if major == 1 and token.count(".") >= 1:
                major = int(token.split(".")[1])
            return major
    return None


def read_env(path: Path) -> dict[str, str]:
    """Reads KEY=value lines from a settings file (comments and blank lines are skipped)."""
    values: dict[str, str] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def uses_real_firebase() -> bool:
    """True when api/.env says USE_EMULATORS=false: Boost then uses the real Firebase project."""
    return read_env(API / ".env").get("USE_EMULATORS", "true").lower() in ("false", "0", "no")


def gcloud_signed_in() -> bool:
    if os.environ.get("GOOGLE_APPLICATION_CREDENTIALS"):
        return Path(os.environ["GOOGLE_APPLICATION_CREDENTIALS"]).is_file()
    base = Path(os.environ.get("APPDATA", "")) if WINDOWS else Path.home() / ".config"
    return (base / "gcloud" / "application_default_credentials.json").is_file()


def check_real_firebase() -> bool:
    """Checks api/.env before using a real Firebase project. Prints what to fix."""
    say("Checking the real Firebase settings in api/.env")
    env = read_env(API / ".env")
    ok = True
    project = env.get("FIREBASE_PROJECT_ID", "")
    if not project or project == "demo-boost":
        print("   FIREBASE_PROJECT_ID: put your project ID here (Firebase console > Project settings).")
        ok = False
    else:
        print(f"   Project: {project}")
    for key in ("FIREBASE_WEB_API_KEY", "FIREBASE_AUTH_DOMAIN", "FIREBASE_WEB_APP_ID"):
        if not env.get(key):
            print(f"   {key}: missing. Copy it from Project settings > General > Your apps.")
            ok = False
        elif key == "FIREBASE_AUTH_DOMAIN" and not env[key].endswith(".firebaseapp.com"):
            print(f"   {key}: {env[key]} looks wrong. It is usually {project}.firebaseapp.com (the authDomain")
            print("      line, not storageBucket). Google sign-in needs the right one.")
        else:
            print(f"   {key}: ok")
    key_file = env.get("FIREBASE_KEY_FILE", "")
    if key_file:
        path = Path(key_file) if Path(key_file).is_absolute() else API / key_file
        if path.is_file():
            print("   Private key file: ok")
        else:
            print(f"   FIREBASE_KEY_FILE: no file at {path}")
            ok = False
    elif gcloud_signed_in():
        print("   Signed in with gcloud: ok")
    else:
        print("   FIREBASE_KEY_FILE: missing. Download the private key (Project settings > Service accounts)")
        print("   and save it as api/keys/firebase-key.json, then set FIREBASE_KEY_FILE=keys/firebase-key.json")
        ok = False
    if not ok:
        print("\n   To go back to the local test database, set USE_EMULATORS=true in api/.env.")
    return ok


def check() -> bool:
    ok = True
    say("Checking tools")
    py = sys.version_info
    print(f"   Python {py.major}.{py.minor}: {'ok' if py >= (3, 11) else 'needs 3.11 or newer'}")
    ok &= py >= (3, 11)
    node = tool("node")
    if node:
        version = subprocess.run([node, "--version"], capture_output=True, text=True).stdout.strip()
        major = int(version.lstrip("v").split(".")[0] or 0)
        print(f"   Node {version}: {'ok' if major >= 22 else 'needs 22 or newer'}")
        ok &= major >= 22
    else:
        print("   Node: not found. Install Node.js 22 LTS or newer.")
        ok = False
    real = uses_real_firebase()
    major = java_major()
    if major is None:
        if real:
            print("   Java: not found (only needed for the local test database)")
        else:
            print("   Java: not found or not working. Install Eclipse Temurin JDK 21 (needed for the local database).")
            ok = False
    else:
        print(f"   Java {major}: {'ok' if major >= 21 else 'needs 21 or newer (for the local database)'}")
        ok &= major >= 21 or real
    print(f"   Git: {'ok' if shutil.which('git') else 'not found (only needed to commit code)'}")
    env = read_env(API / ".env")
    if env.get("SUPPORT_EMAIL") and env.get("SMTP_HOST") and env.get("MAIL_FROM"):
        print("   Ask for help emails: ok")
    else:
        print("   Ask for help emails: off. Problems are saved but not emailed. To send them, set SUPPORT_EMAIL,")
        print("      SMTP_HOST, SMTP_USER, SMTP_PASSWORD and MAIL_FROM in api/.env (see SETUP.md).")
    if real:
        ok &= check_real_firebase()
    return ok


def write_env_files() -> None:
    api_env = API / ".env"
    if not api_env.exists():
        text = (API / ".env.example").read_text(encoding="utf-8")
        from cryptography.fernet import Fernet  # installed with the API requirements

        text = text.replace("DATA_KEY=\n", f"DATA_KEY={Fernet.generate_key().decode()}\n")
        api_env.write_text(text, encoding="utf-8")
        print("   Created api/.env (with a new key for private notes)")
    web_env = WEB / ".env"
    if not web_env.exists():
        shutil.copy(WEB / ".env.example", web_env)
        print("   Created web/.env")


BLOCKED_BY_WINDOWS = """
   Windows blocked one of the speech engine's files, so speech to text is off on this computer.
   Everything else in Boost works. This is Windows' Smart App Control (or a work or school
   security policy), not a problem in Boost.

   To turn speech on:
     1. Open Windows Security > App & browser control > Smart App Control settings.
     2. Choose Off. (With Windows updates from April 2026 or later, it can be turned on again later.)
     3. Run  python scripts/dev.py setup  again.
   If that setting is greyed out or your laptop is managed by work or school, ask IT to allow
   the folder  api\\.venv  inside Boost, or use another computer for recordings.
"""


def setup(with_speech: bool = True) -> None:
    check()
    say("Python packages for the API")
    if not venv_python().exists():
        venv.EnvBuilder(with_pip=True).create(VENV)
    pip = [str(venv_python()), "-m", "pip", "install", "--disable-pip-version-check", "-q"]
    run([*pip, "--upgrade", "pip"])
    run([*pip, "-r", str(API / "requirements-dev.txt")])
    if with_speech:
        say("Speech engine (Whisper). This is a large download, please wait")
        run([*pip, "-r", str(API / "requirements-speech.txt")])

    say("Settings files")
    code = f"import sys; sys.path.insert(0, r'{ROOT / 'scripts'}'); from dev import write_env_files; write_env_files()"
    subprocess.run([str(venv_python()), "-c", code], check=True)

    npm = tool("npm")
    if not npm:
        sys.exit("npm was not found. Install Node.js 22 LTS, then run setup again.")
    say("Website packages")
    run([npm, "install", "--no-audit", "--no-fund"], cwd=WEB)
    say("Local database tools (Firebase emulators)")
    run([npm, "install", "--no-audit", "--no-fund"], cwd=ROOT)
    if with_speech:
        say("Downloading the Whisper model once (Small, about 470 MB)")
        code = (
            "from faster_whisper import WhisperModel; "
            "WhisperModel('small', device='cpu', compute_type='int8'); print('   Whisper is ready')"
        )
        result = subprocess.run([str(venv_python()), "-c", code], cwd=API)
        if result.returncode != 0:
            # Find out why: a file Windows won't load, or only the download (which is tried again later).
            probe = subprocess.run(
                [str(venv_python()), "-c", "import av, ctranslate2"], cwd=API, capture_output=True, text=True
            )
            reason = (probe.stdout or "") + (probe.stderr or "")
            if "Application Control" in reason or "DLL load failed" in reason:
                print(BLOCKED_BY_WINDOWS)
            else:
                print("   The Whisper model didn't download. It is tried again with the first recording.")
    say("All set. Start Boost with:  python scripts/dev.py start")


class Proc:
    def __init__(self, name: str, cmd: list[str], cwd: Path, env: dict | None = None):
        self.name = name
        flags = subprocess.CREATE_NEW_PROCESS_GROUP if WINDOWS else 0
        self.p = subprocess.Popen(
            cmd, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
            creationflags=flags, start_new_session=not WINDOWS, encoding="utf-8", errors="replace",
        )
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self) -> None:
        assert self.p.stdout
        for line in self.p.stdout:
            print(f"[{self.name}] {line.rstrip()}", flush=True)

    def stop(self) -> None:
        if self.p.poll() is not None:
            return
        try:
            if WINDOWS:
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(self.p.pid)], capture_output=True)
            else:
                os.killpg(self.p.pid, signal.SIGTERM)
        except OSError:
            pass


DATA = ROOT / ".emulator-data"
SAVE_EVERY = 30  # seconds


def database_ready() -> bool:
    """True once the local database tools answer (the emulator hub on port 4400)."""
    import urllib.request

    try:
        with urllib.request.urlopen("http://127.0.0.1:4400/emulators", timeout=2):
            return True
    except OSError:
        return False


def save_database(npx: str) -> bool:
    """Saves test accounts and data from the running local database into .emulator-data.

    Saved to a new folder first, so a save that is cut off never spoils the last good copy.
    """
    fresh = ROOT / ".emulator-data.saving"
    shutil.rmtree(fresh, ignore_errors=True)
    result = subprocess.run(
        [npx, "firebase", "emulators:export", str(fresh), "--project", "demo-boost", "--force"],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    if result.returncode != 0 or not (fresh / "firebase-export-metadata.json").exists():
        shutil.rmtree(fresh, ignore_errors=True)
        return False
    old = ROOT / ".emulator-data.old"
    shutil.rmtree(old, ignore_errors=True)
    try:
        if DATA.exists():
            DATA.rename(old)
        fresh.rename(DATA)
    except OSError:  # a file in the folder is still open (Windows): copy over it instead
        DATA.mkdir(exist_ok=True)
        shutil.copytree(fresh, DATA, dirs_exist_ok=True)
        shutil.rmtree(fresh, ignore_errors=True)
    shutil.rmtree(old, ignore_errors=True)
    return True


def keep_saving(npx: str, stop: threading.Event) -> None:
    """Saves the local database every few minutes, so closing the window never loses accounts."""
    while not stop.is_set() and not database_ready():
        stop.wait(2)
    while not stop.wait(SAVE_EVERY):
        try:
            saved = not database_ready() or save_database(npx)
        except OSError:
            saved = False
        if not saved:
            print("[database] Couldn't save test data this time. Boost will try again.", flush=True)


def start() -> None:
    if not venv_python().exists():
        sys.exit("Run  python scripts/dev.py setup  first.")
    npm, npx = tool("npm"), tool("npx")
    real = uses_real_firebase()
    if real and not check_real_firebase():
        sys.exit("\nFix the settings above, then start again.")
    procs = []
    if not real:
        DATA.mkdir(exist_ok=True)
        # Keep test accounts and data between runs. Import only once something has been saved.
        keep = ["--export-on-exit", str(DATA)]
        if (DATA / "firebase-export-metadata.json").exists():
            keep = ["--import", str(DATA), *keep]
        procs.append(Proc("database", [npx, "firebase", "emulators:start", "--project", "demo-boost", *keep], ROOT))
    procs += [
        Proc("api", [str(venv_python()), "-m", "uvicorn", "boost.main:app", "--reload", "--port", "8000"], API),
        Proc("web", [npm, "run", "dev"], WEB),
    ]
    stop = threading.Event()
    if real:
        project = read_env(API / ".env").get("FIREBASE_PROJECT_ID")
        say(f"Boost is starting with the real Firebase project {project}. Open http://localhost:5173")
        print("   Accounts and data are kept in that project, not on this computer.", flush=True)
    else:
        threading.Thread(target=keep_saving, args=(npx, stop), daemon=True).start()
        say("Boost is starting. Open http://localhost:5173  (database console: http://localhost:4000)")
        print("   Test accounts and data are saved every 30 seconds and when you stop.", flush=True)
    print("   Press Ctrl+C to stop everything.\n", flush=True)
    try:
        while all(p.p.poll() is None for p in procs):
            time.sleep(0.5)
        failed = [p.name for p in procs if p.p.poll() is not None]
        print(f"\n{', '.join(failed)} stopped. Stopping the rest.", flush=True)
    except KeyboardInterrupt:
        print("\nStopping…", flush=True)
    finally:
        stop.set()
        if not real and procs[0].p.poll() is None and database_ready():
            print("Saving test accounts and data…", flush=True)
            print("Saved." if save_database(npx) else "Couldn't save this time.", flush=True)
        for p in reversed(procs):
            p.stop()


# Run with the API's Python, which already has Google's sign-in library.
TURN_ON_TWO_STEP = """
import sys
import google.auth
from google.auth.transport.requests import AuthorizedSession
from google.oauth2 import service_account

project, key_file = sys.argv[1], sys.argv[2]
scopes = ["https://www.googleapis.com/auth/cloud-platform"]
if key_file:
    creds = service_account.Credentials.from_service_account_file(key_file, scopes=scopes)
else:
    creds, _ = google.auth.default(scopes=scopes)
res = AuthorizedSession(creds).patch(
    f"https://identitytoolkit.googleapis.com/admin/v2/projects/{project}/config?updateMask=mfa",
    json={"mfa": {"providerConfigs": [{"state": "ENABLED", "totpProviderConfig": {"adjacentIntervals": 5}}]}},
    timeout=30,
)
if res.ok:
    print("   Done. People can now turn on two-step sign-in in Settings > Account and security.")
else:
    print("   Firebase said:", res.status_code, res.text[:400])
    sys.exit(1)
"""


def two_step() -> None:
    """Two-step sign-in with an authenticator app is off in new Firebase projects, and the Firebase
    console has no switch for it. This turns it on with the project's private key."""
    if not uses_real_firebase():
        sys.exit("Two-step sign-in can't be tried with the local test database. Set USE_EMULATORS=false first.")
    if not venv_python().exists():
        sys.exit("Run  python scripts/dev.py setup  first.")
    env = read_env(API / ".env")
    key_file = env.get("FIREBASE_KEY_FILE", "")
    if key_file and not Path(key_file).is_absolute():
        key_file = str(API / key_file)
    say(f"Turning on two-step sign-in for {env.get('FIREBASE_PROJECT_ID')}")
    try:
        run([str(venv_python()), "-c", TURN_ON_TWO_STEP, env.get("FIREBASE_PROJECT_ID", ""), key_file], cwd=API)
    except subprocess.CalledProcessError:
        print("\n   If the message mentions Identity Platform: in the Firebase console open Authentication >")
        print("   Settings and choose Upgrade (it stays free for up to 3,000 people a day), then run this again.")
        sys.exit(1)


def test() -> None:
    if not venv_python().exists():
        sys.exit("Run  python scripts/dev.py setup  first.")
    say("API tests")
    run([str(venv_python()), "-m", "pytest"], cwd=API)
    say("Website type check")
    run([tool("npm"), "run", "typecheck"], cwd=WEB)
    say("Website tests")
    run([tool("npm"), "test"], cwd=WEB)


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else "help"
    if command == "setup":
        setup(with_speech="--no-speech" not in sys.argv)
    elif command == "start":
        start()
    elif command == "test":
        test()
    elif command == "check":
        sys.exit(0 if check() else 1)
    elif command == "two-step":
        two_step()
    else:
        print(__doc__)
