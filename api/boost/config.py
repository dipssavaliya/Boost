from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

API_ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=API_ROOT / ".env", env_file_encoding="utf-8", extra="ignore")

    app_env: Literal["development", "test", "production"] = "development"

    firebase_project_id: str = "demo-boost"
    use_emulators: bool = True
    # Only for a real Firebase project run from a computer: the project's private key file
    # (Project settings > Service accounts). Empty = Google's own sign-in (Google Cloud, or gcloud).
    firebase_key_file: str = ""
    firestore_emulator_host: str = "localhost:8080"
    auth_emulator_host: str = "localhost:9099"
    # "memory" keeps everything in this process only. Used by the automated tests.
    store: Literal["firestore", "memory"] = "firestore"

    cors_origins: str = "http://localhost:5173"
    # Minutes without any use before the website signs the person out (0 = never).
    idle_sign_out_minutes: int = Field(default=25, ge=0, le=24 * 60)
    data_key: str = ""

    upload_dir: Path = API_ROOT / "data" / "uploads"
    max_upload_mb: int = 500

    speech_engine: Literal["whisper", "off"] = "whisper"
    speech_model: str = "small"
    speech_device: str = "cpu"
    speech_compute: str = "int8"
    # Where Whisper models are kept. Empty = the default cache. The container image fills this at build time.
    speech_model_dir: str = ""

    # Where long work (speech to text, meeting notes) runs:
    #   thread         inside this server (development, or one always-on server)
    #   cloud-run-job  as a Google Cloud Run Job, started for each recording (hosted)
    meeting_runner: Literal["thread", "cloud-run-job"] = "thread"
    worker_job: str = "boost-worker"
    worker_region: str = ""
    # Google Cloud project for the Cloud Run Job. Empty = the Firebase project.
    google_cloud_project: str = ""

    # The built website (web/dist). When set, this server also serves the website, so one
    # service is enough when hosted.
    web_dir: Path | None = None
    # Firebase settings the website needs (Project settings > Your apps). Sent to the browser at
    # start, so the same build works for any project. Empty = use the values built into the website.
    firebase_web_api_key: str = ""
    firebase_auth_domain: str = ""
    firebase_web_app_id: str = ""

    ai_service: Literal["gemini", "rules"] = "rules"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"

    # Where the website runs. Used for links in emails and after connecting a calendar.
    app_url: str = "http://localhost:5173"

    # Codes Sapphire gives to approved mentors and managers, comma separated. Choosing
    # "A mentor or manager" in Settings asks for one. With the local emulators and no codes set,
    # the code is LOCAL-MENTOR, so mentor screens can be tried on a computer.
    mentor_codes: str = ""

    # Calendar connections (optional). Without these, Settings says the connection isn't set up.
    google_client_id: str = ""
    google_client_secret: str = ""
    microsoft_client_id: str = ""
    microsoft_client_secret: str = ""

    # Files people add (captures, screenshots, my files): kept in this folder, or in a
    # Cloud Storage bucket when one is named.
    files_dir: Path = API_ROOT / "data" / "files"
    storage_bucket: str = ""
    max_file_mb: int = 100

    # Email for notifications (optional)
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    mail_from: str = ""

    # Where "Ask for help" sends problems with Boost itself (the platform support team). Optional:
    # without it, requests are still saved in the database (supportRequests).
    support_email: str = ""

    # Background jobs (reminders, clean-up, calendar sync). "true" runs them inside the API;
    # a hosted setup calls POST /api/jobs/run every few minutes with JOBS_KEY instead.
    jobs_in_process: bool = True
    jobs_key: str = ""

    @field_validator("upload_dir", "files_dir", mode="after")
    @classmethod
    def _absolute(cls, value: Path) -> Path:
        return value if value.is_absolute() else (API_ROOT / value).resolve()

    @field_validator("web_dir", mode="before")
    @classmethod
    def _optional_dir(cls, value):
        return value or None

    @property
    def cloud_project(self) -> str:
        return self.google_cloud_project or self.firebase_project_id

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def ai_ready(self) -> bool:
        return self.ai_service == "gemini" and bool(self.gemini_api_key)

    @property
    def mentor_code_list(self) -> list[str]:
        codes = [c.strip().upper() for c in self.mentor_codes.split(",") if c.strip()]
        if not codes and self.use_emulators and self.app_env == "development":
            codes = [LOCAL_MENTOR_CODE]
        return codes

    @property
    def web_auth_domain(self) -> str:
        """The sign-in address for the website. The storage address (….firebasestorage.app or
        ….appspot.com) is sometimes copied by mistake; Google sign-in can't work with it."""
        domain = self.firebase_auth_domain.strip()
        if domain.endswith((".firebasestorage.app", ".appspot.com")):
            return f"{self.firebase_project_id}.firebaseapp.com"
        return domain

    @property
    def email_ready(self) -> bool:
        return bool(self.smtp_host and self.mail_from)


LOCAL_MENTOR_CODE = "LOCAL-MENTOR"


@lru_cache
def get_settings() -> Settings:
    return Settings()
