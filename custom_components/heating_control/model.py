"""Reine Plan-Logik von Heating Control, ohne Abhängigkeit zu Home Assistant."""

from __future__ import annotations

import copy
import re
from datetime import date, datetime
from typing import Any

WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

MIN_TEMP = 4.0
MAX_TEMP = 35.0
MAX_POINTS = 24
MAX_ROOMS = 50
MAX_DAY_TYPES = 12
MAX_PERIODS = 20
MAX_WINDOW_SENSORS = 10
DEFAULT_WINDOW_TEMP = 7.0
DEFAULT_WINDOW_DELAY = 60  # Sekunden, die ein Fenster offen sein muss
MAX_WINDOW_DELAY = 600

_ID_RE = re.compile(r"^[a-z0-9_]{1,32}$")
_TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")

DEFAULT_DAY_TYPES = [
    {"id": "buero", "name": "Büro"},
    {"id": "homeoffice", "name": "Homeoffice"},
    {"id": "wochenende", "name": "Wochenende"},
    {"id": "abwesend", "name": "Abwesend"},
]

DEFAULT_WEEK = {
    "mon": "buero",
    "tue": "buero",
    "wed": "buero",
    "thu": "buero",
    "fri": "buero",
    "sat": "wochenende",
    "sun": "wochenende",
}

DEFAULT_ROOM_SCHEDULES: dict[str, list[dict[str, Any]]] = {
    "buero": [
        {"time": "00:00", "temp": 17.0},
        {"time": "06:00", "temp": 20.0},
        {"time": "08:00", "temp": 17.0},
        {"time": "17:00", "temp": 21.0},
        {"time": "22:30", "temp": 17.0},
    ],
    "homeoffice": [
        {"time": "00:00", "temp": 17.0},
        {"time": "06:30", "temp": 21.0},
        {"time": "22:30", "temp": 17.0},
    ],
    "wochenende": [
        {"time": "00:00", "temp": 17.0},
        {"time": "07:30", "temp": 21.0},
        {"time": "23:00", "temp": 17.0},
    ],
    "abwesend": [{"time": "00:00", "temp": 16.0}],
}

FALLBACK_SCHEDULE = [{"time": "00:00", "temp": 18.0}]


class ConfigError(ValueError):
    """Ungültige Konfiguration."""


PERIOD_FORMAT = "%Y-%m-%dT%H:%M"


def parse_period_time(value: Any, what: str = "Zeitpunkt") -> str:
    """Normalisiert 'JJJJ-MM-TTTHH:MM' (lokale Zeit) und prüft es."""
    if not isinstance(value, str):
        raise ConfigError(f"{what}: Datum und Uhrzeit fehlen")
    try:
        return datetime.strptime(value[:16], PERIOD_FORMAT).strftime(PERIOD_FORMAT)
    except ValueError as err:
        raise ConfigError(f"{what}: ungültiges Datum oder ungültige Uhrzeit") from err


def validate_periods(raw: Any, day_type_ids: set[str]) -> list[dict[str, str]]:
    """Prüft Zeiträume (Urlaub u. a.). Zeiträume mit unbekanntem Profil entfallen still."""
    if raw in (None, ""):
        return []
    if not isinstance(raw, list) or len(raw) > MAX_PERIODS:
        raise ConfigError(f"Höchstens {MAX_PERIODS} Zeiträume erlaubt")
    periods = []
    for item in raw:
        if not isinstance(item, dict):
            raise ConfigError("Ungültiger Zeitraum")
        start = parse_period_time(item.get("start"), "Beginn")
        end = parse_period_time(item.get("end"), "Ende")
        if end <= start:
            raise ConfigError("Das Ende muss nach dem Beginn liegen")
        if item.get("day_type") not in day_type_ids:
            continue
        periods.append({"start": start, "end": end, "day_type": item["day_type"]})
    periods.sort(key=lambda p: p["start"])
    for before, after in zip(periods, periods[1:]):
        if after["start"] < before["end"]:
            raise ConfigError("Zeiträume dürfen sich nicht überschneiden")
    return periods


def active_period(cfg: dict[str, Any], now: str | None) -> dict[str, str] | None:
    """Zeitraum, der zu `now` ('JJJJ-MM-TTTHH:MM', lokal) läuft."""
    if now is None:
        return None
    for period in cfg.get("periods") or []:
        if period["start"] <= now < period["end"]:
            return period
    return None


