"""FastAPI app factory: the homr OMR endpoint (spec §6.3).

Local-only for now: the deployed backend at api.numtags.app is the Worker in
services/src (catalog bot + bbstags proxy), which answers POST /omr with a 503
until homr's licensing and accuracy are settled (spec §14). This app is the
harness for that evaluation (`npm run bbstags -- <id> --omr http://localhost:8000`).
"""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import omr
from .config import Settings, load_settings
from .ratelimit import SlidingWindowRateLimiter


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or load_settings()
    app = FastAPI(
        title="numtags OMR",
        description="Image/GIF/PDF → MusicXML via the homr CLI.",
        version="0.1.0",
    )
    app.state.settings = settings
    app.state.write_limiter = SlidingWindowRateLimiter(
        settings.rate_limit_write_requests, settings.rate_limit_window_seconds
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_methods=["POST"],
        allow_headers=["*"],
        expose_headers=["X-Confidence", "X-Pdf-Pages"],
    )

    app.include_router(omr.router)

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        return {"status": "ok"}

    return app


app = create_app()
