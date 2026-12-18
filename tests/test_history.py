"""Tab „Verlauf“: Websocket-Befehl heating_control/history mit echtem Recorder."""

from __future__ import annotations

from datetime import timedelta

import pytest

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from pytest_homeassistant_custom_component.common import MockConfigEntry
from pytest_homeassistant_custom_component.components.recorder.common import (
    async_wait_recording_done,
    do_adhoc_statistics,
)

from custom_components.heating_control.const import DOMAIN
from custom_components.heating_control.model import default_config
from custom_components.heating_control.room_history import on_intervals

TEMP = "sensor.heating_control_wohnzimmer_raumtemperatur"
HEIZT = "binary_sensor.heating_control_wohnzimmer_heizt"
CONTACT = "binary_sensor.fenster_wz"


# Der Recorder muss vor hass eingerichtet werden: die autouse-Fixtures aus conftest.py
# hier überschreiben, damit sie recorder_mock zuerst anfordern
@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(recorder_mock, enable_custom_integrations):
    yield


@pytest.fixture(autouse=True)
def german(recorder_mock, hass):
    hass.config.language = "de"
    yield


async def _setup(hass: HomeAssistant, fake) -> None:
    fake.add_climate("climate.trv_wz", current_temperature=19.0, hvac_action="idle")
    hass.states.async_set(CONTACT, "off")
    entry = MockConfigEntry(domain=DOMAIN, title="Heating Control", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    cfg = default_config()
    cfg["rooms"] = [{
        "id": "wohnzimmer", "name": "Wohnzimmer", "climate_entities": ["climate.trv_wz"],
        "schedules": {}, "window_sensors": [CONTACT],
    }]
    await entry.runtime_data.async_save_config(cfg)
    await hass.async_block_till_done()


def _trv(hass, **attrs):
    state = hass.states.get("climate.trv_wz")
    hass.states.async_set("climate.trv_wz", state.state, {**state.attributes, **attrs})


async def test_history_websocket(hass, fake, hass_ws_client):
    await _setup(hass, fake)
    assert hass.states.get(TEMP).state == "19.0"
    _trv(hass, hvac_action="heating", current_temperature=19.6)
    hass.states.async_set(CONTACT, "on")
    await hass.async_block_till_done()
    hass.states.async_set(CONTACT, "off")
    _trv(hass, hvac_action="idle")
    await hass.async_block_till_done()
    await async_wait_recording_done(hass)

    # 5-Minuten-Statistik für den laufenden Abschnitt erzeugen
    do_adhoc_statistics(hass, period="5minute", start=dt_util.utcnow().replace(second=0, microsecond=0)
                        - timedelta(minutes=dt_util.utcnow().minute % 5))
    await async_wait_recording_done(hass)

    client = await hass_ws_client(hass)
    await client.send_json({"id": 1, "type": "heating_control/history", "room_id": "wohnzimmer", "range": "day"})
    msg = await client.receive_json()
    assert msg["success"], msg
    res = msg["result"]
    assert res["resolution"] == "5minute" and res["bands"] is True
    assert res["end"] - res["start"] == 24 * 3600 * 1000
    assert len(res["heating"]) == 1 and res["heating"][0][0] <= res["heating"][0][1]
    assert len(res["window"]) == 1
    assert res["temperature"], res
    assert 19.0 <= res["temperature"][0][1] <= 19.6
    assert res["target"]

    # Jahr: Tageswerte, keine Heiz-/Fensterzeiten
    await client.send_json({"id": 2, "type": "heating_control/history", "room_id": "wohnzimmer", "range": "year"})
    msg = await client.receive_json()
    assert msg["success"] and msg["result"]["resolution"] == "day" and msg["result"]["heating"] == []

    # Unbekannter Raum → Fehler mit Übersetzungsschlüssel
    await client.send_json({"id": 3, "type": "heating_control/history", "room_id": "x", "range": "day"})
    msg = await client.receive_json()
    assert not msg["success"] and msg["error"]["translation_key"] == "unknown_room"


def test_on_intervals():
    from homeassistant.core import State

    t0 = dt_util.utcnow()
    states = [
        State("binary_sensor.x", "off", last_changed=t0),
        State("binary_sensor.x", "on", last_changed=t0 + timedelta(minutes=1)),
        State("binary_sensor.x", "on", last_changed=t0 + timedelta(minutes=2)),
        State("binary_sensor.x", "off", last_changed=t0 + timedelta(minutes=3)),
        State("binary_sensor.x", "on", last_changed=t0 + timedelta(minutes=4)),
    ]
    end = t0 + timedelta(minutes=10)
    ms = lambda d: int(d.timestamp() * 1000)  # noqa: E731
    assert on_intervals(states, end) == [
        [ms(t0 + timedelta(minutes=1)), ms(t0 + timedelta(minutes=3))],
        [ms(t0 + timedelta(minutes=4)), ms(end)],
    ]