def default_config() -> dict[str, Any]:
    """Startkonfiguration ohne Räume."""
    return {
        "version": 1,
        "enabled": True,
        "day_types": copy.deepcopy(DEFAULT_DAY_TYPES),
        "week": dict(DEFAULT_WEEK),
        "holiday_day_type": "wochenende",
        "workday_entity": None,
        "override": None,
        "periods": [],
        "window_temp": DEFAULT_WINDOW_TEMP,
        "window_delay": DEFAULT_WINDOW_DELAY,
        "trv_window_detection": False,
        "rooms": [],
    }


def default_schedule(day_type_id: str) -> list[dict[str, Any]]:
    """Vorschlag für einen neuen Raum bzw. neuen Tagestyp."""
    return copy.deepcopy(DEFAULT_ROOM_SCHEDULES.get(day_type_id, FALLBACK_SCHEDULE))


def time_to_minutes(value: str) -> int:
    """'HH:MM' in Minuten seit Mitternacht."""
    match = _TIME_RE.match(value)
    if not match:
        raise ConfigError(f"Ungültige Uhrzeit: {value!r}")
    return int(match.group(1)) * 60 + int(match.group(2))


def _check_id(value: Any, what: str) -> str:
    if not isinstance(value, str) or not _ID_RE.match(value):
        raise ConfigError(f"Ungültige ID für {what}: {value!r}")
    return value


def _check_name(value: Any, what: str) -> str:
    if not isinstance(value, str):
        raise ConfigError(f"Name für {what} fehlt")
    value = value.strip()
    if not 1 <= len(value) <= 40:
        raise ConfigError(f"Name für {what} muss 1–40 Zeichen lang sein")
    return value


def _check_points(raw: Any, where: str) -> list[dict[str, Any]]:
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_POINTS:
        raise ConfigError(f"{where}: 1–{MAX_POINTS} Schaltpunkte erlaubt")
    points: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            raise ConfigError(f"{where}: ungültiger Schaltpunkt")
        minutes = time_to_minutes(str(item.get("time", "")))
        try:
            temp = round(float(item.get("temp")) * 2) / 2
        except (TypeError, ValueError) as err:
            raise ConfigError(f"{where}: ungültige Temperatur") from err
        if not MIN_TEMP <= temp <= MAX_TEMP:
            raise ConfigError(
                f"{where}: Temperatur muss zwischen {MIN_TEMP:g} und {MAX_TEMP:g} °C liegen"
            )
        points.append({"time": f"{minutes // 60:02d}:{minutes % 60:02d}", "temp": temp})
    points.sort(key=lambda p: p["time"])
    times = [p["time"] for p in points]
    if len(set(times)) != len(times):
        raise ConfigError(f"{where}: doppelte Uhrzeit")
    if times[0] != "00:00":
        raise ConfigError(f"{where}: der erste Schaltpunkt muss um 00:00 liegen")
    # Gleiche Folgewerte bewusst NICHT zusammenfassen: Beim Bearbeiten entsteht ein neuer
    # Schaltpunkt mit der Temperatur davor, und beim Durchtippen kann ein Wert kurz gleich dem
    # Nachbarn sein. Zusammenfassen ließ solche Punkte nach dem Speichern verschwinden.
    return points


def _check_same_as(raw: Any, id_set: set[str], name: str) -> dict[str, str]:
    """Profil → Profil, dessen Plan der Raum stattdessen nutzt („wie Profil X“).

    Verweise auf unbekannte (z. B. gelöschte) Profile und auf sich selbst fallen still weg,
    damit das Löschen eines Profils nicht am Raum scheitert. Kreise sind ein Fehler.
    """
    if raw in (None, ""):
        return {}
    if not isinstance(raw, dict):
        raise ConfigError(f"{name}: ungültige Angabe „wie Profil“")
    same_as = {
        key: value
        for key, value in raw.items()
        if key in id_set and value in id_set and key != value
    }
    for start in same_as:
        seen = {start}
        current = same_as[start]
        while current in same_as:
            if current in seen:
                raise ConfigError(f"{name}: „wie Profil“ verweist im Kreis")
            seen.add(current)
            current = same_as[current]
    return same_as


def schedule_source(room: dict[str, Any], day_type: str) -> str:
    """Profil, dessen Plan der Raum für `day_type` tatsächlich nutzt."""
    same_as = room.get("same_as") or {}
    seen = {day_type}
    while day_type in same_as and same_as[day_type] not in seen:
        day_type = same_as[day_type]
        seen.add(day_type)
    return day_type


