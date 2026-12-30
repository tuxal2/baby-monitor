"""The Baby Monitor integration."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_TOKEN, CONF_URL, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .client import BabyMonitorAuthError, BabyMonitorClient
from .const import (
    CONF_DURATION,
    CONF_SENSITIVITY,
    CONF_SESSION,
    DEFAULT_DURATION,
    DEFAULT_SENSITIVITY,
)

PLATFORMS = [Platform.BINARY_SENSOR, Platform.CAMERA, Platform.SENSOR]

type BabyMonitorConfigEntry = ConfigEntry[BabyMonitorClient]


async def async_setup_entry(hass: HomeAssistant, entry: BabyMonitorConfigEntry) -> bool:
    """Set up Baby Monitor from a config entry."""
    client = BabyMonitorClient(
        async_get_clientsession(hass),
        entry.data[CONF_URL],
        entry.data[CONF_TOKEN],
        entry.data[CONF_SESSION],
        entry.options.get(CONF_SENSITIVITY, DEFAULT_SENSITIVITY),
        entry.options.get(CONF_DURATION, DEFAULT_DURATION),
    )
    entry.runtime_data = client

    async def _run() -> None:
        try:
            await client.run()
        except BabyMonitorAuthError:
            entry.async_start_reauth(hass)

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_create_background_task(hass, _run(), "baby_monitor_events")
    entry.async_on_unload(entry.add_update_listener(_async_reload))
    return True


async def _async_reload(hass: HomeAssistant, entry: BabyMonitorConfigEntry) -> None:
    """Reconnect with the new options."""
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: BabyMonitorConfigEntry) -> bool:
    """Unload a config entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
