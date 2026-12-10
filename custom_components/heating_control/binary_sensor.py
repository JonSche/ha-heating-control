"""Binärsensor: läuft gerade ein Zeitraum (Urlaub)?"""

from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .entity import HeatingControlEntity


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback) -> None:
    async_add_entities([PeriodBinarySensor(entry.runtime_data)])


class PeriodBinarySensor(HeatingControlEntity, BinarySensorEntity):
    """An, solange ein Zeitraum (Urlaub o. ä.) das Profil bestimmt."""

    _attr_icon = "mdi:beach"
    _attr_translation_key = "period"

    def __init__(self, manager) -> None:
        super().__init__(manager, "period")

    @property
    def is_on(self) -> bool:
        return self.manager.current_period() is not None

    @property
    def extra_state_attributes(self) -> dict:
        period = self.manager.current_period()
        attrs = {
            "kommende_zeitraeume": [
                {"beginn": p["start"], "ende": p["end"], "profil": self.manager.day_type_name(p["day_type"])}
                for p in self.manager.config.get("periods") or []
                if period is None or p["start"] != period["start"]
            ]
        }
        if period:
            attrs["beginn"] = period["start"]
            attrs["ende"] = period["end"]
            attrs["profil"] = self.manager.day_type_name(period["day_type"])
        return attrs
