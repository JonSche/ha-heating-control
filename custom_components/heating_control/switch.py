"""Hauptschalter: Heating Control aktiv."""

from __future__ import annotations

from typing import Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .entity import HeatingControlEntity


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback) -> None:
    async_add_entities([EnabledSwitch(entry.runtime_data)])


class EnabledSwitch(HeatingControlEntity, SwitchEntity):
    _attr_icon = "mdi:radiator"
    _attr_translation_key = "enabled"

    def __init__(self, manager) -> None:
        super().__init__(manager, "enabled")

    @property
    def is_on(self) -> bool:
        return self.manager.config["enabled"]

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.manager.async_set_enabled(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.manager.async_set_enabled(False)
