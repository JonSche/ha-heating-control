"""Auswahl: Tagestyp heute und Wochenplan."""

from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import WEEKDAY_LABELS
from .entity import HeatingControlEntity
from .model import WEEKDAYS


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddEntitiesCallback) -> None:
    manager = entry.runtime_data
    entities: list[SelectEntity] = [TodaySelect(manager)]
    entities += [WeekdaySelect(manager, day) for day in WEEKDAYS]
    async_add_entities(entities)


class _DayTypeSelect(HeatingControlEntity, SelectEntity):
    @property
    def options(self) -> list[str]:
        return [d["name"] for d in self.manager.config["day_types"]]


class TodaySelect(_DayTypeSelect):
    _attr_icon = "mdi:calendar-today"
    _attr_name = "Tagestyp heute"

    def __init__(self, manager) -> None:
        super().__init__(manager, "today")

    @property
    def current_option(self) -> str:
        return self.manager.day_type_name(self.manager.today_day_type())

    @property
    def extra_state_attributes(self) -> dict:
        status = self.manager.status()
        return {
            "laut_wochenplan": self.manager.day_type_name(status["planned"]),
            "manuell_geaendert": status["override_active"],
            "feiertag": status["holiday"],
        }

    async def async_select_option(self, option: str) -> None:
        day_type = self.manager.day_type_id(option)
        if day_type is not None:
            await self.manager.async_set_today(day_type)


class WeekdaySelect(_DayTypeSelect):
    _attr_icon = "mdi:calendar-week"
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, manager, weekday: str) -> None:
        super().__init__(manager, f"week_{weekday}")
        self._weekday = weekday
        self._attr_name = f"Wochenplan {WEEKDAY_LABELS[weekday]}"

    @property
    def current_option(self) -> str:
        return self.manager.day_type_name(self.manager.config["week"][self._weekday])

    async def async_select_option(self, option: str) -> None:
        day_type = self.manager.day_type_id(option)
        if day_type is not None:
            await self.manager.async_set_week(self._weekday, day_type)
