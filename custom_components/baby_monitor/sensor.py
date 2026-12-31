"""Sensors for the Baby Monitor integration."""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.const import ATTR_BATTERY_CHARGING, PERCENTAGE, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import BabyMonitorConfigEntry
from .const import STATUS_UNREACHABLE, STATUSES
from .entity import BabyMonitorEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: BabyMonitorConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the sensors."""
    async_add_entities(
        [
            StatusSensor(entry, "status"),
            LevelSensor(entry, "level"),
            BatterySensor(entry, "battery"),
        ]
    )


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


class BatterySensor(BabyMonitorEntity, SensorEntity):
    """Battery of the baby's phone. Keeps the last value if the phone is lost."""

    _attr_device_class = SensorDeviceClass.BATTERY
    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_state_class = SensorStateClass.MEASUREMENT

    @property
    def available(self) -> bool:
        """Return whether the phone reported its battery."""
        return (
            self._client.status != STATUS_UNREACHABLE
            and self._client.battery is not None
        )

    @property
    def native_value(self) -> int | None:
        """Return the battery level."""
        return self._client.battery

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        """Return whether the phone is charging, None if unknown."""
        return {ATTR_BATTERY_CHARGING: self._client.charging}
