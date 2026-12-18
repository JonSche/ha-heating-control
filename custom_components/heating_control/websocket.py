"""Websocket-Befehle für die Heating Control-Karte."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import DOMAIN, SIGNAL_UPDATED
from .model import ConfigError
from .room_history import RANGES, async_room_history


def _manager(hass: HomeAssistant):
    from . import get_manager  # noqa: PLC0415 - vermeidet Zirkelimport

    return get_manager(hass)


def _payload(manager) -> dict[str, Any]:
    return {"config": manager.config, "status": manager.status()}


@callback
def async_register_websocket(hass: HomeAssistant) -> None:
    websocket_api.async_register_command(hass, ws_get)
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_save)
    websocket_api.async_register_command(hass, ws_set_today)
    websocket_api.async_register_command(hass, ws_set_manual)
    websocket_api.async_register_command(hass, ws_reset_manual)
    websocket_api.async_register_command(hass, ws_set_period)
    websocket_api.async_register_command(hass, ws_clear_period)
    websocket_api.async_register_command(hass, ws_history)


def _not_loaded(connection, msg) -> None:
    _send_error(connection, msg, "not_loaded", ConfigError("not_loaded"))


def _send_error(connection, msg, code: str, err: ConfigError) -> None:
    """Fehler mit Übersetzungsschlüssel: die Karte zeigt ihn in der Sprache des Nutzers.

    Der Text selbst ist in der Sprache von HA, falls die Karte die Übersetzung nicht laden kann.
    """
    connection.send_error(
        msg["id"],
        code,
        err.message(connection.hass.config.language),
        translation_key=err.key,
        translation_domain=DOMAIN,
        translation_placeholders=err.placeholders,
    )


@websocket_api.websocket_command({vol.Required("type"): "heating_control/get"})
@callback
def ws_get(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    manager = _manager(hass)
    if manager is None:
        _not_loaded(connection, msg)
        return
    connection.send_result(msg["id"], _payload(manager))


@websocket_api.websocket_command({vol.Required("type"): "heating_control/subscribe"})
@callback
def ws_subscribe(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    @callback
    def _forward() -> None:
        manager = _manager(hass)
        if manager is not None:
            connection.send_message(websocket_api.event_message(msg["id"], _payload(manager)))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_UPDATED, _forward)
    connection.send_result(msg["id"])
    _forward()


# Räume, Thermostate und Pläne ändern dürfen nur Admins; Alltagsbefehle (Profil heute,
# Raumtemperatur, Zeitraum) bleiben für alle Nutzer offen.
@websocket_api.require_admin
@websocket_api.websocket_command(
    {vol.Required("type"): "heating_control/save", vol.Required("config"): dict}
)
@websocket_api.async_response
async def ws_save(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    manager = _manager(hass)
    if manager is None:
        _not_loaded(connection, msg)
        return
    try:
        await manager.async_save_config(msg["config"])
    except ConfigError as err:
        _send_error(connection, msg, "invalid_config", err)
        return
    connection.send_result(msg["id"], {"config": manager.config})


@websocket_api.websocket_command(
    {vol.Required("type"): "heating_control/set_today", vol.Required("day_type"): str}
)
@websocket_api.async_response
async def ws_set_today(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    manager = _manager(hass)
    if manager is None:
        _not_loaded(connection, msg)
        return
    try:
        await manager.async_set_today(msg["day_type"])
    except ConfigError as err:
        _send_error(connection, msg, "invalid", err)
        return
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "heating_control/set_manual",
        vol.Required("room_id"): str,
        vol.Required("temperature"): vol.All(vol.Coerce(float), vol.Range(min=4, max=35)),
    }
)
@websocket_api.async_response
async def ws_set_manual(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    manager = _manager(hass)
    if manager is None:
        _not_loaded(connection, msg)
        return
    try:
        await manager.async_set_manual(msg["room_id"], msg["temperature"])
    except ConfigError as err:
        _send_error(connection, msg, "invalid", err)
        return
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): "heating_control/reset_manual", vol.Optional("room_id"): str}
)
@websocket_api.async_response
async def ws_reset_manual(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    manager = _manager(hass)
    if manager is None:
        _not_loaded(connection, msg)
        return
    await manager.async_reset_manual(msg.get("room_id"))
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "heating_control/set_period",
        vol.Required("start"): str,
        vol.Required("end"): str,
        vol.Required("day_type"): str,
    }
)
@websocket_api.async_response
async def ws_set_period(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    manager = _manager(hass)
    if manager is None:
        _not_loaded(connection, msg)
        return
    try:
        await manager.async_set_period(msg["start"], msg["end"], msg["day_type"])
    except ConfigError as err:
        _send_error(connection, msg, "invalid", err)
        return
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): "heating_control/clear_period", vol.Optional("start"): str}
)
@websocket_api.async_response
async def ws_clear_period(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    manager = _manager(hass)
    if manager is None:
        _not_loaded(connection, msg)
        return
    try:
        await manager.async_clear_period(msg.get("start"))
    except ConfigError as err:
        _send_error(connection, msg, "invalid", err)
        return
    connection.send_result(msg["id"])


# Verlauf eines Raums (nur lesend, für alle Nutzer)
@websocket_api.websocket_command(
    {
        vol.Required("type"): "heating_control/history",
        vol.Required("room_id"): str,
        vol.Required("range"): vol.In(list(RANGES)),
        vol.Optional("offset", default=0): vol.All(vol.Coerce(int), vol.Range(min=0, max=50)),
    }
)
@websocket_api.async_response
async def ws_history(hass: HomeAssistant, connection, msg: dict[str, Any]) -> None:
    manager = _manager(hass)
    if manager is None:
        _not_loaded(connection, msg)
        return
    room = manager.room(msg["room_id"])
    if room is None:
        _send_error(connection, msg, "invalid", ConfigError("unknown_room"))
        return
    if "recorder" not in hass.config.components:
        _send_error(connection, msg, "no_recorder", ConfigError("no_recorder"))
        return
    connection.send_result(
        msg["id"], await async_room_history(hass, manager, room, msg["range"], msg["offset"])
    )
