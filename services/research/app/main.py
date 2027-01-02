"""HTTP interface. Stateless: results are returned to the web app, which stores them."""

import hmac
import json
import logging
import os
import sys
import threading
import time
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from .analyse import research
from .discover import CATEGORIES, discover
from .fetch import Fetcher, FetchError

MIN_KEY_LENGTH = 32
MAX_CONCURRENT = 4

logger = logging.getLogger("research")
logger.setLevel(logging.INFO)
logger.addHandler(logging.StreamHandler(sys.stdout))
logger.propagate = False


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ResearchRequest(Strict):
    url: str = Field(min_length=8, max_length=2000)


class DiscoverRequest(Strict):
    category: Literal[tuple(CATEGORIES)]
    city: str = Field(min_length=2, max_length=100, pattern=r"^[^\x00-\x1f\x7f]+$")
    country: str = Field(pattern=r"^[A-Z]{2}$")
    limit: int = Field(default=20, ge=1, le=50)


def create_app(api_key: str | None = None, make_fetcher=Fetcher) -> FastAPI:
    key = api_key if api_key is not None else os.environ.get("RESEARCH_API_KEY", "")
    slots = threading.BoundedSemaphore(MAX_CONCURRENT)
    app = FastAPI(title="Research service", docs_url=None, redoc_url=None, openapi_url=None)

    def authorise(authorization: Annotated[str, Header()] = ""):
        if len(key) < MIN_KEY_LENGTH:
            raise HTTPException(503, "The service has no valid RESEARCH_API_KEY")
        if not hmac.compare_digest(authorization.encode(), f"Bearer {key}".encode()):
            raise HTTPException(401, "Not authorised")

    def run(name, work):
        if not slots.acquire(timeout=5):
            raise HTTPException(429, "Too many tasks are running", headers={"Retry-After": "10"})
        started, outcome = time.monotonic(), "error"
        try:
            with make_fetcher() as fetcher:
                result = work(fetcher)
            outcome = "ok"
            return result
        except FetchError as error:
            outcome = "fetch_failed"
            # 422: the target could not be read. Retrying is the caller's decision.
            return JSONResponse({"failure": str(error)}, status_code=422)
        finally:
            slots.release()
            elapsed = int((time.monotonic() - started) * 1000)
            logger.info(json.dumps({"event": name, "outcome": outcome, "ms": elapsed}))

    @app.exception_handler(Exception)
    def unexpected(_request: Request, error: Exception):
        logger.error(json.dumps({"event": "unexpected_error", "type": type(error).__name__}))
        return JSONResponse({"detail": "Unexpected error"}, status_code=500)

    @app.get("/health")
    def health():
        ready = len(key) >= MIN_KEY_LENGTH
        return JSONResponse({"status": "ok" if ready else "misconfigured"}, status_code=200 if ready else 503)

    @app.post("/research", dependencies=[Depends(authorise)])
    def research_route(body: ResearchRequest):
        return run("research", lambda fetcher: research(body.url, fetcher))

    @app.post("/discover", dependencies=[Depends(authorise)])
    def discover_route(body: DiscoverRequest):
        return run(
            "discover",
            lambda fetcher: {"results": discover(body.category, body.city, body.country, body.limit, fetcher)},
        )

    return app


app = create_app()
