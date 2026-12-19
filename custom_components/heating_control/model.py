"""Reine Plan-Logik von Heating Control, ohne Abhängigkeit zu Home Assistant."""

from __future__ import annotations

import copy
import json
import re
from datetime import date, datetime
from pathlib import Path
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

# Namen der Standardprofile für andere Sprachen (die IDs bleiben gleich)
DEFAULT_DAY_TYPE_NAMES = {
    "en": {"buero": "Office", "homeoffice": "Home office", "wochenende": "Weekend", "abwesend": "Away"},
}

# Profil, das ein Zeitraum ohne Angabe bekommt
AWAY_DAY_TYPE = "abwesend"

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


TRANSLATIONS_DIR = Path(__file__).parent / "translations"


def _load_exception_texts() -> dict[str, dict[str, str]]:
    """Fehlertexte (Abschnitt „exceptions“) aus translations/*.json.

    Wird beim Import geladen (HA importiert im Hintergrund), damit später im Event-Loop
    keine Datei gelesen werden muss.
    """
    texts: dict[str, dict[str, str]] = {}
    for path in TRANSLATIONS_DIR.glob("*.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            texts[path.stem] = {k: v["message"] for k, v in data.get("exceptions", {}).items()}
        except (OSError, ValueError, AttributeError, KeyError, TypeError):
            continue
    return texts


EXCEPTION_TEXTS = _load_exception_texts()


def base_language(language: str | None) -> str:
    """'de-AT' → 'de'; Sprachen ohne Übersetzung fallen auf Englisch zurück."""
    lang = (language or "en").split("-")[0].split("_")[0].lower()
    return lang if lang in EXCEPTION_TEXTS else "en"


def exception_message(key: str, placeholders: dict[str, str], language: str = "en") -> str:
    """Fehlertext in der Sprache, sonst Englisch, sonst der Schlüssel selbst."""
    text = (
        EXCEPTION_TEXTS.get(base_language(language), {}).get(key)
        or EXCEPTION_TEXTS.get("en", {}).get(key)
        or key
    )
    try:
        return text.format(**placeholders)
    except (KeyError, IndexError, ValueError):
        return text


class ConfigError(ValueError):
    """Ungültige Konfiguration.

    Trägt einen Übersetzungsschlüssel (strings.json → exceptions) und Platzhalter, damit
    Dienste und Karte die Meldung in der Sprache des Nutzers zeigen. str() ist Englisch.
    """

    def __init__(self, key: str, **placeholders: Any) -> None:
        self.key = key
        self.placeholders = {k: str(v) for k, v in placeholders.items()}
        super().__init__(exception_message(key, self.placeholders))

    def message(self, language: str | None) -> str:
        return exception_message(self.key, self.placeholders, language or "en")


PERIOD_FORMAT = "%Y-%m-%dT%H:%M"


def parse_period_time(value: Any, which: str = "start") -> str:
    """Normalisiert 'JJJJ-MM-TTTHH:MM' (lokale Zeit) und prüft es. `which`: start oder end."""
    if not isinstance(value, str):
        raise ConfigError(f"{which}_missing")
    try:
        return datetime.strptime(value[:16], PERIOD_FORMAT).strftime(PERIOD_FORMAT)
    except ValueError as err:
        raise ConfigError(f"{which}_invalid") from err


def validate_periods(raw: Any, day_type_ids: set[str]) -> list[dict[str, str]]:
    """Prüft Zeiträume (Urlaub u. a.). Zeiträume mit unbekanntem Profil entfallen still."""
    if raw in (None, ""):
        return []
    if not isinstance(raw, list) or len(raw) > MAX_PERIODS:
        raise ConfigError("too_many_periods", max=MAX_PERIODS)
    periods = []
    for item in raw:
        if not isinstance(item, dict):
            raise ConfigError("invalid_period")
        start = parse_period_time(item.get("start"), "start")
        end = parse_period_time(item.get("end"), "end")
        if end <= start:
            raise ConfigError("end_before_start")
        if item.get("day_type") not in day_type_ids:
            continue
        periods.append({"start": start, "end": end, "day_type": item["day_type"]})
    periods.sort(key=lambda p: p["start"])
    for before, after in zip(periods, periods[1:]):
        if after["start"] < before["end"]:
            raise ConfigError("periods_overlap")
    return periods


def active_period(cfg: dict[str, Any], now: str | None) -> dict[str, str] | None:
    """Zeitraum, der zu `now` ('JJJJ-MM-TTTHH:MM', lokal) läuft."""
    if now is None:
        return None
    for period in cfg.get("periods") or []:
        if period["start"] <= now < period["end"]:
            return period
    return None


def default_day_types(language: str | None = None) -> list[dict[str, str]]:
    """Standardprofile; Namen auf Deutsch oder in der Sprache von HA (sonst Englisch)."""
    lang = (language or "de").split("-")[0].lower()
    if lang == "de":
        return copy.deepcopy(DEFAULT_DAY_TYPES)
    names = DEFAULT_DAY_TYPE_NAMES.get(lang, DEFAULT_DAY_TYPE_NAMES["en"])
    return [{"id": d["id"], "name": names[d["id"]]} for d in DEFAULT_DAY_TYPES]


def default_config(language: str | None = None) -> dict[str, Any]:
    """Startkonfiguration ohne Räume. Ohne Sprache mit deutschen Profilnamen."""
    return {
        "version": 1,
        "enabled": True,
        "day_types": default_day_types(language),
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
        raise ConfigError("invalid_time", value=repr(value))
    return int(match.group(1)) * 60 + int(match.group(2))


def _check_id(value: Any, what: str) -> str:
    """`what`: day_type oder room (Teil des Fehlerschlüssels)."""
    if not isinstance(value, str) or not _ID_RE.match(value):
        raise ConfigError(f"{what}_id_invalid", value=repr(value))
    return value


def _check_name(value: Any, what: str) -> str:
    if not isinstance(value, str):
        raise ConfigError(f"{what}_name_missing")
    value = value.strip()
    if not 1 <= len(value) <= 40:
        raise ConfigError(f"{what}_name_length")
    return value


def _check_points(raw: Any, where: str) -> list[dict[str, Any]]:
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_POINTS:
        raise ConfigError("points_count", where=where, max=MAX_POINTS)
    points: list[dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            raise ConfigError("invalid_point", where=where)
        minutes = time_to_minutes(str(item.get("time", "")))
        try:
            temp = round(float(item.get("temp")) * 2) / 2
        except (TypeError, ValueError) as err:
            raise ConfigError("invalid_temperature", where=where) from err
        if not MIN_TEMP <= temp <= MAX_TEMP:
            raise ConfigError(
                "temperature_range", where=where, min=f"{MIN_TEMP:g}", max=f"{MAX_TEMP:g}"
            )
        points.append({"time": f"{minutes // 60:02d}:{minutes % 60:02d}", "temp": temp})
    points.sort(key=lambda p: p["time"])
    times = [p["time"] for p in points]
    if len(set(times)) != len(times):
        raise ConfigError("duplicate_time", where=where)
    if times[0] != "00:00":
        raise ConfigError("first_point_midnight", where=where)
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
        raise ConfigError("invalid_same_as", room=name)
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
                raise ConfigError("same_as_loop", room=name)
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
        raise ConfigError("config_not_object")

    day_types_raw = raw.get("day_types")
    if not isinstance(day_types_raw, list) or not 1 <= len(day_types_raw) <= MAX_DAY_TYPES:
        raise ConfigError("day_types_count", max=MAX_DAY_TYPES)
    day_types = []
    for item in day_types_raw:
        if not isinstance(item, dict):
            raise ConfigError("invalid_day_type")
        day_types.append(
            {
                "id": _check_id(item.get("id"), "day_type"),
                "name": _check_name(item.get("name"), "day_type"),
            }
        )
    ids = [d["id"] for d in day_types]
    if len(set(ids)) != len(ids):
        raise ConfigError("day_type_ids_unique")
    names = [d["name"].casefold() for d in day_types]
    if len(set(names)) != len(names):
        raise ConfigError("day_type_names_unique")
    id_set = set(ids)

    week_raw = raw.get("week")
    if not isinstance(week_raw, dict):
        raise ConfigError("week_missing")
    week = {}
    for day in WEEKDAYS:
        value = week_raw.get(day)
        if value not in id_set:
            raise ConfigError("week_unknown_day_type", weekday=day)
        week[day] = value

    holiday = raw.get("holiday_day_type")
    if holiday is not None and holiday not in id_set:
        raise ConfigError("holiday_unknown_day_type")

    workday = raw.get("workday_entity")
    if workday in ("", None):
        workday = None
    elif not isinstance(workday, str) or not workday.startswith("binary_sensor."):
        raise ConfigError("workday_not_binary_sensor")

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
        raise ConfigError("window_temp_not_number") from err
    if not MIN_TEMP <= window_temp <= MAX_TEMP:
        raise ConfigError("window_temp_range", min=f"{MIN_TEMP:g}", max=f"{MAX_TEMP:g}")
    try:
        window_delay = int(raw.get("window_delay", DEFAULT_WINDOW_DELAY))
    except (TypeError, ValueError) as err:
        raise ConfigError("window_delay_not_number") from err
    if not 0 <= window_delay <= MAX_WINDOW_DELAY:
        raise ConfigError("window_delay_range", max=MAX_WINDOW_DELAY)

    rooms_raw = raw.get("rooms", [])
    if not isinstance(rooms_raw, list) or len(rooms_raw) > MAX_ROOMS:
        raise ConfigError("too_many_rooms", max=MAX_ROOMS)
    rooms = []
    room_ids: set[str] = set()
    for item in rooms_raw:
        if not isinstance(item, dict):
            raise ConfigError("invalid_room")
        room_id = _check_id(item.get("id"), "room")
        if room_id in room_ids:
            raise ConfigError("room_ids_unique")
        room_ids.add(room_id)
        name = _check_name(item.get("name"), "room")
        entities = item.get("climate_entities", [])
        if not isinstance(entities, list) or not all(
            isinstance(e, str) and e.startswith("climate.") for e in entities
        ):
            raise ConfigError("room_climate_only", room=name)
        schedules_raw = item.get("schedules", {})
        if not isinstance(schedules_raw, dict):
            raise ConfigError("room_invalid_schedules", room=name)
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
            raise ConfigError("room_temp_sensor_domain", room=name)
        window_sensors = item.get("window_sensors") or []
        if (
            not isinstance(window_sensors, list)
            or len(window_sensors) > MAX_WINDOW_SENSORS
            or not all(
                isinstance(e, str) and e.startswith("binary_sensor.") for e in window_sensors
            )
        ):
            raise ConfigError("room_window_sensors_domain", room=name)
        # Eigene Fenster-Verzögerung des Raums; None = allgemeine Einstellung
        room_delay = item.get("window_delay")
        if room_delay is not None and room_delay != "":
            try:
                room_delay = int(room_delay)
            except (TypeError, ValueError) as err:
                raise ConfigError("room_window_delay_range", room=name, max=MAX_WINDOW_DELAY) from err
            if not 0 <= room_delay <= MAX_WINDOW_DELAY:
                raise ConfigError("room_window_delay_range", room=name, max=MAX_WINDOW_DELAY)
        else:
            room_delay = None
        wall = item.get("wall_thermostat") or None
        if wall is not None and (not isinstance(wall, str) or not wall.startswith("climate.")):
            raise ConfigError("room_wall_thermostat_domain", room=name)
        if wall is not None and wall in entities:
            raise ConfigError("room_wall_thermostat_is_trv", room=name)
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
                "window_delay": room_delay,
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
