"""Binary sensors for the Baby Monitor integration."""

from __future__ import annotations

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import BabyMonitorConfigEntry
from .entity import BabyMonitorEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: BabyMonitorConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the binary sensors."""
    async_add_entities([NoiseSensor(entry, "noise"), MonitoringSensor(entry, "monitoring")])


class NoiseSensor(BabyMonitorEntity, BinarySensorEntity):
    """On while the baby is loud."""

    _attr_device_class = BinarySensorDeviceClass.SOUND

    @property
    def available(self) -> bool:
        """Without a listening phone there is no statement about noise."""
        return self._client.active

    @property
    def is_on(self) -> bool:
        """Return whether noise is detected."""
        return self._client.noise


class MonitoringSensor(BabyMonitorEntity, BinarySensorEntity):
    """On while the baby's phone is listening. Always available on purpose."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY

    @property
    def is_on(self) -> bool:
        """Return whether the phone is listening."""
        return self._client.active
