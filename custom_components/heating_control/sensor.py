"""Sensor pro Raum: aktueller Sollwert laut Heating Control."""

from __future__ import annotations

from contextlib import suppress

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorStateClass
from homeassistant.const import UnitOfTemperature
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .entity import HeatingControlEntity


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback) -> None:
    manager = entry.runtime_data
    async_add_entities(RoomTargetSensor(manager, room["id"]) for room in manager.config["rooms"])


class RoomTargetSensor(HeatingControlEntity, SensorEntity):
    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
    _attr_icon = "mdi:thermostat"

    def __init__(self, manager, room_id: str) -> None:
        super().__init__(manager, f"room_{room_id}")
        self._room_id = room_id
        self._room_name = self._current_room_name()

    _attr_translation_key = "room_target"

    def _current_room_name(self) -> str:
        room = self.manager.room(self._room_id)
        return room["name"] if room else self._room_id

    @property
    def translation_placeholders(self) -> dict[str, str]:
        return {"room": self._room_name}

    @callback
    def _handle_update(self) -> None:
        # Raum umbenannt: HA merkt sich den Namen, also den Zwischenspeicher verwerfen
        name = self._current_room_name()
        if name != self._room_name:
            self._room_name = name
            with suppress(AttributeError):
                delattr(self, "name")
        super()._handle_update()

    @property
    def available(self) -> bool:
        return self.manager.room(self._room_id) is not None

    @property
    def native_value(self) -> float | None:
        room = self.manager.room(self._room_id)
        return self.manager.room_status(room)["target"] if room else None

    @property
    def extra_state_attributes(self) -> dict:
        room = self.manager.room(self._room_id)
        if room is None:
            return {}
        status = self.manager.room_status(room)
        return {
            "tagestyp": self.manager.day_type_name(status["day_type"]),
            "laut_plan": status["planned"],
            "manuell": status["manual"],
            "fenster_offen": status["window_open"],
            "block_seit": status["block_start"],
            "naechste_aenderung": status["next_change"],
            "naechster_sollwert": status["next_temp"],
            "raumtemperatur": status["current_temperature"],
        }
