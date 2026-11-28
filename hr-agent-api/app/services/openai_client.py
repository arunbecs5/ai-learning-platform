"""Minimal OpenAI HTTP client with retries and a circuit breaker.

The breaker prevents every request from paying the full retry/timeout cost
while OpenAI is rate limited or out of quota: after a failure the provider is
treated as unavailable for a cooldown period and callers use the labeled
`demo-fallback` path instead.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import httpx

from app.core.config import Settings

logger = logging.getLogger("hr_agent.openai")

_RETRYABLE_STATUS = {408, 409, 429, 500, 502, 503, 504}
_LONG_COOLDOWN_CODES = {"insufficient_quota", "credit_balance_exhausted", "billing_hard_limit_reached",
                        "invalid_api_key", "account_deactivated"}


class OpenAIUnavailable(Exception):
    """OpenAI could not serve the request (not configured, failing, or cooling down)."""

    def __init__(self, reason: str, *, code: str | None = None, retryable: bool = False,
                 retry_after: float | None = None):
        super().__init__(reason)
        self.reason = reason
        self.code = code
        self.retryable = retryable
        self.retry_after = retry_after


class CircuitBreaker:
    def __init__(self) -> None:
        self._open_until = 0.0
        self.last_error: str | None = None

    @property
    def is_open(self) -> bool:
        return time.monotonic() < self._open_until

    def trip(self, reason: str, cooldown: float) -> None:
        self._open_until = time.monotonic() + cooldown
        self.last_error = reason

    def reset(self) -> None:
        self._open_until = 0.0
        self.last_error = None


class OpenAIClient:
    def __init__(self, settings: Settings, name: str):
        self._settings = settings
        self.name = name
        self.breaker = CircuitBreaker()

    @property
    def configured(self) -> bool:
        return self._settings.openai_configured

    @property
    def available(self) -> bool:
        return self.configured and not self.breaker.is_open

    @property
    def last_error(self) -> str | None:
        return self.breaker.last_error

    async def post(self, path: str, payload: dict[str, Any], *, timeout: float, attempts: int = 2,
                   force: bool = False, max_backoff: float = 5.0) -> dict[str, Any]:
        if not self.configured:
            raise OpenAIUnavailable("OPENAI_API_KEY is not configured", code="not_configured")
        if self.breaker.is_open and not force:
            raise OpenAIUnavailable(self.breaker.last_error or "OpenAI temporarily unavailable", code="circuit_open")

        url = f"{self._settings.openai_base_url}{path}"
        headers = {"Authorization": f"Bearer {self._settings.openai_api_key}"}
        error: OpenAIUnavailable | None = None
        for attempt in range(1, attempts + 1):
            try:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.post(url, headers=headers, json=payload)
                if response.status_code == 200:
                    self.breaker.reset()
                    return response.json()
                error = self._classify(response)
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                error = OpenAIUnavailable(f"{type(exc).__name__} calling OpenAI", code="network", retryable=True)
            except ValueError:
                error = OpenAIUnavailable("OpenAI returned a non-JSON response", code="bad_response", retryable=True)

            logger.warning("OpenAI %s attempt %d/%d failed: %s", self.name, attempt, attempts, error.reason)
            if not error.retryable or attempt == attempts:
                break
            delay = error.retry_after if error.retry_after is not None else 0.5 * 2 ** (attempt - 1)
            await asyncio.sleep(min(delay, max_backoff))

        assert error is not None
        long = error.code in _LONG_COOLDOWN_CODES
        self.breaker.trip(error.reason, self._settings.openai_long_cooldown_seconds if long
                          else self._settings.openai_cooldown_seconds)
        raise error

    @staticmethod
    def _classify(response: httpx.Response) -> OpenAIUnavailable:
        code = None
        try:
            body = response.json()
            err = body.get("error") if isinstance(body, dict) else None
            if isinstance(err, dict):
                code = err.get("code") or err.get("type")
        except ValueError:
            pass
        retry_after = None
        try:
            retry_after = float(response.headers.get("retry-after", ""))
        except ValueError:
            pass
        reason = f"HTTP {response.status_code}" + (f" ({code})" if code else "")
        retryable = response.status_code in _RETRYABLE_STATUS and code not in _LONG_COOLDOWN_CODES
        return OpenAIUnavailable(reason, code=str(code) if code else str(response.status_code),
                                 retryable=retryable, retry_after=retry_after)
