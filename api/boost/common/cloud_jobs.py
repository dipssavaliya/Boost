"""Starts a Google Cloud Run Job for long work, so the web server never waits on it.

The job uses the same container image as the API and runs  python -m boost.worker <args>.
Only used when MEETING_RUNNER=cloud-run-job.
"""

import logging

import httpx

from ..config import get_settings
from ..errors import AppError

log = logging.getLogger("boost.jobs")
RUN_URL = "https://run.googleapis.com/v2/projects/{project}/locations/{region}/jobs/{job}:run"


class WorkerUnavailable(AppError):
    def __init__(self):
        super().__init__(
            503,
            "worker_unavailable",
            "Boost couldn't start working on this right now. Please press Try again in a minute.",
        )


def _token() -> str:
    import google.auth
    from google.auth.transport.requests import Request

    credentials, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/cloud-platform"])
    credentials.refresh(Request())
    return credentials.token


def run(args: list[str]) -> str:
    """Starts one run of the worker job with these arguments. Returns the run's name."""
    settings = get_settings()
    if not settings.worker_region:
        log.error("MEETING_RUNNER is cloud-run-job but WORKER_REGION is empty")
        raise WorkerUnavailable()
    url = RUN_URL.format(project=settings.cloud_project, region=settings.worker_region, job=settings.worker_job)
    body = {"overrides": {"containerOverrides": [{"args": args}], "taskCount": 1}}
    try:
        res = httpx.post(url, json=body, headers={"Authorization": f"Bearer {_token()}"}, timeout=30)
    except Exception as exc:
        log.warning("Could not reach Cloud Run to start the worker: %s", type(exc).__name__)
        raise WorkerUnavailable() from exc
    if res.status_code >= 300:
        log.warning("Cloud Run refused to start the worker (%s): %s", res.status_code, res.text[:300])
        raise WorkerUnavailable()
    return (res.json().get("metadata") or {}).get("name", "")
