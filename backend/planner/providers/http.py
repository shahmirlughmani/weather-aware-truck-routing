"""One shared HTTP client for every upstream call (connection reuse, common headers)."""
from __future__ import annotations

from functools import lru_cache

import httpx
from django.conf import settings


class UpstreamError(Exception):
    """A third-party service failed, timed out or answered with something unusable."""

    def __init__(self, service: str, message: str, status: int | None = None):
        super().__init__(f"{service}: {message}")
        self.service = service
        self.message = message
        self.status = status


@lru_cache(maxsize=1)
def client() -> httpx.Client:
    return httpx.Client(
        timeout=settings.UPSTREAM_TIMEOUT_S,
        headers={"User-Agent": settings.UPSTREAM_USER_AGENT},
        follow_redirects=True,
    )


def request_json(service: str, method: str, url: str, *, ok_statuses: tuple[int, ...] = (200,), **kwargs):
    """Send a request and return `(status, parsed_json)`.

    Statuses outside `ok_statuses`, network failures and non-JSON bodies all
    surface as `UpstreamError` so callers handle one failure type.
    """
    try:
        response = client().request(method, url, **kwargs)
    except httpx.HTTPError as exc:
        raise UpstreamError(service, f"request failed ({exc.__class__.__name__})") from exc
    if response.status_code not in ok_statuses:
        raise UpstreamError(service, f"unexpected HTTP {response.status_code}", response.status_code)
    try:
        return response.status_code, response.json()
    except ValueError as exc:
        raise UpstreamError(service, "response was not JSON", response.status_code) from exc
