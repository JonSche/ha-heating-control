"""Heating Control: Heizpläne mit Tagestypen für Home Assistant."""

from __future__ import annotations

import logging
from pathlib import Path

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from .const import CARD_URL, DOMAIN, VERSION
from .manager import HeatingControlManager
from .websocket import async_register_websocket

_LOGGER = logging.getLogger(__name__)

PLATFORMS = [Platform.SELECT, Platform.SENSOR, Platform.SWITCH]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type HeatingControlConfigEntry = ConfigEntry[HeatingControlManager]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Websocket-API und Dashboard-Karte einmalig registrieren."""
    async_register_websocket(hass)
    await _async_register_card(hass)
    return True


async def _async_register_card(hass: HomeAssistant) -> None:
    if getattr(hass, "http", None) is None or "frontend" not in hass.config.components:
        _LOGGER.debug("Frontend nicht geladen, Karte wird nicht registriert")
        return
    try:
        from homeassistant.components.frontend import add_extra_js_url
        from homeassistant.components.http import StaticPathConfig

        path = Path(__file__).parent / "frontend" / "heating-control-card.js"
        await hass.http.async_register_static_paths(
            [StaticPathConfig(CARD_URL, str(path), False)]
        )
        add_extra_js_url(hass, f"{CARD_URL}?v={VERSION}")
    except Exception:  # noqa: BLE001 - die Karte ist optional, die Steuerung läuft trotzdem
        _LOGGER.exception("Heating Control-Karte konnte nicht registriert werden")


async def async_setup_entry(hass: HomeAssistant, entry: HeatingControlConfigEntry) -> bool:
    manager = HeatingControlManager(hass, entry)
    await manager.async_start()
    entry.runtime_data = manager
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: HeatingControlConfigEntry) -> bool:
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        await entry.runtime_data.async_stop()
    return unloaded


def get_manager(hass: HomeAssistant) -> HeatingControlManager | None:
    """Den aktiven Manager finden (es gibt höchstens einen Eintrag)."""
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        return entry.runtime_data
    return None
