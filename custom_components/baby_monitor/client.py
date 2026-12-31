"""Client for the event stream of the baby-monitor server."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
import json
import logging
from typing import Any
from urllib.parse import quote, urljoin, urlsplit

import aiohttp

from .const import STATUS_ACTIVE, STATUS_UNREACHABLE

_LOGGER = logging.getLogger(__name__)

# The server sends a heartbeat every 15 seconds
READ_TIMEOUT = 40
CONNECT_TIMEOUT = 10
RETRY_DELAY = 5


class BabyMonitorError(Exception):
    """The server could not be reached or gave an unexpected answer."""


class BabyMonitorAuthError(BabyMonitorError):
    """The token was rejected."""


class BabyMonitorProxyError(BabyMonitorError):
    """A reverse proxy denied access before the server was reached."""


class BabyMonitorRedirectError(BabyMonitorError):
    """The address redirects elsewhere."""

    def __init__(self, location: str) -> None:
        """Keep the target, without the path that contains the session name."""
        target = urlsplit(location)
        self.origin = f"{target.scheme}://{target.netloc}"
        super().__init__(f"Redirect to {self.origin}")


class BabyMonitorDisabledError(BabyMonitorError):
    """HA_TOKEN is not set on the server."""


def normalize_url(url: str) -> str:
    """Return the base address for whatever was pasted from the browser."""
    url = url.strip()
    if "://" not in url:
        url = f"https://{url}"
    parts = urlsplit(url)
    path = parts.path.rstrip("/")
    for marker in ("/s/", "/r/"):
        path = path.partition(marker)[0]
    return f"{parts.scheme}://{parts.netloc}{path}"


class BabyMonitorClient:
    """Keeps one event stream open and stores the latest state."""

    def __init__(
        self,
        http: aiohttp.ClientSession,
        url: str,
        token: str,
        session: str,
        sensitivity: float,
        duration: float,
    ) -> None:
        """Initialize the client."""
        self._http = http
        base, name = url.rstrip("/"), quote(session, safe="")
        self._url = f"{base}/api/ha/events/{name}"
        self._webrtc_url = f"{base}/api/ha/webrtc/{name}"
        self._viewers: dict[str, Callable[[dict[str, Any]], None]] = {}
        # Keeps offer, candidates and close in order
        self._send_lock = asyncio.Lock()
        self._headers = {"Authorization": f"Bearer {token}"}
        self._params = {"sensitivity": str(sensitivity), "duration": str(duration)}
        self._listeners: set[Callable[[], None]] = set()
        self.status = STATUS_UNREACHABLE
        self.noise = False
        self.level: int | None = None
        self.battery: int | None = None
        self.charging: bool | None = None

    @property
    def active(self) -> bool:
        """Return whether the baby's phone is monitoring right now."""
        return self.status == STATUS_ACTIVE

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Register a callback for state changes."""
        self._listeners.add(listener)
        return lambda: self._listeners.discard(listener)

    def add_viewer(
        self, viewer: str, listener: Callable[[dict[str, Any]], None]
    ) -> None:
        """Register the receiver of WebRTC messages for one live view."""
        self._viewers[viewer] = listener

    def remove_viewer(self, viewer: str) -> None:
        """Forget a live view."""
        self._viewers.pop(viewer, None)

    async def async_send_webrtc(self, event: str, viewer: str, **data: Any) -> None:
        """Send a WebRTC message to the baby's phone."""
        try:
            async with (
                self._send_lock,
                self._http.post(
                    self._webrtc_url,
                    headers=self._headers,
                    json={"event": event, "viewer": viewer, **data},
                    allow_redirects=False,
                    timeout=aiohttp.ClientTimeout(total=CONNECT_TIMEOUT),
                ) as response,
            ):
                if response.status == 409:
                    raise BabyMonitorError("The baby's phone is not connected")
                if response.status != 200:
                    raise BabyMonitorError(f"Unexpected answer: HTTP {response.status}")
        except (aiohttp.ClientError, TimeoutError) as err:
            raise BabyMonitorError(f"Server not reachable: {err}") from err

    def _update(self, status: str, noise: bool = False, level: int | None = None) -> None:
        self.status, self.noise, self.level = status, noise, level
        for listener in list(self._listeners):
            listener()

    def _request(self) -> Any:
        return self._http.get(
            self._url,
            headers=self._headers,
            params=self._params,
            allow_redirects=False,
            timeout=aiohttp.ClientTimeout(
                total=None, sock_connect=CONNECT_TIMEOUT, sock_read=READ_TIMEOUT
            ),
        )

    @staticmethod
    def _check(response: aiohttp.ClientResponse) -> None:
        if response.status in (301, 302, 303, 307, 308):
            raise BabyMonitorRedirectError(
                urljoin(str(response.url), response.headers.get("Location", ""))
            )
        # The server itself answers with JSON and never with 403
        if response.status == 403 or (
            response.status == 401 and response.content_type != "application/json"
        ):
            raise BabyMonitorProxyError(f"Access denied by proxy: {response.status}")
        if response.status == 401:
            raise BabyMonitorAuthError("Token rejected")
        if response.status == 503:
            raise BabyMonitorDisabledError("HA_TOKEN is not set on the server")
        if response.status != 200 or response.content_type != "text/event-stream":
            raise BabyMonitorError(f"Unexpected answer: HTTP {response.status}")

    async def async_test(self) -> None:
        """Check URL and token."""
        try:
            async with self._request() as response:
                self._check(response)
        except (aiohttp.ClientError, TimeoutError, ValueError) as err:
            raise BabyMonitorError(str(err)) from err

    async def _listen(self) -> None:
        async with self._request() as response:
            self._check(response)
            async for line in response.content:
                if not line.startswith(b"data:"):
                    continue
                message = json.loads(line[5:])
                if message.get("type") == "state":
                    # Missing on servers before 1.1.0
                    battery = message.get("battery") or {}
                    self.battery = battery.get("level")
                    self.charging = battery.get("charging")
                    self._update(
                        message["status"], bool(message["noise"]), message["level"]
                    )
                elif message.get("type") == "ha-viewer" and (
                    listener := self._viewers.get(message["viewer"])
                ):
                    listener(message)

    async def run(self) -> None:
        """Listen forever. Raises only if the token is rejected."""
        while True:
            try:
                await self._listen()
                _LOGGER.debug("Event stream closed by the server")
            except BabyMonitorAuthError:
                self._update(STATUS_UNREACHABLE)
                raise
            except (
                aiohttp.ClientError,
                TimeoutError,
                BabyMonitorError,
                ValueError,
                KeyError,
            ) as err:
                _LOGGER.debug("Event stream failed: %s", err)
            self._update(STATUS_UNREACHABLE)
            await asyncio.sleep(RETRY_DELAY)
