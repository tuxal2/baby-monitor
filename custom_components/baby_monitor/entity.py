"""Base entity for the Baby Monitor integration."""

from __future__ import annotations

from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity import Entity

from . import BabyMonitorConfigEntry
from .const import DOMAIN


class BabyMonitorEntity(Entity):
    """Entity that follows the event stream."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, entry: BabyMonitorConfigEntry, key: str) -> None:
        """Initialize the entity."""
        self._client = entry.runtime_data
        self._attr_translation_key = key
        self._attr_unique_id = f"{entry.entry_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name=entry.title,
            entry_type=DeviceEntryType.SERVICE,
        )

    async def async_added_to_hass(self) -> None:
        """Subscribe to updates."""
        self.async_on_remove(self._client.add_listener(self.async_write_ha_state))
