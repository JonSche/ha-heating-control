"""Gemeinsame Basis für Heating Control-Entitäten."""

from __future__ import annotations

from contextlib import suppress

from homeassistant.core import Event, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.event import async_track_state_change_event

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


class RoomEntityMixin:
    """Entität pro Raum, die direkt den Zuständen ihrer Quell-Entitäten folgt.

    Messwerte (Temperatur, Heizen) ändern sich ohne Zutun von Heating Control,
    deshalb horcht die Entität selbst auf ihre Quellen statt nur auf den Dispatcher.
    """

    _room_id: str
    _room_name: str

    def _init_room(self, room_id: str) -> None:
        self._room_id = room_id
        self._room_name = self._current_room_name()
        self._sources: list[str] = []
        self._unsub_sources = None

    def _current_room_name(self) -> str:
        room = self.manager.room(self._room_id)
        return room["name"] if room else self._room_id

    @property
    def translation_placeholders(self) -> dict[str, str]:
        return {"room": self._room_name}

    @property
    def available(self) -> bool:
        return self.manager.room(self._room_id) is not None

    def _source_entities(self, room: dict) -> list[str]:
        raise NotImplementedError

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self._track_sources()
        self.async_on_remove(self._untrack_sources)

    def _untrack_sources(self) -> None:
        if self._unsub_sources:
            self._unsub_sources()
            self._unsub_sources = None

    def _track_sources(self) -> None:
        room = self.manager.room(self._room_id)
        sources = self._source_entities(room) if room else []
        if sources == self._sources and self._unsub_sources:
            return
        self._untrack_sources()
        self._sources = sources
        if sources:
            self._unsub_sources = async_track_state_change_event(
                self.hass, sources, self._source_changed
            )

    @callback
    def _source_changed(self, event: Event) -> None:
        # Unveränderter Zustand erzeugt keinen neuen Eintrag im Recorder
        self.async_write_ha_state()

    @callback
    def _handle_update(self) -> None:
        # Einstellungen geändert: Quellen und Namen neu bestimmen
        self._track_sources()
        name = self._current_room_name()
        if name != self._room_name:
            self._room_name = name
            with suppress(AttributeError):
                delattr(self, "name")
        super()._handle_update()
