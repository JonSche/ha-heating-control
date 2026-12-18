"""Binärsensoren: läuft gerade ein Zeitraum (Urlaub)? Heizt ein Raum gerade?"""

from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .entity import HeatingControlEntity, RoomEntityMixin


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback) -> None:
    manager = entry.runtime_data
    async_add_entities(
        [PeriodBinarySensor(manager)]
        + [RoomHeatingBinarySensor(manager, room["id"]) for room in manager.config["rooms"]]
    )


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


class RoomHeatingBinarySensor(RoomEntityMixin, HeatingControlEntity, BinarySensorEntity):
    """An, solange mindestens ein Thermostat des Raums heizt (hvac_action „heating“).

    Liefert kein Thermostat hvac_action, bleibt der Zustand unbekannt.
    """

    _attr_icon = "mdi:radiator"
    _attr_translation_key = "room_heating"

    def __init__(self, manager, room_id: str) -> None:
        super().__init__(manager, f"room_{room_id}_heating")
        self._init_room(room_id)

    def _source_entities(self, room: dict) -> list[str]:
        return list(room["climate_entities"])

    @property
    def is_on(self) -> bool | None:
        room = self.manager.room(self._room_id)
        if room is None:
            return None
        actions = []
        for entity_id in room["climate_entities"]:
            state = self.hass.states.get(entity_id)
            if state is None or state.state in ("unavailable", "unknown"):
                continue
            action = state.attributes.get("hvac_action")
            if action is not None:
                actions.append(action)
        if not actions:
            return None
        return "heating" in actions