def room_schedule(room: dict[str, Any], day_type: str) -> list[dict[str, Any]] | None:
    """Schaltpunkte des Raums für ein Profil, mit „wie Profil X“ aufgelöst."""
    return room["schedules"].get(schedule_source(room, day_type))


def validate_config(raw: Any) -> dict[str, Any]:
    """Prüft und normalisiert eine Konfiguration. Wirft ConfigError."""
    if not isinstance(raw, dict):
        raise ConfigError("Konfiguration muss ein Objekt sein")

    day_types_raw = raw.get("day_types")
    if not isinstance(day_types_raw, list) or not 1 <= len(day_types_raw) <= MAX_DAY_TYPES:
        raise ConfigError(f"1–{MAX_DAY_TYPES} Tagestypen erlaubt")
    day_types = []
    for item in day_types_raw:
        if not isinstance(item, dict):
            raise ConfigError("Ungültiger Tagestyp")
        day_types.append(
            {
                "id": _check_id(item.get("id"), "Tagestyp"),
                "name": _check_name(item.get("name"), "Tagestyp"),
            }
        )
    ids = [d["id"] for d in day_types]
    if len(set(ids)) != len(ids):
        raise ConfigError("Tagestyp-IDs müssen eindeutig sein")
    names = [d["name"].casefold() for d in day_types]
    if len(set(names)) != len(names):
        raise ConfigError("Tagestyp-Namen müssen eindeutig sein")
    id_set = set(ids)

    week_raw = raw.get("week")
    if not isinstance(week_raw, dict):
        raise ConfigError("Wochenplan fehlt")
    week = {}
    for day in WEEKDAYS:
        value = week_raw.get(day)
        if value not in id_set:
            raise ConfigError(f"Wochenplan: unbekannter Tagestyp für {day}")
        week[day] = value

    holiday = raw.get("holiday_day_type")
    if holiday is not None and holiday not in id_set:
        raise ConfigError("Feiertag: unbekannter Tagestyp")

    workday = raw.get("workday_entity")
    if workday in ("", None):
        workday = None
    elif not isinstance(workday, str) or not workday.startswith("binary_sensor."):
        raise ConfigError("Arbeitstag-Sensor muss ein binary_sensor sein")

    override = raw.get("override")
    if override is not None:
        if (
            not isinstance(override, dict)
            or override.get("day_type") not in id_set
            or not isinstance(override.get("date"), str)
        ):
            override = None
        else:
            try:
                date.fromisoformat(override["date"])
                override = {"date": override["date"], "day_type": override["day_type"]}
            except ValueError:
                override = None

    periods = validate_periods(raw.get("periods"), id_set)

    try:
        window_temp = round(float(raw.get("window_temp", DEFAULT_WINDOW_TEMP)) * 2) / 2
    except (TypeError, ValueError) as err:
        raise ConfigError("Fenster-Temperatur ist keine Zahl") from err
    if not MIN_TEMP <= window_temp <= MAX_TEMP:
        raise ConfigError(
            f"Fenster-Temperatur muss zwischen {MIN_TEMP:g} und {MAX_TEMP:g} °C liegen"
        )
    try:
        window_delay = int(raw.get("window_delay", DEFAULT_WINDOW_DELAY))
    except (TypeError, ValueError) as err:
        raise ConfigError("Fenster-Verzögerung ist keine Zahl") from err
    if not 0 <= window_delay <= MAX_WINDOW_DELAY:
        raise ConfigError(f"Fenster-Verzögerung muss zwischen 0 und {MAX_WINDOW_DELAY} Sekunden liegen")

    rooms_raw = raw.get("rooms", [])
    if not isinstance(rooms_raw, list) or len(rooms_raw) > MAX_ROOMS:
        raise ConfigError(f"Höchstens {MAX_ROOMS} Räume erlaubt")
    rooms = []
    room_ids: set[str] = set()
    for item in rooms_raw:
        if not isinstance(item, dict):
            raise ConfigError("Ungültiger Raum")
        room_id = _check_id(item.get("id"), "Raum")
        if room_id in room_ids:
            raise ConfigError("Raum-IDs müssen eindeutig sein")
        room_ids.add(room_id)
        name = _check_name(item.get("name"), "Raum")
        entities = item.get("climate_entities", [])
        if not isinstance(entities, list) or not all(
            isinstance(e, str) and e.startswith("climate.") for e in entities
        ):
            raise ConfigError(f"{name}: nur climate-Entitäten erlaubt")
        schedules_raw = item.get("schedules", {})
        if not isinstance(schedules_raw, dict):
            raise ConfigError(f"{name}: ungültige Zeitpläne")
        schedules = {}
        for day_type in ids:
            if day_type in schedules_raw:
                schedules[day_type] = _check_points(
                    schedules_raw[day_type], f"{name} / {day_type}"
                )
            else:
                schedules[day_type] = default_schedule(day_type)
        same_as = _check_same_as(item.get("same_as"), set(ids), name)
        temp_sensor = item.get("temp_sensor") or None
        if temp_sensor is not None and (
            not isinstance(temp_sensor, str)
            or not temp_sensor.startswith(("sensor.", "climate."))
        ):
            raise ConfigError(f"{name}: Temperatursensor muss sensor.* oder climate.* sein")
        window_sensors = item.get("window_sensors") or []
        if (
            not isinstance(window_sensors, list)
            or len(window_sensors) > MAX_WINDOW_SENSORS
            or not all(
                isinstance(e, str) and e.startswith("binary_sensor.") for e in window_sensors
            )
        ):
            raise ConfigError(f"{name}: Fensterkontakte müssen binary_sensor-Entitäten sein")
        wall = item.get("wall_thermostat") or None
        if wall is not None and (not isinstance(wall, str) or not wall.startswith("climate.")):
            raise ConfigError(f"{name}: Wandthermostat muss eine climate-Entität sein")
        if wall is not None and wall in entities:
            raise ConfigError(f"{name}: Wandthermostat darf nicht zugleich Heizkörperthermostat sein")
        rooms.append(
            {
                "id": room_id,
                "name": name,
                "climate_entities": list(dict.fromkeys(entities)),
                "temp_sensor": temp_sensor,
                "wall_thermostat": wall,
                "external_sensor": bool(item.get("external_sensor", temp_sensor is not None)),
                "schedules": schedules,
                "same_as": same_as,
                "window_sensors": list(dict.fromkeys(window_sensors)),
            }
        )

    return {
        "version": 1,
        "enabled": bool(raw.get("enabled", True)),
        "day_types": day_types,
        "week": week,
        "holiday_day_type": holiday,
        "workday_entity": workday,
        "override": override,
        "periods": periods,
        "window_temp": window_temp,
        "window_delay": window_delay,
        "trv_window_detection": bool(raw.get("trv_window_detection", False)),
        "rooms": rooms,
    }


