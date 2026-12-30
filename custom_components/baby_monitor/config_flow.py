"""Config flow for the Baby Monitor integration."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any
from urllib.parse import urlsplit

import voluptuous as vol

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.const import CONF_TOKEN, CONF_URL
from homeassistant.core import callback
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import (
    NumberSelector,
    NumberSelectorConfig,
    TextSelector,
    TextSelectorConfig,
    TextSelectorType,
)

from .client import (
    BabyMonitorAuthError,
    BabyMonitorClient,
    BabyMonitorDisabledError,
    BabyMonitorError,
    BabyMonitorProxyError,
    BabyMonitorRedirectError,
    normalize_url,
)
from .const import (
    CONF_DURATION,
    CONF_SENSITIVITY,
    CONF_SESSION,
    DEFAULT_DURATION,
    DEFAULT_SENSITIVITY,
    DOMAIN,
)

PASSWORD = TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD))
USER_SCHEMA = vol.Schema(
    {
        vol.Required(CONF_URL): TextSelector(
            TextSelectorConfig(type=TextSelectorType.URL)
        ),
        vol.Required(CONF_TOKEN): PASSWORD,
        vol.Required(CONF_SESSION): TextSelector(),
    }
)


class BabyMonitorConfigFlow(ConfigFlow, domain=DOMAIN):
    """Handle the setup dialog."""

    VERSION = 1

    _detail = ""

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Return the options flow."""
        return BabyMonitorOptionsFlow()

    async def _async_validate(self, data: Mapping[str, Any]) -> dict[str, str]:
        self._detail = ""
        client = BabyMonitorClient(
            async_get_clientsession(self.hass),
            data[CONF_URL],
            data[CONF_TOKEN],
            data[CONF_SESSION],
            DEFAULT_SENSITIVITY,
            DEFAULT_DURATION,
        )
        try:
            await client.async_test()
        except BabyMonitorAuthError:
            return {"base": "invalid_auth"}
        except BabyMonitorDisabledError:
            return {"base": "bridge_disabled"}
        except BabyMonitorProxyError:
            return {"base": "proxy_denied"}
        except BabyMonitorRedirectError as err:
            self._detail = err.origin
            return {"base": "redirect"}
        except BabyMonitorError as err:
            self._detail = str(err)
            return {"base": "cannot_connect"}
        return {}

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for server, token and session."""
        errors: dict[str, str] = {}
        if user_input is not None:
            user_input = {key: value.strip() for key, value in user_input.items()}
            user_input[CONF_URL] = normalize_url(user_input[CONF_URL])
            self._async_abort_entries_match(
                {
                    CONF_URL: user_input[CONF_URL],
                    CONF_SESSION: user_input[CONF_SESSION],
                }
            )
            errors = await self._async_validate(user_input)
            # Proxies usually redirect http to https on the same host
            old, new = urlsplit(user_input[CONF_URL]), urlsplit(self._detail)
            if (
                errors.get("base") == "redirect"
                and (old.scheme, new.scheme) == ("http", "https")
                and old.hostname == new.hostname
            ):
                user_input[CONF_URL] = f"{self._detail}{old.path}"
                errors = await self._async_validate(user_input)
            if not errors:
                # The session name is a secret, so it is not used as the title
                return self.async_create_entry(title="Baby Monitor", data=user_input)

        return self.async_show_form(
            step_id="user",
            data_schema=self.add_suggested_values_to_schema(USER_SCHEMA, user_input),
            errors=errors,
            description_placeholders={"detail": self._detail},
        )

    async def async_step_reauth(
        self, entry_data: Mapping[str, Any]
    ) -> ConfigFlowResult:
        """Handle a rejected token."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for a new token."""
        errors: dict[str, str] = {}
        entry = self._get_reauth_entry()
        if user_input is not None:
            data = {CONF_TOKEN: user_input[CONF_TOKEN].strip()}
            errors = await self._async_validate({**entry.data, **data})
            if not errors:
                return self.async_update_reload_and_abort(entry, data_updates=data)

        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=vol.Schema({vol.Required(CONF_TOKEN): PASSWORD}),
            errors=errors,
            description_placeholders={"detail": self._detail},
        )


class BabyMonitorOptionsFlow(OptionsFlow):
    """Handle the options dialog."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for the detection settings."""
        if user_input is not None:
            return self.async_create_entry(data=user_input)

        options = self.config_entry.options
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        CONF_SENSITIVITY,
                        default=options.get(CONF_SENSITIVITY, DEFAULT_SENSITIVITY),
                    ): NumberSelector(NumberSelectorConfig(min=10, max=100, step=1)),
                    vol.Required(
                        CONF_DURATION,
                        default=options.get(CONF_DURATION, DEFAULT_DURATION),
                    ): NumberSelector(
                        NumberSelectorConfig(
                            min=0.5, max=10, step=0.5, unit_of_measurement="s"
                        )
                    ),
                }
            ),
        )
