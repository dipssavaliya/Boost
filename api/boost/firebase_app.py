"""Connects to Firebase (or the local emulators)."""

import os
from functools import lru_cache
from pathlib import Path

import firebase_admin

from .config import API_ROOT, get_settings


@lru_cache
def firebase() -> firebase_admin.App:
    settings = get_settings()
    if settings.use_emulators:
        # The Firebase libraries look for these to talk to the local emulators instead of Google.
        os.environ.setdefault("FIRESTORE_EMULATOR_HOST", settings.firestore_emulator_host)
        os.environ.setdefault("FIREBASE_AUTH_EMULATOR_HOST", settings.auth_emulator_host)
        os.environ.setdefault("GOOGLE_CLOUD_PROJECT", settings.firebase_project_id)
    options = {"projectId": settings.firebase_project_id}
    if firebase_admin._apps:  # already started (e.g. reload in development)
        return firebase_admin.get_app()
    if settings.use_emulators:
        # Emulators need no key file.
        from google.auth.credentials import AnonymousCredentials

        class _EmulatorCredential(firebase_admin.credentials.Base):
            def get_credential(self):
                return AnonymousCredentials()

        return firebase_admin.initialize_app(_EmulatorCredential(), options)
    key_file = settings.firebase_key_file.strip()
    if key_file:
        # A private key file for the project (running a real project from a computer).
        path = Path(key_file) if Path(key_file).is_absolute() else (API_ROOT / key_file).resolve()
        if not path.is_file():
            raise RuntimeError(f"FIREBASE_KEY_FILE points to {path}, but there is no file there.")
        # Other Google libraries (file storage, Cloud Run jobs) look for the same key here.
        os.environ.setdefault("GOOGLE_APPLICATION_CREDENTIALS", str(path))
        return firebase_admin.initialize_app(firebase_admin.credentials.Certificate(str(path)), options)
    # In the cloud, Google provides the credentials (or gcloud's sign-in on a computer).
    return firebase_admin.initialize_app(options=options)
