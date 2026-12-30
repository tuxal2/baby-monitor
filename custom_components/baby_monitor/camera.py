"""Live view for the Baby Monitor integration.

Home Assistant only forwards the signaling. Video and audio flow directly
between the baby's phone and the device showing the dashboard.
"""

from __future__ import annotations

from typing import Any

from webrtc_models import RTCIceCandidateInit

from homeassistant.components.camera import (
    Camera,
    CameraEntityFeature,
    WebRTCAnswer,
    WebRTCCandidate,
    WebRTCError,
    WebRTCSendMessage,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import BabyMonitorConfigEntry
from .client import BabyMonitorError
from .entity import BabyMonitorEntity

ERROR_CODE = "baby_monitor_webrtc_failed"

# There are no still images: they would need the camera to run all the time
PLACEHOLDER = (
    b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">'
    b'<rect width="640" height="360" fill="#14141c"/>'
    b'<circle cx="320" cy="180" r="56" fill="none" stroke="#8a8aa0" stroke-width="6"/>'
    b'<path d="M302 150l50 30-50 30z" fill="#8a8aa0"/></svg>'
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: BabyMonitorConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the camera."""
    async_add_entities([BabyMonitorCamera(entry, "live")])


class BabyMonitorCamera(BabyMonitorEntity, Camera):
    """Live view of the baby's phone."""

    _attr_supported_features = CameraEntityFeature.STREAM

    def __init__(self, entry: BabyMonitorConfigEntry, key: str) -> None:
        """Initialize the camera."""
        Camera.__init__(self)
        BabyMonitorEntity.__init__(self, entry, key)
        self.content_type = "image/svg+xml"

    @property
    def available(self) -> bool:
        """Return whether the baby's phone is there."""
        return self._client.active

    async def async_camera_image(
        self, width: int | None = None, height: int | None = None
    ) -> bytes | None:
        """Return a placeholder."""
        return PLACEHOLDER

    async def async_handle_async_webrtc_offer(
        self, offer_sdp: str, session_id: str, send_message: WebRTCSendMessage
    ) -> None:
        """Forward the offer; the answer arrives through the event stream."""

        @callback
        def _on_message(message: dict[str, Any]) -> None:
            event = message.get("event")
            if event == "answer":
                send_message(WebRTCAnswer(message["sdp"]))
            elif event == "candidate":
                send_message(
                    WebRTCCandidate(RTCIceCandidateInit.from_dict(message["candidate"]))
                )
            elif event == "error":
                send_message(WebRTCError(ERROR_CODE, str(message.get("message"))))
                self._client.remove_viewer(session_id)

        self._client.add_viewer(session_id, _on_message)
        try:
            await self._client.async_send_webrtc("offer", session_id, sdp=offer_sdp)
        except BabyMonitorError as err:
            self._client.remove_viewer(session_id)
            send_message(WebRTCError(ERROR_CODE, str(err)))

    async def async_on_webrtc_candidate(
        self, session_id: str, candidate: RTCIceCandidateInit
    ) -> None:
        """Forward a candidate of the viewing device."""
        try:
            await self._client.async_send_webrtc(
                "candidate", session_id, candidate=candidate.to_dict()
            )
        except BabyMonitorError:
            # The connection attempt fails on its own in this case
            return

    @callback
    def close_webrtc_session(self, session_id: str) -> None:
        """Tell the phone that nobody is watching any more."""
        self._client.remove_viewer(session_id)
        self.hass.async_create_background_task(
            self._async_close(session_id), "baby_monitor_close_live_view"
        )

    async def _async_close(self, session_id: str) -> None:
        try:
            await self._client.async_send_webrtc("close", session_id)
        except BabyMonitorError:
            # The phone closes abandoned connections by itself
            return
