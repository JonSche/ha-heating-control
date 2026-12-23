"""Tests für Heating Control."""

from __future__ import annotations

import asyncio
from datetime import date, timedelta

import pytest

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
)

from custom_components.heating_control.const import DOMAIN
from custom_components.heating_control.model import (
    ConfigError,
    block_at,
    active_period,
    default_config,
    effective_day_type,
    resolve_day_type,
    room_schedule,
    validate_config,
    validate_periods,
)

MONDAY_0530 = "2026-12-07 05:30:00+01:00"


def room(**kw):
    base = {
        "id": "wohnzimmer",
        "name": "Wohnzimmer",
        "climate_entities": ["climate.trv_wz"],
        "schedules": {},
    }
    base.update(kw)
    return base


async def setup(hass: HomeAssistant, freezer, rooms, when=MONDAY_0530, **extra):
    await hass.config.async_set_time_zone("Europe/Berlin")
    freezer.move_to(when)
    entry = MockConfigEntry(domain=DOMAIN, title="Heating Control", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    manager = entry.runtime_data
    cfg = default_config()
    cfg["rooms"] = rooms
    cfg.update(extra)
    await manager.async_save_config(cfg)
    await hass.async_block_till_done()
    return entry


async def tick(hass, freezer, when):
    freezer.move_to(when)
    async_fire_time_changed(hass, dt_util.now())
    await hass.async_block_till_done()


# ---------------------------------------------------------------- reine Logik


def test_validation_rules():
    cfg = default_config()
    cfg["rooms"] = [room(schedules={"buero": [{"time": "06:00", "temp": 20}]})]
    with pytest.raises(ConfigError, match="00:00"):
        validate_config(cfg)

    cfg["rooms"] = [room(schedules={"buero": [{"time": "00:00", "temp": 2}]})]
    with pytest.raises(ConfigError, match="temperature") as err:
        validate_config(cfg)
    # Fehler tragen einen Übersetzungsschlüssel, der deutsche Text kommt aus translations/de.json
    assert err.value.key == "temperature_range"
    assert err.value.message("de") == "Wohnzimmer / buero: Temperatur muss zwischen 4 und 35 °C liegen"
    assert err.value.message("de-AT").startswith("Wohnzimmer / buero: Temperatur")
    assert err.value.message("fr") == str(err.value)

    cfg["rooms"] = [room(wall_thermostat="climate.trv_wz")]
    with pytest.raises(ConfigError, match="wall thermostat"):
        validate_config(cfg)

    cfg["rooms"] = [
        room(
            schedules={
                "buero": [
                    {"time": "17:00", "temp": 21.2},
                    {"time": "00:00", "temp": 17},
                    {"time": "08:00", "temp": 17},
                ]
            }
        )
    ]
    out = validate_config(cfg)
    # sortiert, auf 0,5 gerundet, fehlende Tagestypen ergänzt; gleiche Folgewerte bleiben
    # erhalten, sonst verschwindet ein gerade hinzugefügter Schaltpunkt in der Karte
    assert out["rooms"][0]["schedules"]["buero"] == [
        {"time": "00:00", "temp": 17.0},
        {"time": "08:00", "temp": 17.0},
        {"time": "17:00", "temp": 21.0},
    ]
    assert set(out["rooms"][0]["schedules"]) == {"buero", "homeoffice", "wochenende", "abwesend"}


def test_day_type_resolution():
    cfg = validate_config({**default_config(), "workday_entity": "binary_sensor.workday_sensor"})
    monday = date(2026, 12, 7)
    assert effective_day_type(cfg, monday, True) == "buero"
    assert effective_day_type(cfg, monday, False) == "wochenende"  # Feiertag
    cfg["override"] = {"date": monday.isoformat(), "day_type": "homeoffice"}
    assert effective_day_type(cfg, monday, True) == "homeoffice"
    assert effective_day_type(cfg, monday + timedelta(days=1), True) == "buero"
    assert effective_day_type(cfg, date(2026, 12, 12), None) == "wochenende"


def test_block_at():
    points = [{"time": "00:00", "temp": 17}, {"time": "06:00", "temp": 20}]
    assert block_at(points, 5 * 60 + 59)[0]["temp"] == 17
    current, following = block_at(points, 6 * 60)
    assert current["temp"] == 20 and following is None


def test_period_validation():
    ids = {"buero", "abwesend"}
    ok = validate_periods(
        [
            {"start": "2026-12-20T08:00", "end": "2026-12-27T14:00", "day_type": "abwesend"},
            {"start": "2026-12-10T08:00", "end": "2026-12-12T08:00", "day_type": "abwesend"},
            {"start": "2026-12-01T08:00", "end": "2026-12-02T08:00", "day_type": "gibtsnicht"},
        ],
        ids,
    )
    assert [p["start"] for p in ok] == ["2026-12-10T08:00", "2026-12-20T08:00"]  # sortiert, unbekanntes Profil entfällt
    assert validate_periods(None, ids) == []
    with pytest.raises(ConfigError):  # Ende vor Beginn
        validate_periods([{"start": "2026-12-20T08:00", "end": "2026-12-20T08:00", "day_type": "abwesend"}], ids)
    with pytest.raises(ConfigError):  # ungültiges Datum
        validate_periods([{"start": "morgen", "end": "2026-12-20T08:00", "day_type": "abwesend"}], ids)
    with pytest.raises(ConfigError):  # Überschneidung
        validate_periods(
            [
                {"start": "2026-12-10T08:00", "end": "2026-12-12T08:00", "day_type": "abwesend"},
                {"start": "2026-12-11T08:00", "end": "2026-12-13T08:00", "day_type": "buero"},
            ],
            ids,
        )
    # Aneinandergrenzende Zeiträume sind erlaubt
    validate_periods(
        [
            {"start": "2026-12-10T08:00", "end": "2026-12-12T08:00", "day_type": "abwesend"},
            {"start": "2026-12-12T08:00", "end": "2026-12-13T08:00", "day_type": "buero"},
        ],
        ids,
    )
    with pytest.raises(ConfigError):
        validate_periods(
            [
                {"start": f"2026-12-{d:02d}T08:00", "end": f"2026-12-{d:02d}T09:00", "day_type": "buero"}
                for d in range(1, 22)
            ],
            ids,
        )


def test_period_takes_precedence():
    cfg = validate_config(
        {
            **default_config(),
            "workday_entity": "binary_sensor.workday_sensor",
            "periods": [{"start": "2026-12-07T06:00", "end": "2026-12-09T14:00", "day_type": "abwesend"}],
        }
    )
    monday = date(2026, 12, 7)
    assert active_period(cfg, "2026-12-07T05:59") is None
    assert active_period(cfg, "2026-12-07T06:00")["day_type"] == "abwesend"  # Beginn gilt schon
    assert active_period(cfg, "2026-12-09T14:00") is None  # Ende gilt nicht mehr
    assert resolve_day_type(cfg, monday, True, "2026-12-07T05:59") == ("buero", "week")
    assert resolve_day_type(cfg, monday, False, "2026-12-07T05:59") == ("wochenende", "holiday")
    assert resolve_day_type(cfg, monday, True, "2026-12-07T06:00") == ("abwesend", "period")
    # „Nur heute“ und Feiertag werden vom Zeitraum überstimmt
    cfg["override"] = {"date": monday.isoformat(), "day_type": "homeoffice"}
    assert resolve_day_type(cfg, monday, False, "2026-12-07T12:00") == ("abwesend", "period")
    assert resolve_day_type(cfg, date(2026, 12, 9), True, "2026-12-09T14:00") == ("buero", "week")


# ---------------------------------------------------------------- Integration


async def test_schedule_and_day_type(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    await setup(hass, freezer, [room()])
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0

    await tick(hass, freezer, "2026-12-07 06:00:00+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 20.0

    # Spontanes Homeoffice: um 06:10 gilt der Homeoffice-Block 00:00–06:30 mit 17 °C
    await tick(hass, freezer, "2026-12-07 06:10:00+01:00")
    await hass.services.async_call(
        "select",
        "select_option",
        {"entity_id": "select.heating_control_tagestyp_heute", "option": "Homeoffice"},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert hass.states.get("select.heating_control_tagestyp_heute").state == "Homeoffice"
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0
    await tick(hass, freezer, "2026-12-07 06:30:00+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 21.0

    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.state == "21.0"
    assert sensor.attributes["tagestyp"] == "Homeoffice"
    assert sensor.attributes["naechste_aenderung"] == "22:30"

    # Am nächsten Tag gilt wieder der Wochenplan
    await tick(hass, freezer, "2026-12-08 06:00:00+01:00")
    assert hass.states.get("select.heating_control_tagestyp_heute").state == "Büro"
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 20.0


def test_same_as_validation():
    cfg = default_config()
    cfg["rooms"] = [room(same_as={"homeoffice": "buero", "abwesend": "abwesend", "gibtsnicht": "buero"})]
    out = validate_config(cfg)
    # Selbstverweis und unbekannte Profile fallen still weg
    assert out["rooms"][0]["same_as"] == {"homeoffice": "buero"}
    # Eigener Plan bleibt gespeichert, damit „eigener Plan“ ihn zurückbringt
    assert out["rooms"][0]["schedules"]["homeoffice"][1]["time"] == "06:30"
    assert room_schedule(out["rooms"][0], "homeoffice") == out["rooms"][0]["schedules"]["buero"]

    # Ketten werden aufgelöst
    cfg["rooms"] = [room(same_as={"homeoffice": "buero", "abwesend": "homeoffice"})]
    out = validate_config(cfg)
    assert room_schedule(out["rooms"][0], "abwesend") == out["rooms"][0]["schedules"]["buero"]

    # Alte Konfiguration ohne Feld
    cfg["rooms"] = [room()]
    assert validate_config(cfg)["rooms"][0]["same_as"] == {}

    cfg["rooms"] = [room(same_as={"homeoffice": "buero", "buero": "homeoffice"})]
    with pytest.raises(ConfigError, match="loop"):
        validate_config(cfg)
    cfg["rooms"] = [room(same_as=["buero"])]
    with pytest.raises(ConfigError):
        validate_config(cfg)

    # Profil gelöscht, auf das verwiesen wird → Raum nutzt wieder den eigenen Plan
    cfg = default_config()
    cfg["rooms"] = [room(same_as={"homeoffice": "abwesend"})]
    cfg["day_types"] = [d for d in cfg["day_types"] if d["id"] != "abwesend"]
    assert validate_config(cfg)["rooms"][0]["same_as"] == {}


async def test_same_as_uses_other_profile_plan(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    fake.add_climate("climate.trv_bad")
    bad = room(id="bad", name="Bad", climate_entities=["climate.trv_bad"])
    entry = await setup(
        hass,
        freezer,
        [room(same_as={"homeoffice": "buero"}), bad],
        override={"date": "2026-12-07", "day_type": "homeoffice"},
    )
    manager = entry.runtime_data
    # 05:30 Homeoffice: Wohnzimmer läuft nach Büro-Plan, Bad nach eigenem Homeoffice-Plan
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0
    await tick(hass, freezer, "2026-12-07 06:00:00+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 20.0
    assert hass.states.get("climate.trv_bad").attributes["temperature"] == 17.0
    status = manager.status()["rooms"]
    assert status["wohnzimmer"]["day_type"] == "homeoffice"
    assert status["wohnzimmer"]["schedule_from"] == "buero"
    assert status["wohnzimmer"]["next_change"] == "08:00"
    assert status["bad"]["schedule_from"] == "homeoffice"

    # Änderung am Büro-Plan wirkt sofort auch am Homeoffice-Tag
    cfg = manager.config
    cfg["rooms"][0]["schedules"]["buero"][1]["temp"] = 22.0
    await manager.async_save_config(cfg)
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 22.0

    # Zurück auf eigenen Plan: Homeoffice 00:00–06:30 mit 17 °C
    cfg["rooms"][0]["same_as"] = {}
    await manager.async_save_config(cfg)
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0


async def test_week_select_and_off_switch(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    await setup(hass, freezer, [room()])
    await hass.services.async_call(
        "select",
        "select_option",
        {"entity_id": "select.heating_control_wochenplan_montag", "option": "Abwesend"},
        blocking=True,
    )
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 16.0

    await hass.services.async_call(
        "switch", "turn_off", {"entity_id": "switch.heating_control_aktiv"}, blocking=True
    )
    fake.clear()
    await tick(hass, freezer, "2026-12-07 23:59:00+01:00")
    await tick(hass, freezer, "2026-12-08 06:00:00+01:00")
    assert fake.calls == []


async def test_thermostat_switched_off_is_respected(hass, freezer, fake):
    fake.add_climate("climate.trv_wz", state="off")
    await setup(hass, freezer, [room()])
    assert fake.temps("climate.trv_wz") == []


async def test_auto_mode_switched_to_heat(hass, freezer, fake):
    fake.add_climate("climate.trv_wz", state="auto", hvac_modes=["off", "heat", "auto"])
    await setup(hass, freezer, [room()])
    assert hass.states.get("climate.trv_wz").state == "heat"
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0


async def test_lost_command_is_resent(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    fake.drop_next = 1
    await setup(hass, freezer, [room()])
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 15.0
    await tick(hass, freezer, "2026-12-07 05:31:35+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0


async def test_manual_trv_change_not_reverted(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    await setup(hass, freezer, [room()])
    state = hass.states.get("climate.trv_wz")
    hass.states.async_set("climate.trv_wz", "heat", {**state.attributes, "temperature": 23.0})
    await tick(hass, freezer, "2026-12-07 05:33:00+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 23.0


async def test_wall_thermostat_manual_until_next_block(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    fake.add_climate("climate.wand_wz")
    await setup(hass, freezer, [room(wall_thermostat="climate.wand_wz")])
    # Plan wird auch aufs Wandthermostat gespiegelt
    assert hass.states.get("climate.wand_wz").attributes["temperature"] == 17.0

    await tick(hass, freezer, "2026-12-07 05:40:00+01:00")
    wall = hass.states.get("climate.wand_wz")
    hass.states.async_set("climate.wand_wz", "heat", {**wall.attributes, "temperature": 22.5})
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 22.5
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.attributes["manuell"] == 22.5

    await tick(hass, freezer, "2026-12-07 05:50:00+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 22.5

    # Nächster Block (06:00 Büro 20 °C) übernimmt wieder
    await tick(hass, freezer, "2026-12-07 06:00:00+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 20.0
    assert hass.states.get("climate.wand_wz").attributes["temperature"] == 20.0
    assert hass.states.get("sensor.heating_control_wohnzimmer_sollwert").attributes["manuell"] is None


def turn(hass, entity_id, temp, state=None):
    """Simuliert eine Drehung am Thermostat (Zigbee-Meldung des Sollwerts)."""
    current = hass.states.get(entity_id)
    hass.states.async_set(
        entity_id, state or current.state, {**current.attributes, "temperature": temp}
    )


TWO_TRVS = ["climate.wz_links", "climate.wz_rechts"]


async def test_turn_one_trv_syncs_others_until_next_block(hass, freezer, fake):
    for entity_id in TWO_TRVS:
        fake.add_climate(entity_id)
    await setup(hass, freezer, [room(climate_entities=TWO_TRVS)])
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [17.0, 17.0]
    fake.clear()

    await tick(hass, freezer, "2026-12-07 05:40:00+01:00")
    turn(hass, "climate.wz_links", 22.0)
    await hass.async_block_till_done()
    # Sofort als manuell erkannt, übertragen wird erst, wenn der Knopf ruht
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.attributes["manuell"] == 22.0
    assert fake.temps("climate.wz_rechts") == []

    await tick(hass, freezer, "2026-12-07 05:40:05+01:00")
    assert hass.states.get("climate.wz_rechts").attributes["temperature"] == 22.0
    # Das Thermostat, an dem gedreht wurde, bekommt keinen Befehl
    assert fake.temps("climate.wz_links") == []
    assert fake.temps("climate.wz_rechts") == [22.0]

    # Keine Rückkopplung: das Echo von rechts löst nichts weiter aus
    await tick(hass, freezer, "2026-12-07 05:45:00+01:00")
    await tick(hass, freezer, "2026-12-07 05:50:00+01:00")
    assert fake.temps("climate.wz_links") == []
    assert fake.temps("climate.wz_rechts") == [22.0]

    # Nächster Planpunkt (06:00 Büro 20 °C) übernimmt wieder für beide
    await tick(hass, freezer, "2026-12-07 06:00:00+01:00")
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [20.0, 20.0]
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.attributes["manuell"] is None


async def test_trv_sync_ignores_late_echo_and_debounces(hass, freezer, fake):
    for entity_id in TWO_TRVS:
        fake.add_climate(entity_id)
    await setup(hass, freezer, [room(climate_entities=TWO_TRVS)])
    fake.clear()

    # Mehrere Rasterschritte am Knopf: nur der letzte Wert wird übertragen
    turn(hass, "climate.wz_links", 17.5)
    await hass.async_block_till_done()
    turn(hass, "climate.wz_links", 18.0)
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:30:05+01:00")
    assert fake.temps("climate.wz_rechts") == [18.0]

    # Erneut drehen; der Befehl an rechts geht zunächst verloren
    fake.drop_next = 1
    turn(hass, "climate.wz_links", 21.0)
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:30:10+01:00")
    turn(hass, "climate.wz_links", 22.0)
    await hass.async_block_till_done()
    # Verspätete Meldung des älteren Befehls (21 °C) von rechts ist ein Echo,
    # keine Drehung – sie darf den neuen Wert nicht zurückdrehen
    turn(hass, "climate.wz_rechts", 21.0)
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:30:15+01:00")
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [22.0, 22.0]
    assert fake.temps("climate.wz_links") == []
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.attributes["manuell"] == 22.0

    # Danach am anderen Thermostat drehen funktioniert genauso
    turn(hass, "climate.wz_rechts", 19.5)
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:30:20+01:00")
    assert hass.states.get("climate.wz_links").attributes["temperature"] == 19.5


async def test_trv_plan_change_and_reconnect_are_not_manual(hass, freezer, fake):
    for entity_id in TWO_TRVS:
        fake.add_climate(entity_id)
    await setup(hass, freezer, [room(climate_entities=TWO_TRVS)])
    await tick(hass, freezer, "2026-12-07 06:00:00+01:00")
    fake.clear()
    await tick(hass, freezer, "2026-12-07 06:00:10+01:00")
    assert fake.calls == []
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.attributes["manuell"] is None

    # Gerät war offline und meldet sich mit altem Wert zurück: keine Drehung
    turn(hass, "climate.wz_links", 15.0, state="unavailable")
    await hass.async_block_till_done()
    turn(hass, "climate.wz_links", 15.0, state="heat")
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 06:00:20+01:00")
    assert fake.temps("climate.wz_rechts") == []
    # Ausgeschaltetes Thermostat wird nicht übertragen
    turn(hass, "climate.wz_rechts", 25.0, state="off")
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 06:00:30+01:00")
    assert fake.temps("climate.wz_links") == []


async def test_manual_value_survives_restart_until_next_block(hass, freezer, fake):
    for entity_id in TWO_TRVS:
        fake.add_climate(entity_id)
    entry = await setup(hass, freezer, [room(climate_entities=TWO_TRVS)])
    await tick(hass, freezer, "2026-12-07 05:40:00+01:00")
    turn(hass, "climate.wz_links", 24.0)
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:40:05+01:00")
    assert hass.states.get("climate.wz_rechts").attributes["temperature"] == 24.0

    # Neustart mitten im Block: der gedrehte Wert bleibt
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:45:00+01:00")
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [24.0, 24.0]
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.attributes["manuell"] == 24.0
    assert float(sensor.state) == 24.0

    # Nächster Planpunkt beendet ihn wie gewohnt
    await tick(hass, freezer, "2026-12-07 06:00:00+01:00")
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [20.0, 20.0]
    assert hass.states.get("sensor.heating_control_wohnzimmer_sollwert").attributes["manuell"] is None

    # Neustart nach dem Planpunkt holt keinen alten Wert zurück
    turn(hass, "climate.wz_links", 23.0)
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 06:00:05+01:00")
    freezer.move_to("2026-12-07 06:20:00+01:00")
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    # 06:20 liegt noch im selben Block: 23 °C bleibt
    assert hass.states.get("sensor.heating_control_wohnzimmer_sollwert").attributes["manuell"] == 23.0
    freezer.move_to("2026-12-07 08:10:00+01:00")
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    # 08:00 kam ein neuer Planpunkt (17 °C), der gedrehte Wert ist verfallen
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [17.0, 17.0]
    assert hass.states.get("sensor.heating_control_wohnzimmer_sollwert").attributes["manuell"] is None


async def test_trv_sync_cancelled_by_new_block(hass, freezer, fake):
    for entity_id in TWO_TRVS:
        fake.add_climate(entity_id)
    await setup(hass, freezer, [room(climate_entities=TWO_TRVS)])
    await tick(hass, freezer, "2026-12-07 05:59:58+01:00")
    turn(hass, "climate.wz_links", 23.0)
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 06:00:00+01:00")
    await tick(hass, freezer, "2026-12-07 06:00:05+01:00")
    # Der neue Planblock gewinnt, die wartende Übertragung entfällt
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [20.0, 20.0]
    assert 23.0 not in fake.temps("climate.wz_rechts")


async def test_external_sensor_pushed_to_trvzb(hass, freezer, fake, trvzb_device):
    climate_id, number_id, select_id = trvzb_device
    fake.add_climate(climate_id)
    hass.states.async_set("sensor.raum_buero", "20.34", {"unit_of_measurement": "°C"})
    await setup(
        hass,
        freezer,
        [room(id="buero", name="Büro", climate_entities=[climate_id], temp_sensor="sensor.raum_buero")],
    )
    fake.take_over_select()
    await tick(hass, freezer, "2026-12-07 05:31:00+01:00")
    assert hass.states.get(select_id).state == "External"
    assert hass.states.get(number_id).state == "20.3"

    fake.clear()
    hass.states.async_set("sensor.raum_buero", "20.36", {"unit_of_measurement": "°C"})
    await hass.async_block_till_done()
    assert fake.calls == []  # unter 0,1 °C Änderung nichts senden
    hass.states.async_set("sensor.raum_buero", "20.9", {"unit_of_measurement": "°C"})
    await hass.async_block_till_done()
    assert hass.states.get(number_id).state == "20.9"

    # Spätestens nach 30 Minuten erneut senden, auch ohne Änderung
    fake.clear()
    await tick(hass, freezer, "2026-12-07 06:05:00+01:00")
    assert ("number", "set_value", {"entity_id": number_id, "value": 20.9}) in fake.calls


async def test_holiday_via_workday(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    hass.states.async_set("binary_sensor.workday_sensor", "off")
    await setup(hass, freezer, [room()], workday_entity="binary_sensor.workday_sensor")
    await tick(hass, freezer, "2026-12-07 07:30:00+01:00")
    assert hass.states.get("select.heating_control_tagestyp_heute").state == "Wochenende"
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 21.0


async def test_websocket_api(hass, freezer, fake, hass_ws_client):
    fake.add_climate("climate.trv_wz")
    # Erst verbinden (echte Uhrzeit für das Test-Token), dann die Zeit einfrieren
    client = await hass_ws_client(hass)
    await setup(hass, freezer, [room()])

    await client.send_json_auto_id({"type": "heating_control/get"})
    msg = await client.receive_json()
    assert msg["success"]
    cfg = msg["result"]["config"]
    assert msg["result"]["status"]["today"] == "buero"
    assert msg["result"]["status"]["rooms"]["wohnzimmer"]["target"] == 17.0

    cfg["rooms"][0]["schedules"]["buero"][0]["temp"] = 18.5
    await client.send_json_auto_id({"type": "heating_control/save", "config": cfg})
    msg = await client.receive_json()
    assert msg["success"], msg
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 18.5

    cfg["rooms"][0]["schedules"]["buero"][0]["time"] = "01:00"
    await client.send_json_auto_id({"type": "heating_control/save", "config": cfg})
    msg = await client.receive_json()
    assert not msg["success"]
    assert "00:00" in msg["error"]["message"]

    await client.send_json_auto_id(
        {"type": "heating_control/set_manual", "room_id": "wohnzimmer", "temperature": 23}
    )
    assert (await client.receive_json())["success"]
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 23.0
    await client.send_json_auto_id({"type": "heating_control/reset_manual", "room_id": "wohnzimmer"})
    assert (await client.receive_json())["success"]
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 18.5

    await client.send_json_auto_id({"type": "heating_control/subscribe"})
    msg = await client.receive_json()
    assert msg["success"]
    event = await client.receive_json()
    assert event["type"] == "event"
    assert event["event"]["config"]["rooms"][0]["id"] == "wohnzimmer"


async def test_add_and_remove_room_reloads_entities(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    fake.add_climate("climate.trv_sz")
    entry = await setup(hass, freezer, [room()])
    cfg = dict(entry.runtime_data.config)
    cfg["rooms"] = cfg["rooms"] + [
        room(id="schlafzimmer", name="Schlafzimmer", climate_entities=["climate.trv_sz"])
    ]
    await entry.runtime_data.async_save_config(cfg)
    await hass.async_block_till_done()
    assert hass.states.get("sensor.heating_control_schlafzimmer_sollwert") is not None

    cfg = dict(entry.runtime_data.config)
    cfg["rooms"] = [r for r in cfg["rooms"] if r["id"] != "wohnzimmer"]
    await entry.runtime_data.async_save_config(cfg)
    await hass.async_block_till_done()
    assert hass.states.get("sensor.heating_control_wohnzimmer_sollwert") is None
    assert hass.states.get("sensor.heating_control_schlafzimmer_sollwert") is not None


async def test_config_survives_restart(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    entry = await setup(hass, freezer, [room()])
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.runtime_data.config["rooms"][0]["id"] == "wohnzimmer"


async def test_sidebar_panel_registered_once_and_removed(hass, freezer, fake):
    from unittest.mock import patch

    from homeassistant.components import frontend

    from custom_components.heating_control.const import PANEL_COMPONENT, PANEL_URL_PATH

    hass.config.components.add("frontend")
    registered: list[dict] = []
    removed: list[str] = []

    async def fake_register(hass_, **kwargs):
        registered.append(kwargs)
        hass_.data.setdefault(frontend.DATA_PANELS, {})[kwargs["frontend_url_path"]] = object()

    def fake_remove(hass_, url_path, warn_if_unknown=True):
        removed.append(url_path)
        hass_.data.get(frontend.DATA_PANELS, {}).pop(url_path, None)

    fake.add_climate("climate.trv_wz")
    with (
        patch("homeassistant.components.panel_custom.async_register_panel", fake_register),
        patch("homeassistant.components.frontend.async_remove_panel", fake_remove),
    ):
        entry = await setup(hass, freezer, [room()])
        assert len(registered) == 1
        assert registered[0]["frontend_url_path"] == PANEL_URL_PATH
        assert registered[0]["webcomponent_name"] == PANEL_COMPONENT
        assert registered[0]["sidebar_title"] == "Heizung"

        # Neu laden (z. B. Raum hinzugefügt) registriert die Seite nicht doppelt
        assert await hass.config_entries.async_reload(entry.entry_id)
        await hass.async_block_till_done()
        assert len(registered) == 1
        assert removed == []

        await hass.config_entries.async_remove(entry.entry_id)
        await hass.async_block_till_done()
        assert removed == [PANEL_URL_PATH]


async def test_period_applies_and_ends_on_the_minute(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    entry = await setup(hass, freezer, [room()])
    manager = entry.runtime_data
    assert hass.states.get("binary_sensor.heating_control_urlaub").state == "off"

    await manager.async_set_period("2026-12-07T06:00", "2026-12-07T08:30", "abwesend")
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0  # 05:30, noch nicht

    await tick(hass, freezer, "2026-12-07 06:00:00+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 16.0  # statt Büro 20 °C
    urlaub = hass.states.get("binary_sensor.heating_control_urlaub")
    assert urlaub.state == "on" and urlaub.attributes["profil"] == "Abwesend"
    assert hass.states.get("select.heating_control_tagestyp_heute").state == "Abwesend"

    # Ein während des Zeitraums gesetzter Wert gilt wie üblich bis zum nächsten Planblock
    await manager.async_set_manual("wohnzimmer", 22)
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 22.0

    await tick(hass, freezer, "2026-12-07 08:30:00+01:00")
    # Zeitraum vorbei und weggeräumt: wieder der Büro-Plan (ab 08:00 17 °C)
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0
    assert hass.states.get("binary_sensor.heating_control_urlaub").state == "off"
    assert manager.config["periods"] == []


async def test_period_start_clears_manual_value(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    entry = await setup(hass, freezer, [room()], when="2026-12-07 10:00:00+01:00")
    manager = entry.runtime_data
    await manager.async_set_manual("wohnzimmer", 23)
    await hass.async_block_till_done()
    await manager.async_set_period("2026-12-07T12:00", "2026-12-08T12:00", "abwesend")
    await tick(hass, freezer, "2026-12-07 12:00:00+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 16.0


async def test_period_clear_and_validation(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    entry = await setup(hass, freezer, [room()])
    manager = entry.runtime_data
    with pytest.raises(ConfigError):
        await manager.async_clear_period()  # es läuft keiner
    with pytest.raises(ConfigError):
        await manager.async_set_period("2026-12-06T06:00", "2026-12-07T05:00", "abwesend")  # vorbei
    with pytest.raises(ConfigError):
        await manager.async_set_period("2026-12-08T06:00", "2026-12-09T06:00", "gibtsnicht")
    await manager.async_set_period("2026-12-08T06:00", "2026-12-09T06:00", "abwesend")
    with pytest.raises(ConfigError):
        await manager.async_set_period("2026-12-08T20:00", "2026-12-10T06:00", "abwesend")  # überschneidet
    with pytest.raises(ConfigError):
        await manager.async_clear_period("2026-12-01T06:00")
    await manager.async_clear_period("2026-12-08T06:00")
    assert manager.config["periods"] == []

    # Läuft einer, beendet „ohne Beginn“ genau diesen und der Plan gilt sofort wieder
    await manager.async_set_period("2026-12-07T05:00", "2026-12-08T06:00", "abwesend")
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 16.0
    await manager.async_clear_period()
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0


async def test_period_survives_restart(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    entry = await setup(hass, freezer, [room()])
    await entry.runtime_data.async_set_period("2026-12-10T08:00", "2026-12-12T08:00", "abwesend")
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.runtime_data.config["periods"] == [
        {"start": "2026-12-10T08:00", "end": "2026-12-12T08:00", "day_type": "abwesend"}
    ]
    sensor = hass.states.get("binary_sensor.heating_control_urlaub")
    assert sensor.state == "off"
    assert sensor.attributes["kommende_zeitraeume"][0]["profil"] == "Abwesend"


async def test_period_services(hass, freezer, fake):
    from homeassistant.exceptions import ServiceValidationError

    fake.add_climate("climate.trv_wz")
    entry = await setup(hass, freezer, [room()])
    await hass.services.async_call(
        DOMAIN,
        "set_period",
        {"start": "2026-12-07 06:00:00", "end": "2026-12-07 09:00:00"},  # ohne Profil: Abwesend
        blocking=True,
    )
    assert entry.runtime_data.config["periods"][0]["day_type"] == "abwesend"
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            DOMAIN,
            "set_period",
            {"start": "2026-12-08 06:00:00", "end": "2026-12-08 09:00:00", "profile": "Nirgendwo"},
            blocking=True,
        )
    with pytest.raises(ServiceValidationError):  # überschneidet
        await hass.services.async_call(
            DOMAIN,
            "set_period",
            {"start": "2026-12-07 08:00:00", "end": "2026-12-07 10:00:00", "profile": "Büro"},
            blocking=True,
        )
    await hass.services.async_call(
        DOMAIN, "clear_period", {"start": "2026-12-07 06:00:00"}, blocking=True
    )
    assert entry.runtime_data.config["periods"] == []
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(DOMAIN, "clear_period", {}, blocking=True)


async def test_save_requires_admin(hass, freezer, fake, hass_ws_client, hass_read_only_access_token):
    """Nicht-Admins dürfen die Einstellungen nicht ändern, wohl aber die Raumtemperatur."""
    fake.add_climate("climate.trv_wz")
    client = await hass_ws_client(hass, hass_read_only_access_token)
    await setup(hass, freezer, [room()])

    await client.send_json_auto_id({"type": "heating_control/get"})
    cfg = (await client.receive_json())["result"]["config"]
    cfg["rooms"][0]["schedules"]["buero"][0]["temp"] = 18.5
    await client.send_json_auto_id({"type": "heating_control/save", "config": cfg})
    msg = await client.receive_json()
    assert not msg["success"]
    assert msg["error"]["code"] == "unauthorized"

    await client.send_json_auto_id(
        {"type": "heating_control/set_manual", "room_id": "wohnzimmer", "temperature": 23}
    )
    msg = await client.receive_json()
    assert msg["success"], msg
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 23.0


async def test_period_websocket(hass, freezer, fake, hass_ws_client):
    fake.add_climate("climate.trv_wz")
    client = await hass_ws_client(hass)
    await setup(hass, freezer, [room()])
    await client.send_json_auto_id(
        {
            "type": "heating_control/set_period",
            "start": "2026-12-07T06:00",
            "end": "2026-12-07T09:00",
            "day_type": "abwesend",
        }
    )
    assert (await client.receive_json())["success"]
    await client.send_json_auto_id({"type": "heating_control/get"})
    status = (await client.receive_json())["result"]["status"]
    assert status["periods"][0]["end"] == "2026-12-07T09:00"
    assert status["period"] is None and status["reason"] == "week"
    await client.send_json_auto_id(
        {"type": "heating_control/set_period", "start": "x", "end": "y", "day_type": "abwesend"}
    )
    assert not (await client.receive_json())["success"]
    await client.send_json_auto_id({"type": "heating_control/clear_period", "start": "2026-12-07T06:00"})
    assert (await client.receive_json())["success"]
    await client.send_json_auto_id({"type": "heating_control/clear_period"})
    assert not (await client.receive_json())["success"]  # keiner läuft


CONTACT = "binary_sensor.fenster_wz"


def contact(hass, state):
    hass.states.async_set(CONTACT, state, {"device_class": "window"})


def test_window_validation():
    cfg = validate_config(
        {**default_config(), "rooms": [room(window_sensors=[CONTACT, CONTACT])]}
    )
    assert cfg["rooms"][0]["window_sensors"] == [CONTACT]  # ohne Doppelte
    assert cfg["window_temp"] == 7.0 and cfg["window_delay"] == 60
    assert cfg["trv_window_detection"] is False
    with pytest.raises(ConfigError):
        validate_config({**default_config(), "rooms": [room(window_sensors=["climate.x"])]})
    with pytest.raises(ConfigError):
        validate_config({**default_config(), "window_temp": 2})
    with pytest.raises(ConfigError):
        validate_config({**default_config(), "window_delay": 601})
    with pytest.raises(ConfigError):
        validate_config({**default_config(), "window_delay": "bald"})
    # Eigene Verzögerung je Raum: leer = allgemeine Einstellung
    assert cfg["rooms"][0]["window_delay"] is None
    cfg = validate_config({**default_config(), "rooms": [room(window_delay=300)]})
    assert cfg["rooms"][0]["window_delay"] == 300
    cfg = validate_config({**default_config(), "rooms": [room(window_delay="")]})
    assert cfg["rooms"][0]["window_delay"] is None
    with pytest.raises(ConfigError):
        validate_config({**default_config(), "rooms": [room(window_delay=601)]})
    with pytest.raises(ConfigError):
        validate_config({**default_config(), "rooms": [room(window_delay="bald")]})


async def test_window_lowers_after_delay_and_restores(hass, freezer, fake):
    for entity_id in TWO_TRVS:
        fake.add_climate(entity_id)
    contact(hass, "off")
    await setup(hass, freezer, [room(climate_entities=TWO_TRVS, window_sensors=[CONTACT])])
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [17.0, 17.0]

    contact(hass, "on")
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:30:30+01:00")
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [17.0, 17.0]  # noch in der Verzögerung

    await tick(hass, freezer, "2026-12-07 05:31:05+01:00")
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [7.0, 7.0]
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.state == "7.0" and sensor.attributes["fenster_offen"] is True

    # Planwechsel bei offenem Fenster: es wird nichts gesendet
    fake.clear()
    await tick(hass, freezer, "2026-12-07 06:00:00+01:00")
    assert fake.temps("climate.wz_links") == [] and fake.temps("climate.wz_rechts") == []
    assert hass.states.get("climate.wz_links").attributes["temperature"] == 7.0

    # Schließen: sofort der Plan, der inzwischen gilt (Büro ab 06:00 = 20 °C)
    contact(hass, "off")
    await hass.async_block_till_done()
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [20.0, 20.0]
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.attributes["fenster_offen"] is False


async def test_short_airing_does_nothing(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    contact(hass, "off")
    await setup(hass, freezer, [room(window_sensors=[CONTACT])])
    fake.clear()
    contact(hass, "on")
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:30:30+01:00")
    contact(hass, "off")
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:32:00+01:00")
    assert fake.calls == []
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0


async def test_window_open_at_start_and_restores_manual_value(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    contact(hass, "on")  # schon offen, wenn die Integration startet: keine Verzögerung
    entry = await setup(hass, freezer, [room(window_sensors=[CONTACT])])
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 7.0

    # Ein manueller Wert aus der Karte übersteuert das offene Fenster
    await entry.runtime_data.async_set_manual("wohnzimmer", 22)
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 22.0
    assert hass.states.get("sensor.heating_control_wohnzimmer_sollwert").attributes["fenster_offen"] is False

    # Bleibt offen: nichts passiert. Erst nach Schließen und erneutem Öffnen gilt das Fenster wieder
    await tick(hass, freezer, "2026-12-07 05:40:00+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 22.0
    contact(hass, "off")
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 22.0
    contact(hass, "on")
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:41:10+01:00")
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 7.0
    # Beim Schließen kommt der manuelle Wert zurück, er gilt ja bis zum nächsten Planblock
    contact(hass, "off")
    await hass.async_block_till_done()
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 22.0


async def test_turning_trv_during_open_window_overrides_it(hass, freezer, fake):
    for entity_id in TWO_TRVS:
        fake.add_climate(entity_id)
    contact(hass, "off")
    await setup(hass, freezer, [room(climate_entities=TWO_TRVS, window_sensors=[CONTACT])])
    contact(hass, "on")
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:31:05+01:00")
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [7.0, 7.0]

    turn(hass, "climate.wz_links", 21.0)
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:31:10+01:00")
    assert [hass.states.get(e).attributes["temperature"] for e in TWO_TRVS] == [21.0, 21.0]
    assert hass.states.get("sensor.heating_control_wohnzimmer_sollwert").attributes["fenster_offen"] is False


async def test_window_settings_used(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    contact(hass, "off")
    await setup(
        hass, freezer, [room(window_sensors=[CONTACT])], window_temp=10, window_delay=0
    )
    contact(hass, "on")
    await hass.async_block_till_done()  # ohne Verzögerung sofort
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 10.0


async def test_room_window_delay_overrides_general(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    contact(hass, "off")
    await setup(hass, freezer, [room(window_sensors=[CONTACT], window_delay=300)])
    contact(hass, "on")
    await hass.async_block_till_done()
    await tick(hass, freezer, "2026-12-07 05:32:00+01:00")  # nach 60 s allgemein: noch nichts
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 17.0
    await tick(hass, freezer, "2026-12-07 05:35:05+01:00")  # nach 300 s im Raum
    assert hass.states.get("climate.trv_wz").attributes["temperature"] == 7.0


async def test_trv_window_detection_switch_turned_on(hass, freezer, fake):
    from homeassistant.helpers import device_registry as dr, entity_registry as er

    owner = MockConfigEntry(domain="zha")
    owner.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=owner.entry_id, identifiers={("zha", "trv1")}, name="TRVZB"
    )
    ent_reg = er.async_get(hass)
    climate = ent_reg.async_get_or_create(
        "climate", "zha", "trv1-climate", device_id=device.id, suggested_object_id="trv_buero"
    )
    switch = ent_reg.async_get_or_create(
        "switch",
        "zha",
        "trv1-open_window",
        device_id=device.id,
        suggested_object_id="trv_buero_geoffnetes_fenster",
        translation_key="open_window",
    )
    other = ent_reg.async_get_or_create(
        "switch", "zha", "trv1-child_lock", device_id=device.id, suggested_object_id="trv_buero_kindersicherung"
    )
    fake.add_climate(climate.entity_id)
    hass.states.async_set(switch.entity_id, "off")
    hass.states.async_set(other.entity_id, "off")
    turned_on: list[str] = []

    async def turn_on(call):
        turned_on.append(call.data["entity_id"])
        hass.states.async_set(call.data["entity_id"], "on")

    # Aus: nichts wird angefasst
    await setup(hass, freezer, [room(climate_entities=[climate.entity_id])])
    assert turned_on == []
    # Erst nach dem Laden der switch-Plattform, die den Dienst sonst überschreibt
    hass.services.async_register("switch", "turn_on", turn_on)

    # An: nur der Fenster-Schalter dieses TRV wird eingeschaltet
    cfg = dict(hass.config_entries.async_entries(DOMAIN)[0].runtime_data.config)
    cfg["trv_window_detection"] = True
    manager = hass.config_entries.async_entries(DOMAIN)[0].runtime_data
    await manager.async_save_config(cfg)
    await manager.async_evaluate(force=True)
    await hass.async_block_till_done()
    assert turned_on == [switch.entity_id]


async def test_english(hass, freezer, fake, hass_ws_client):
    """Mit HA auf Englisch: englische Entitäts- und Profilnamen, Seitenleiste „Heating“,
    Fehler mit Übersetzungsschlüssel."""
    from unittest.mock import patch

    from homeassistant.components import frontend
    from homeassistant.exceptions import ServiceValidationError

    hass.config.language = "en"
    hass.config.components.add("frontend")
    registered: list[dict] = []

    async def fake_register(hass_, **kwargs):
        registered.append(kwargs)
        hass_.data.setdefault(frontend.DATA_PANELS, {})[kwargs["frontend_url_path"]] = object()

    fake.add_climate("climate.trv_wz")
    client = await hass_ws_client(hass)
    await hass.config.async_set_time_zone("Europe/Berlin")
    freezer.move_to(MONDAY_0530)
    entry = MockConfigEntry(domain=DOMAIN, title="Heating Control", data={})
    entry.add_to_hass(hass)
    with patch("homeassistant.components.panel_custom.async_register_panel", fake_register):
        assert await hass.config_entries.async_setup(entry.entry_id)
        await hass.async_block_till_done()
    assert registered[0]["sidebar_title"] == "Heating"
    manager = entry.runtime_data
    # Neue Installation: Standardprofile auf Englisch, IDs unverändert
    assert [d["name"] for d in manager.config["day_types"]] == ["Office", "Home office", "Weekend", "Away"]
    cfg = dict(manager.config)
    cfg["rooms"] = [room(name="Living room")]
    await manager.async_save_config(cfg)
    await hass.async_block_till_done()

    assert hass.states.get("select.heating_control_profile_today").state == "Office"
    assert hass.states.get("select.heating_control_weekly_schedule_monday") is not None
    assert hass.states.get("switch.heating_control_active").state == "on"
    assert hass.states.get("binary_sensor.heating_control_vacation").state == "off"
    sensor = hass.states.get("sensor.heating_control_living_room_target_temperature")
    assert sensor.attributes["friendly_name"] == "Heating Control Living room target temperature"

    # Raum umbenennen → Name des Sensors folgt (gleiche Entität)
    manager = entry.runtime_data  # nach dem Neuladen (Raum hinzugefügt) ein neuer Manager
    cfg = dict(manager.config)
    cfg["rooms"] = [{**manager.config["rooms"][0], "name": "Lounge"}]
    await manager.async_save_config(cfg)
    await hass.async_block_till_done()
    sensor = hass.states.get("sensor.heating_control_living_room_target_temperature")
    assert sensor.attributes["friendly_name"] == "Heating Control Lounge target temperature"
    temp = hass.states.get("sensor.heating_control_living_room_room_temperature")
    assert temp.attributes["friendly_name"] == "Heating Control Lounge room temperature"
    heating = hass.states.get("binary_sensor.heating_control_living_room_heating")
    assert heating.attributes["friendly_name"] == "Heating Control Lounge heating"

    # Dienst ohne Profil nimmt „Away“ (ID abwesend); Fehler mit Übersetzungsschlüssel
    await hass.services.async_call(
        DOMAIN, "set_period", {"start": "2026-12-07 06:00:00", "end": "2026-12-07 09:00:00"}, blocking=True
    )
    assert manager.config["periods"][0]["day_type"] == "abwesend"
    with pytest.raises(ServiceValidationError) as err:
        await hass.services.async_call(
            DOMAIN, "set_period",
            {"start": "2026-12-08 06:00:00", "end": "2026-12-08 09:00:00", "profile": "Nowhere"},
            blocking=True,
        )
    assert err.value.translation_key == "unknown_profile"
    assert err.value.translation_placeholders == {"profile": "Nowhere"}
    assert str(err.value) == "Unknown profile: Nowhere"

    await client.send_json_auto_id({"type": "heating_control/clear_period", "start": "2026-12-09T06:00"})
    msg = await client.receive_json()
    assert not msg["success"]
    assert msg["error"]["message"] == "No period with this start"
    assert msg["error"]["translation_key"] == "no_period_with_start"
    assert msg["error"]["translation_domain"] == DOMAIN


async def test_german_error_text_over_websocket(hass, freezer, fake, hass_ws_client):
    fake.add_climate("climate.trv_wz")
    client = await hass_ws_client(hass)
    await setup(hass, freezer, [room()])
    await client.send_json_auto_id({"type": "heating_control/clear_period"})
    msg = await client.receive_json()
    assert msg["error"]["message"] == "Es läuft gerade kein Zeitraum"
    assert msg["error"]["translation_key"] == "no_running_period"


# ---------------------------------------------------------------- Messwerte für den Verlauf


async def test_room_temperature_sensor_follows_trvs_and_external_sensor(hass, freezer, fake):
    fake.add_climate("climate.trv_wz", current_temperature=19.0)
    fake.add_climate("climate.trv_wz2", current_temperature=20.0)
    await setup(hass, freezer, [room(climate_entities=["climate.trv_wz", "climate.trv_wz2"])])
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_raumtemperatur")
    assert sensor.state == "19.5"
    assert sensor.attributes["state_class"] == "measurement"
    assert sensor.attributes["unit_of_measurement"] == "°C"

    # Messwert am TRV ändert sich → Sensor folgt sofort, ohne Minutentakt
    attrs = dict(hass.states.get("climate.trv_wz2").attributes, current_temperature=21.0)
    hass.states.async_set("climate.trv_wz2", "heat", attrs)
    await hass.async_block_till_done()
    assert hass.states.get("sensor.heating_control_wohnzimmer_raumtemperatur").state == "20.0"

    # Externer Raumsensor hat Vorrang, Wert auf 0,1 °C gerundet
    hass.states.async_set("sensor.raum_wz", "21.26", {"unit_of_measurement": "°C"})
    manager = hass.config_entries.async_entries(DOMAIN)[0].runtime_data
    cfg = dict(manager.config)
    cfg["rooms"] = [room(climate_entities=["climate.trv_wz", "climate.trv_wz2"], temp_sensor="sensor.raum_wz")]
    await manager.async_save_config(cfg)
    await hass.async_block_till_done()
    assert hass.states.get("sensor.heating_control_wohnzimmer_raumtemperatur").state == "21.3"
    hass.states.async_set("sensor.raum_wz", "20.84", {"unit_of_measurement": "°C"})
    await hass.async_block_till_done()
    assert hass.states.get("sensor.heating_control_wohnzimmer_raumtemperatur").state == "20.8"


async def test_room_heating_binary_sensor(hass, freezer, fake):
    fake.add_climate("climate.trv_wz")
    fake.add_climate("climate.trv_wz2")
    await setup(hass, freezer, [room(climate_entities=["climate.trv_wz", "climate.trv_wz2"])])
    # Kein Thermostat meldet hvac_action → unbekannt
    assert hass.states.get("binary_sensor.heating_control_wohnzimmer_heizt").state == "unknown"

    def action(entity_id, value):
        attrs = dict(hass.states.get(entity_id).attributes, hvac_action=value)
        hass.states.async_set(entity_id, hass.states.get(entity_id).state, attrs)

    action("climate.trv_wz", "idle")
    action("climate.trv_wz2", "idle")
    await hass.async_block_till_done()
    assert hass.states.get("binary_sensor.heating_control_wohnzimmer_heizt").state == "off"
    action("climate.trv_wz2", "heating")
    await hass.async_block_till_done()
    assert hass.states.get("binary_sensor.heating_control_wohnzimmer_heizt").state == "on"
    hass.states.async_set("climate.trv_wz2", "unavailable", {})
    await hass.async_block_till_done()
    assert hass.states.get("binary_sensor.heating_control_wohnzimmer_heizt").state == "off"


# ---------------------------------------------------------------- überholte Durchläufe


def flat(**temps):
    """Pläne mit einem einzigen Wert je Profil."""
    return {day_type: [{"time": "00:00", "temp": temp}] for day_type, temp in temps.items()}


async def spin():
    """Laufende Aufgaben weiterlaufen lassen, ohne auf hängende Befehle zu warten."""
    for _ in range(20):
        await asyncio.sleep(0)


def target(hass, entity_id):
    return hass.states.get(entity_id).attributes["temperature"]


async def setup_switching(hass, freezer, fake):
    for entity_id in (*TWO_TRVS, "climate.kueche"):
        fake.add_climate(entity_id)
    entry = await setup(
        hass,
        freezer,
        [
            room(climate_entities=TWO_TRVS, schedules=flat(buero=22, abwesend=16)),
            room(
                id="kueche",
                name="Küche",
                climate_entities=["climate.kueche"],
                schedules=flat(buero=18, abwesend=16),
            ),
        ],
    )
    return entry.runtime_data


async def test_quick_profile_switch_drops_outdated_run(hass, freezer, fake):
    """Normal → Abwesend → Normal → Abwesend, der Befehl für „Normal“ hängt am linken TRV."""
    manager = await setup_switching(hass, freezer, fake)
    await manager.async_set_today("abwesend")
    fake.clear()

    release = fake.hold["climate.wz_links"] = asyncio.Event()
    outdated = hass.async_create_task(manager.async_set_today("buero"))
    await spin()
    assert fake.temps("climate.wz_links") == [22.0]
    await manager.async_set_today("abwesend")
    # Links meldet noch 16 °C, aber 22 °C sind unterwegs: 16 °C muss noch einmal raus
    assert fake.temps("climate.wz_links") == [22.0, 16.0]

    # Der alte Durchlauf kommt frei und darf nichts mehr senden
    release.set()
    await outdated
    await hass.async_block_till_done()
    assert 22.0 not in fake.temps("climate.wz_rechts")
    assert 18.0 not in fake.temps("climate.kueche")

    # Links hat die 22 °C verspätet übernommen: die Nachkontrolle stellt den Raum-Sollwert her
    assert target(hass, "climate.wz_links") == 22.0
    await tick(hass, freezer, "2026-12-07 05:31:35+01:00")
    assert [target(hass, e) for e in TWO_TRVS] == [16.0, 16.0]
    assert target(hass, "climate.kueche") == 16.0
    sensor = hass.states.get("sensor.heating_control_wohnzimmer_sollwert")
    assert sensor.state == "16.0"
    assert sensor.attributes["manuell"] is None


async def test_interrupted_switch_still_reaches_all_rooms(hass, freezer, fake):
    """Wird nur ein Raum überholt (Karte), bekommen die übrigen Räume trotzdem das Profil."""
    manager = await setup_switching(hass, freezer, fake)
    fake.clear()
    release = fake.hold["climate.wz_links"] = asyncio.Event()
    running = hass.async_create_task(manager.async_set_today("abwesend"))
    await spin()
    await manager.async_set_manual("wohnzimmer", 20)
    release.set()
    await running
    await hass.async_block_till_done()
    assert fake.temps("climate.wz_rechts") == [20.0]
    assert target(hass, "climate.kueche") == 16.0
    await tick(hass, freezer, "2026-12-07 05:31:35+01:00")
    assert [target(hass, e) for e in TWO_TRVS] == [20.0, 20.0]


async def test_turned_trv_is_not_overwritten_by_running_switch(hass, freezer, fake):
    """Während der Plan noch gesendet wird, dreht jemand am rechten TRV: die Drehung gilt."""
    manager = await setup_switching(hass, freezer, fake)
    fake.clear()
    release = fake.hold["climate.wz_links"] = asyncio.Event()
    running = hass.async_create_task(manager.async_set_today("abwesend"))
    await spin()
    turn(hass, "climate.wz_rechts", 24.0)
    await spin()
    release.set()
    await running
    await hass.async_block_till_done()
    assert fake.temps("climate.wz_rechts") == []
    await tick(hass, freezer, "2026-12-07 05:30:05+01:00")
    assert [target(hass, e) for e in TWO_TRVS] == [24.0, 24.0]
