"""Heating Control: Heizpläne mit Tagestypen für Home Assistant."""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from .const import (
    CARD_URL,
    DOMAIN,
    PANEL_COMPONENT,
    PANEL_ICON,
    PANEL_TITLE,
    PANEL_URL,
    PANEL_URL_PATH,
    VERSION,
)
from .manager import HeatingControlManager
from .websocket import async_register_websocket

_LOGGER = logging.getLogger(__name__)

PLATFORMS = [Platform.SELECT, Platform.SENSOR, Platform.SWITCH]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type HeatingControlConfigEntry = ConfigEntry[HeatingControlManager]

FRONTEND_DIR = Path(__file__).parent / "frontend"


def _frontend_version() -> str:
    """Version plus Prüfsumme der Frontend-Dateien, damit Browser nach jeder Änderung neu laden."""
    digest = hashlib.sha256()
    for name in ("heating-control-card.js", "heating-control-panel.js"):
        digest.update((FRONTEND_DIR / name).read_bytes())
    return f"{VERSION}-{digest.hexdigest()[:8]}"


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

        await hass.http.async_register_static_paths(
            [
                StaticPathConfig(CARD_URL, str(FRONTEND_DIR / "heating-control-card.js"), False),
                StaticPathConfig(PANEL_URL, str(FRONTEND_DIR / "heating-control-panel.js"), False),
            ]
        )
        version = await hass.async_add_executor_job(_frontend_version)
        add_extra_js_url(hass, f"{CARD_URL}?v={version}")
    except Exception:  # noqa: BLE001 - die Karte ist optional, die Steuerung läuft trotzdem
        _LOGGER.exception("Heating Control-Karte konnte nicht registriert werden")


async def _async_register_panel(hass: HomeAssistant) -> None:
    """Eigene Seite „Heizung“ in der Seitenleiste, ohne dass ein Dashboard angelegt werden muss."""
    if "frontend" not in hass.config.components:
        return
    from homeassistant.components import frontend, panel_custom

    if PANEL_URL_PATH in hass.data.get(frontend.DATA_PANELS, {}):
        return
    try:
        version = await hass.async_add_executor_job(_frontend_version)
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path=PANEL_URL_PATH,
            webcomponent_name=PANEL_COMPONENT,
            sidebar_title=PANEL_TITLE,
            sidebar_icon=PANEL_ICON,
            module_url=f"{PANEL_URL}?v={version}",
            embed_iframe=False,
            require_admin=False,
            config={},
        )
    except Exception:  # noqa: BLE001 - die Steuerung läuft auch ohne Seitenleiste
        _LOGGER.exception("Heating Control-Seite konnte nicht registriert werden")


def _async_remove_panel(hass: HomeAssistant) -> None:
    if "frontend" not in hass.config.components:
        return
    from homeassistant.components import frontend

    frontend.async_remove_panel(hass, PANEL_URL_PATH, warn_if_unknown=False)


async def async_setup_entry(hass: HomeAssistant, entry: HeatingControlConfigEntry) -> bool:
    manager = HeatingControlManager(hass, entry)
    await manager.async_start()
    entry.runtime_data = manager
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    await _async_register_panel(hass)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: HeatingControlConfigEntry) -> bool:
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        await entry.runtime_data.async_stop()
    return unloaded


async def async_remove_entry(hass: HomeAssistant, entry: HeatingControlConfigEntry) -> None:
    """Beim Löschen der Integration verschwindet auch die Seite in der Seitenleiste."""
    _async_remove_panel(hass)


def get_manager(hass: HomeAssistant) -> HeatingControlManager | None:
    """Den aktiven Manager finden (es gibt höchstens einen Eintrag)."""
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        return entry.runtime_data
    return None
