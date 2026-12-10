"""Gemeinsame Basis für Heating Control-Entitäten."""

from __future__ import annotations

from homeassistant.core import callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity

from .const import DOMAIN, SIGNAL_UPDATED, VERSION
from .manager import HeatingControlManager


class HeatingControlEntity(Entity):
    """Basis: ein Gerät „Heating Control“, Aktualisierung per Dispatcher."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, manager: HeatingControlManager, key: str) -> None:
        self.manager = manager
        self._attr_unique_id = f"{manager.entry.entry_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, manager.entry.entry_id)},
            name="Heating Control",
            manufacturer="Heating Control",
            model="Heizpläne mit Tagestypen"
            if manager.hass.config.language.lower().startswith("de")
            else "Heating schedules with profiles",
            sw_version=VERSION,
            entry_type=DeviceEntryType.SERVICE,
        )

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(
            async_dispatcher_connect(self.hass, SIGNAL_UPDATED, self._handle_update)
        )

    @callback
    def _handle_update(self) -> None:
        self.async_write_ha_state()
