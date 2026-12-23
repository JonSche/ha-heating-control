"""Testhilfen: simulierte TRVs, Wandthermostat und Sensor."""

from __future__ import annotations

import asyncio

import pytest

from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.helpers import device_registry as dr, entity_registry as er

from pytest_homeassistant_custom_component.common import MockConfigEntry

pytest_plugins = "pytest_homeassistant_custom_component"


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations):
    yield


@pytest.fixture(autouse=True)
def german(hass):
    """Die Tests laufen wie beim Nutzer auf Deutsch (Entitätsnamen, Profilnamen, Seitenleiste)."""
    hass.config.language = "de"
    yield


CLIMATE_ATTRS = {
    "hvac_modes": ["off", "heat"],
    "min_temp": 4.0,
    "max_temp": 35.0,
    "target_temp_step": 0.5,
    "current_temperature": 19.0,
    "temperature": 15.0,
}


class FakeDevices:
    """Registriert Fake-Dienste für climate/number/select und protokolliert Aufrufe."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self.calls: list[tuple[str, str, dict]] = []
        self.drop_next = 0  # simuliert verlorene Zigbee-Befehle
        # simuliert langsame Zigbee-Antworten: der nächste Befehl an das Gerät wartet darauf
        self.hold: dict[str, asyncio.Event] = {}

        async def set_temperature(call: ServiceCall) -> None:
            for entity_id in _ids(call):
                self.calls.append(("climate", "set_temperature", {"entity_id": entity_id, **call.data}))
                if self.drop_next > 0:
                    self.drop_next -= 1
                    continue
                if hold := self.hold.pop(entity_id, None):
                    await hold.wait()
                state = hass.states.get(entity_id)
                attrs = dict(state.attributes)
                attrs["temperature"] = call.data["temperature"]
                hass.states.async_set(entity_id, state.state, attrs)

        async def set_hvac_mode(call: ServiceCall) -> None:
            for entity_id in _ids(call):
                self.calls.append(("climate", "set_hvac_mode", {"entity_id": entity_id, **call.data}))
                state = hass.states.get(entity_id)
                hass.states.async_set(entity_id, call.data["hvac_mode"], dict(state.attributes))

        async def number_set(call: ServiceCall) -> None:
            for entity_id in _ids(call):
                self.calls.append(("number", "set_value", {"entity_id": entity_id, **call.data}))
                hass.states.async_set(entity_id, str(call.data["value"]))

        async def select_option(call: ServiceCall) -> None:
            for entity_id in _ids(call):
                self.calls.append(("select", "select_option", {"entity_id": entity_id, **call.data}))
                state = hass.states.get(entity_id)
                hass.states.async_set(entity_id, call.data["option"], dict(state.attributes))

        hass.services.async_register("climate", "set_temperature", set_temperature)
        hass.services.async_register("climate", "set_hvac_mode", set_hvac_mode)
        hass.services.async_register("number", "set_value", number_set)
        hass.services.async_register("select", "select_option", select_option)
        self._select_option = select_option

    def take_over_select(self) -> None:
        """Nach dem Laden der select-Plattform den Dienst wieder auf das Fake umbiegen."""
        self.hass.services.async_register("select", "select_option", self._select_option)

    def add_climate(self, entity_id: str, state: str = "heat", **attrs) -> None:
        self.hass.states.async_set(entity_id, state, {**CLIMATE_ATTRS, **attrs})

    def temps(self, entity_id: str) -> list[float]:
        return [
            c[2]["temperature"]
            for c in self.calls
            if c[1] == "set_temperature" and c[2]["entity_id"] == entity_id
        ]

    def clear(self) -> None:
        self.calls.clear()


def _ids(call: ServiceCall) -> list[str]:
    ids = call.data.get("entity_id")
    return [ids] if isinstance(ids, str) else list(ids)


@pytest.fixture
def fake(hass: HomeAssistant) -> FakeDevices:
    return FakeDevices(hass)


@pytest.fixture
def trvzb_device(hass: HomeAssistant):
    """Simuliert eine TRVZB in ZHA mit Number- und Select-Entität für den externen Sensor."""
    owner = MockConfigEntry(domain="zha")
    owner.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    device = dev_reg.async_get_or_create(
        config_entry_id=owner.entry_id, identifiers={("zha", "trv1")}, name="TRVZB Büro"
    )
    climate = ent_reg.async_get_or_create(
        "climate", "zha", "trv1-climate", device_id=device.id, suggested_object_id="trv_buero"
    )
    number = ent_reg.async_get_or_create(
        "number",
        "zha",
        "trv1-ext",
        device_id=device.id,
        suggested_object_id="trv_buero_external_temperature_sensor_value",
    )
    select = ent_reg.async_get_or_create(
        "select",
        "zha",
        "trv1-sel",
        device_id=device.id,
        suggested_object_id="trv_buero_temperature_sensor_select",
    )
    hass.states.async_set(number.entity_id, "0")
    hass.states.async_set(select.entity_id, "Internal", {"options": ["Internal", "External"]})
    return climate.entity_id, number.entity_id, select.entity_id
