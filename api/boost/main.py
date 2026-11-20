import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__
from .account.routes import router as account_router
from .assistant.routes import router as assistant_router
from .captures.routes import router as captures_router
from .common.limits import RateLimit, SecurityHeaders
from .config import get_settings
from .connections.routes import router as connections_router
from .errors import install_error_handlers
from .focus.routes import router as focus_router
from .jobs.routes import router as jobs_router
from .jobs.runner import start_in_process
from .meetings.routes import router as meetings_router
from .mentoring.links import router as mentor_links_router
from .mentoring.mentor import router as mentor_router
from .notices.routes import router as notices_router
from .planning.routes import router as planning_router
from .progress.routes import router as progress_router
from .suggestions.routes import router as suggestions_router
from .support.routes import router as support_router
from .tasks.routes import router as tasks_router
from .templates.routes import router as templates_router
from .today.routes import router as today_router
from .wellbeing.routes import router as wellbeing_router

ROUTERS = [
    account_router,
    tasks_router,
    planning_router,
    assistant_router,
    meetings_router,
    notices_router,
    connections_router,
    mentor_links_router,
    focus_router,
    captures_router,
    today_router,
    templates_router,
    suggestions_router,
    wellbeing_router,
    support_router,
    progress_router,
    mentor_router,
    jobs_router,
]


def create_app() -> FastAPI:
    settings = get_settings()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    if settings.firebase_auth_domain and settings.web_auth_domain != settings.firebase_auth_domain.strip():
        logging.getLogger("boost").warning(
            "FIREBASE_AUTH_DOMAIN in api/.env is the storage address. Using %s for sign-in instead; "
            "please change it in api/.env.",
            settings.web_auth_domain,
        )
    if settings.app_env == "production" and not settings.data_key.strip():
        logging.getLogger("boost").error(
            "DATA_KEY is not set: private notes, check-ins and captures are being saved WITHOUT encryption. "
            "Set DATA_KEY in the hosting settings (see SETUP.md)."
        )

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        from .store import get_store

        start_in_process(get_store)
        yield

    app = FastAPI(
        lifespan=lifespan,
        title="Boost API",
        version=__version__,
        docs_url="/api/docs" if settings.app_env != "production" else None,
        openapi_url="/api/openapi.json" if settings.app_env != "production" else None,
    )
    install_error_handlers(app)
    app.add_middleware(SecurityHeaders)
    if settings.app_env != "test":
        app.add_middleware(RateLimit, per_minute=600)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_list,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )
    # Smaller pages and answers over the network. Pictures, audio and video are left as they are.
    app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)

    @app.get("/api/health", tags=["health"])
    def health():
        return {
            "ok": True,
            "version": __version__,
            "speech": settings.speech_engine,
            "ai": "gemini" if settings.ai_ready else "rules",
        }

    @app.get("/api/web-config.js", include_in_schema=False)
    def web_config():
        """Firebase settings for the website, read when the page opens. Empty values mean
        "use what was built into the website" (development)."""
        values = {
            "apiKey": settings.firebase_web_api_key,
            "authDomain": settings.web_auth_domain,
            "projectId": settings.firebase_project_id if settings.firebase_web_api_key else "",
            "appId": settings.firebase_web_app_id,
            "useEmulators": settings.use_emulators,
            "idleMinutes": settings.idle_sign_out_minutes,
        }
        values = {k: v for k, v in values.items() if v not in ("", None)}
        body = f"window.BOOST_CONFIG = {json.dumps(values, indent=1)};\n"
        return Response(body, media_type="application/javascript", headers={"Cache-Control": "no-cache"})

    for router in ROUTERS:
        app.include_router(router)
    if settings.web_dir:
        _serve_website(app, Path(settings.web_dir))
    return app


def _serve_website(app: FastAPI, folder: Path) -> None:
    """Serves the built website from this server. Any path that isn't the API or a file gets
    index.html, so links like /tasks/123 open the right page."""
    index = folder / "index.html"
    if not index.exists():
        logging.getLogger("boost").warning("WEB_DIR is set but %s has no index.html", folder)
        return
    root = folder.resolve()

    @app.get("/{path:path}", include_in_schema=False)
    def website(path: str):
        if path == "api" or path.startswith("api/"):
            raise StarletteHTTPException(404)
        target = (root / path).resolve()
        if path and target.is_file() and target.is_relative_to(root):
            # Built files have a content hash in their name, so they can be kept for a long time.
            cache = "public, max-age=31536000, immutable" if path.startswith("assets/") else "no-cache"
            return FileResponse(target, headers={"Cache-Control": cache})
        return FileResponse(index, headers={"Cache-Control": "no-cache"})


app = create_app()