def planned_day_type(
    cfg: dict[str, Any], day: date, workday_on: bool | None
) -> tuple[str, bool]:
    """Tagestyp laut Wochenplan (ohne manuelle Änderung).

    Gibt (Tagestyp-ID, ist_feiertag) zurück. Der Feiertag ersetzt nur Montag–Freitag.
    """
    planned = cfg["week"][WEEKDAYS[day.weekday()]]
    if (
        workday_on is False
        and cfg.get("holiday_day_type")
        and cfg.get("workday_entity")
        and day.weekday() < 5
    ):
        return cfg["holiday_day_type"], True
    return planned, False


def resolve_day_type(
    cfg: dict[str, Any], day: date, workday_on: bool | None, now: str | None = None
) -> tuple[str, str]:
    """Tagestyp, der gerade gilt, und der Grund dafür.

    Rangfolge: Zeitraum (Urlaub) vor „nur heute“ vor Feiertag vor Wochenplan.
    Grund: "period", "override", "holiday" oder "week". `now` ist 'JJJJ-MM-TTTHH:MM'.
    """
    period = active_period(cfg, now)
    if period:
        return period["day_type"], "period"
    override = cfg.get("override")
    if override and override.get("date") == day.isoformat():
        return override["day_type"], "override"
    planned, holiday = planned_day_type(cfg, day, workday_on)
    return planned, "holiday" if holiday else "week"


def effective_day_type(
    cfg: dict[str, Any], day: date, workday_on: bool | None, now: str | None = None
) -> str:
    """Tagestyp, der heute tatsächlich gilt."""
    return resolve_day_type(cfg, day, workday_on, now)[0]


def block_at(
    points: list[dict[str, Any]], minutes: int
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Aktiver Schaltpunkt und der nächste (oder None) zu einer Uhrzeit."""
    current = points[0]
    following = None
    for point in points:
        if time_to_minutes(point["time"]) <= minutes:
            current = point
        else:
            following = point
            break
    return current, following
