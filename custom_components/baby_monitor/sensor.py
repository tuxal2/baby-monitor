"""Sensors for the Baby Monitor integration."""

from __future__ import annotations

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.const import PERCENTAGE, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import BabyMonitorConfigEntry
from .const import STATUSES
from .entity import BabyMonitorEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: BabyMonitorConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the sensors."""
    async_add_entities([StatusSensor(entry, "status"), LevelSensor(entry, "level")])


class StatusSensor(BabyMonitorEntity, SensorEntity):
    """Why monitoring is running or not."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = STATUSES

    @property
    def native_value(self) -> str:
        """Return the status."""
        return self._client.status


class LevelSensor(BabyMonitorEntity, SensorEntity):
    """Peak level since the last report, helps to choose the sensitivity."""

    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_state_class = SensorStateClass.MEASUREMENT

    @property
    def available(self) -> bool:
        """Return whether a level is known."""
        return self._client.active

    @property
    def native_value(self) -> int | None:
        """Return the level."""
        return self._client.level
