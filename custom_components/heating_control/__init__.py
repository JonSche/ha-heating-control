"""Heating Control: Heizpläne mit Tagestypen für Home Assistant."""

from __future__ import annotations

import hashlib
import inspect
import logging
from datetime import datetime
from pathlib import Path

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType
from homeassistant.util import dt as dt_util

from .const import (
    CARD_URL,
    DOMAIN,
    PANEL_COMPONENT,
    PANEL_ICON,
    PANEL_TITLES,
    PANEL_URL,
    PANEL_URL_PATH,
    VENDOR_URL,
    HISTORY_URL,
    VERSION,
)
from .manager import HeatingControlManager
from .model import AWAY_DAY_TYPE, PERIOD_FORMAT, ConfigError, base_language
from .websocket import async_register_websocket

_LOGGER = logging.getLogger(__name__)

PLATFORMS = [Platform.BINARY_SENSOR, Platform.SELECT, Platform.SENSOR, Platform.SWITCH]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type HeatingControlConfigEntry = ConfigEntry[HeatingControlManager]

FRONTEND_DIR = Path(__file__).parent / "frontend"


def _frontend_version() -> str:
    """Version plus Prüfsumme der Frontend-Dateien, damit Browser nach jeder Änderung neu laden."""
    digest = hashlib.sha256()
    for name in (
        "heating-control-card.js",
        "heating-control-panel.js",
        "heating-control-vendor.js",
        "heating-control-history.js",
    ):
        digest.update((FRONTEND_DIR / name).read_bytes())
    return f"{VERSION}-{digest.hexdigest()[:8]}"


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Websocket-API und Dashboard-Karte einmalig registrieren."""
    async_register_websocket(hass)
    _async_register_services(hass)
    await _async_register_card(hass)
    return True


def _local_key(value: datetime) -> str:
    """Zeitpunkt aus einem Dienstaufruf als lokale 'JJJJ-MM-TTTHH:MM'."""
    if value.tzinfo is not None:
        value = dt_util.as_local(value)
    return value.strftime(PERIOD_FORMAT)


def _async_register_services(hass: HomeAssistant) -> None:
    """Dienste für Automationen: Zeitraum setzen und löschen."""

    def _error(err: ConfigError) -> ServiceValidationError:
        # Übersetzungsschlüssel aus strings.json → exceptions; HA zeigt die Meldung übersetzt
        return ServiceValidationError(
            str(err),
            translation_domain=DOMAIN,
            translation_key=err.key,
            translation_placeholders=err.placeholders,
        )

    def _manager_or_raise() -> HeatingControlManager:
        manager = get_manager(hass)
        if manager is None:
            raise _error(ConfigError("not_loaded"))
        return manager

    async def set_period(call: ServiceCall) -> None:
        manager = _manager_or_raise()
        name = call.data.get("profile") or AWAY_DAY_TYPE
        day_type = manager.day_type_id(name)
        if day_type is None:
            raise _error(ConfigError("unknown_profile", profile=name))
        try:
            await manager.async_set_period(
                _local_key(call.data["start"]), _local_key(call.data["end"]), day_type
            )
        except ConfigError as err:
            raise _error(err) from err

    async def clear_period(call: ServiceCall) -> None:
        manager = _manager_or_raise()
        start = call.data.get("start")
        try:
            await manager.async_clear_period(_local_key(start) if start else None)
        except ConfigError as err:
            raise _error(err) from err

    hass.services.async_register(
        DOMAIN,
        "set_period",
        set_period,
        schema=vol.Schema(
            {
                vol.Required("start"): cv.datetime,
                vol.Required("end"): cv.datetime,
                vol.Optional("profile"): cv.string,
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        "clear_period",
        clear_period,
        schema=vol.Schema({vol.Optional("start"): cv.datetime}),
    )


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
                StaticPathConfig(VENDOR_URL, str(FRONTEND_DIR / "heating-control-vendor.js"), False),
                StaticPathConfig(HISTORY_URL, str(FRONTEND_DIR / "heating-control-history.js"), False),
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
        # Neuere HA-Versionen polstern die Seite selbst um die Safe-Area (Statusleiste am Handy).
        # Die Kopfleiste soll aber wie bei HA-Dashboards bis ganz nach oben reichen, deshalb
        # übernimmt die Seite das selbst – sonst wird der Abstand doppelt angewendet.
        extra = {}
        if "handle_safe_area" in inspect.signature(panel_custom.async_register_panel).parameters:
            extra["handle_safe_area"] = True
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path=PANEL_URL_PATH,
            webcomponent_name=PANEL_COMPONENT,
            sidebar_title=PANEL_TITLES.get(base_language(hass.config.language), PANEL_TITLES["en"]),
            sidebar_icon=PANEL_ICON,
            module_url=f"{PANEL_URL}?v={version}",
            embed_iframe=False,
            require_admin=False,
            config={},
            **extra,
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
