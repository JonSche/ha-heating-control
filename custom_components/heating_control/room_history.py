"""Verlauf pro Raum aus dem Recorder von HA für den Tab „Verlauf“ der Karte.

Heating Control speichert selbst nichts: Ist- und Sollwert kommen aus der Statistik des
Recorders (Sensor Raumtemperatur und Sollwert-Sensor haben state_class measurement),
Heiz- und Fensterzeiten aus dem Zustandsverlauf (nur für 24 h und 7 Tage, der
Zustandsverlauf wird nach purge_keep_days gelöscht).
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from .const import DOMAIN

# Zeitraum → (Dauer, Statistik-Auflösung, Heiz-/Fensterzeiten anzeigen)
RANGES: dict[str, tuple[timedelta, str, bool]] = {
    "day": (timedelta(days=1), "5minute", True),
    "week": (timedelta(days=7), "hour", True),
    "month": (timedelta(days=30), "hour", False),
    "year": (timedelta(days=365), "day", False),
}


def room_entity_ids(hass: HomeAssistant, manager, room_id: str) -> dict[str, str | None]:
    """Entitäts-IDs der Raum-Entitäten über ihre unique_id (der Nutzer kann sie umbenennen)."""
    registry = er.async_get(hass)
    prefix = f"{manager.entry.entry_id}_room_{room_id}"
    return {
        "temperature": registry.async_get_entity_id("sensor", DOMAIN, f"{prefix}_temperature"),
        "target": registry.async_get_entity_id("sensor", DOMAIN, prefix),
        "heating": registry.async_get_entity_id("binary_sensor", DOMAIN, f"{prefix}_heating"),
    }


def _ms(value: datetime | float) -> int:
    if isinstance(value, datetime):
        return int(value.timestamp() * 1000)
    return int(value * 1000)


def on_intervals(states: list[State], end: datetime) -> list[list[int]]:
    """Zeiten mit Zustand „on“ als [von, bis] in Millisekunden."""
    result: list[list[int]] = []
    since: datetime | None = None
    for state in states:
        if state.state == "on" and since is None:
            since = state.last_changed
        elif state.state != "on" and since is not None:
            result.append([_ms(since), _ms(state.last_changed)])
            since = None
    if since is not None:
        result.append([_ms(since), _ms(end)])
    return result


def _round(value: float | None) -> float | None:
    return round(value, 2) if value is not None else None


def _fetch(hass: HomeAssistant, ids: dict[str, Any], start: datetime, end: datetime,
           period: str, with_bands: bool) -> dict[str, Any]:
    """Läuft im Executor des Recorders (Datenbankzugriff)."""
    from homeassistant.components.recorder.history import get_significant_states  # noqa: PLC0415
    from homeassistant.components.recorder.statistics import statistics_during_period  # noqa: PLC0415

    stat_ids = {e for e in (ids["temperature"], ids["target"]) if e}
    stats = (
        statistics_during_period(hass, start, end, stat_ids, period, None, {"mean", "min", "max"})
        if stat_ids
        else {}
    )
    temperature = [
        [_ms(row["start"]), _round(row.get("mean")), _round(row.get("min")), _round(row.get("max"))]
        for row in stats.get(ids["temperature"], [])
    ]
    target = [[_ms(row["start"]), _round(row.get("mean"))] for row in stats.get(ids["target"], [])]

    heating: list[list[int]] = []
    window: list[list[int]] = []
    if with_bands:
        entities = [e for e in [ids["heating"], *ids["windows"]] if e]
        states = (
            get_significant_states(hass, start, end, entities, significant_changes_only=False, no_attributes=True)
            if entities
            else {}
        )
        if ids["heating"]:
            heating = on_intervals(states.get(ids["heating"], []), end)
        for contact in ids["windows"]:
            window += on_intervals(states.get(contact, []), end)
    return {"temperature": temperature, "target": target, "heating": heating, "window": window}


async def async_room_history(hass: HomeAssistant, manager, room: dict[str, Any],
                             range_key: str, offset: int = 0) -> dict[str, Any]:
    """Verlauf eines Raums; offset = so viele Zeiträume zurückblättern."""
    from homeassistant.components.recorder import get_instance  # noqa: PLC0415

    span, period, with_bands = RANGES[range_key]
    end = dt_util.utcnow() - span * offset
    start = end - span
    ids: dict[str, Any] = room_entity_ids(hass, manager, room["id"])
    ids["windows"] = list(room.get("window_sensors") or [])
    data = await get_instance(hass).async_add_executor_job(
        _fetch, hass, ids, start, end, period, with_bands
    )
    return {
        "room_id": room["id"],
        "range": range_key,
        "resolution": period,
        "start": _ms(start),
        "end": _ms(end),
        "bands": with_bands,
        "has_windows": bool(ids["windows"]),
        **data,
    }
