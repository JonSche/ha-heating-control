"""Kern von Heating Control: Speicherung, Tagestyp, Steuerung der Thermostate."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timedelta
import logging
from typing import Any

from homeassistant.components.climate import HVACMode
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import (
    EVENT_HOMEASSISTANT_STARTED,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import CoreState, Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import (
    async_call_later,
    async_track_state_change_event,
    async_track_time_change,
)
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    DOMAIN,
    EXTERNAL_TEMP_REFRESH_MIN,
    RUNTIME_STORAGE_KEY,
    SIGNAL_UPDATED,
    STORAGE_KEY,
    STORAGE_VERSION,
    TRV_ECHO_WINDOW_S,
    TRV_SYNC_DELAY_S,
    VERIFY_DELAY_S,
    VERIFY_RETRIES,
    WALL_ECHO_WINDOW_S,
)
from .model import (
    PERIOD_FORMAT,
    WEEKDAYS,
    ConfigError,
    active_period,
    block_at,
    default_config,
    parse_period_time,
    planned_day_type,
    resolve_day_type,
    room_schedule,
    room_schedule,
    schedule_source,
    time_to_minutes,
    validate_config,
    validate_periods,
)

_LOGGER = logging.getLogger(__name__)

_BAD_STATES = (STATE_UNAVAILABLE, STATE_UNKNOWN, None)


def _as_float(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


class HeatingControlManager:
    """Hält die Konfiguration und setzt die Pläne auf die Thermostate um."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self._runtime_store: Store[dict[str, Any]] = Store(
            hass, STORAGE_VERSION, RUNTIME_STORAGE_KEY
        )
        # Beim Start geladene manuelle Änderungen, werden beim ersten Auswerten übernommen
        self._restored: dict[str, Any] = {}
        self.config: dict[str, Any] = default_config(hass.config.language)
        self._unsubs: list = []
        self._room_unsubs: list = []
        # Laufzeitzustand pro Raum
        self._block: dict[str, tuple] = {}  # aktiver Planblock (Identität)
        self._target: dict[str, float] = {}  # aktueller Sollwert (Plan oder manuell)
        self._manual: dict[str, dict[str, Any]] = {}  # manuelle Änderung bis Blockende
        self._wall_expect: dict[str, tuple[float, datetime]] = {}
        self._ext_sent: dict[str, tuple[float, datetime]] = {}
        self._verify: dict[str, Any] = {}
        # Von uns an ein TRV gesendete Sollwerte (zur Erkennung des Echos)
        self._trv_sent: dict[str, list[tuple[float, datetime]]] = {}
        # Dieselben Werte ohne Verbrauch durch das Echo: daran erkennt die Nachkontrolle
        # einen überholten eigenen Befehl
        self._commands: dict[str, list[tuple[float, datetime]]] = {}
        # Befehle, auf deren Abschluss gerade gewartet wird (Zigbee kann lange brauchen)
        self._inflight: dict[str, list[float]] = {}
        # Jüngster Sendedurchlauf je Raum; ältere brechen ab, statt alte Werte zu senden
        self._runs: dict[str, int] = {}
        self._run_counter = 0
        self._stopped = False
        # Wartende Übertragung eines am TRV gedrehten Sollwerts pro Raum
        self._sync_pending: dict[str, Any] = {}
        # Fenster: Räume im Fenstermodus, gerade laufende Verzögerungen, und Räume, in denen
        # eine manuelle Änderung den Fenstermodus bis zum nächsten Öffnen übersteuert
        self._window_open: set[str] = set()
        self._window_timers: dict[str, Any] = {}
        self._window_ignore: set[str] = set()
        self._trv_detection_checked: datetime | None = None

    # ------------------------------------------------------------------ Start/Stop

    async def async_start(self) -> None:
        stored = await self._store.async_load()
        if stored:
            try:
                self.config = validate_config(stored)
            except ConfigError as err:
                _LOGGER.error("Gespeicherte Heating Control-Konfiguration ungültig (%s), nutze Standard", err)
                self.config = default_config(self.hass.config.language)
        runtime = await self._runtime_store.async_load()
        if isinstance(runtime, dict) and isinstance(runtime.get("rooms"), dict):
            self._restored = runtime["rooms"]
        self._unsubs.append(
            async_track_time_change(self.hass, self._async_tick, second=0)
        )
        self._setup_room_tracking()

        if self.hass.state is CoreState.running:
            await self.async_evaluate(force=True)
        else:

            async def _started(_event: Event) -> None:
                await self.async_evaluate(force=True)

            self._unsubs.append(
                self.hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, _started)
            )

    async def async_stop(self) -> None:
        self._stopped = True
        self._runs.clear()
        for unsub in self._unsubs + self._room_unsubs:
            unsub()
        self._unsubs.clear()
        self._room_unsubs.clear()
        for cancel in (
            list(self._verify.values())
            + list(self._sync_pending.values())
            + list(self._window_timers.values())
        ):
            cancel()
        self._verify.clear()
        self._sync_pending.clear()
        self._window_timers.clear()
        await self._runtime_store.async_save(self._runtime_data())

    # ------------------------------------------------------------------ Abfragen

    def _workday_on(self) -> bool | None:
        entity = self.config.get("workday_entity")
        if not entity:
            return None
        state = self.hass.states.get(entity)
        if state is None or state.state in _BAD_STATES:
            return None
        return state.state == "on"

    def day_type_name(self, day_type_id: str) -> str:
        for item in self.config["day_types"]:
            if item["id"] == day_type_id:
                return item["name"]
        return day_type_id

    def day_type_id(self, name: str) -> str | None:
        for item in self.config["day_types"]:
            if item["name"] == name or item["id"] == name:
                return item["id"]
        return None

    def _now_key(self) -> str:
        """Jetzt als 'JJJJ-MM-TTTHH:MM' in lokaler Zeit (Format der Zeiträume)."""
        return dt_util.now().strftime(PERIOD_FORMAT)

    def today_day_type(self) -> str:
        return self.day_type_and_reason()[0]

    def day_type_and_reason(self) -> tuple[str, str]:
        """Gültiger Tagestyp und warum: period, override, holiday oder week."""
        return resolve_day_type(
            self.config, dt_util.now().date(), self._workday_on(), self._now_key()
        )

    def current_period(self) -> dict[str, str] | None:
        return active_period(self.config, self._now_key())

    def room(self, room_id: str) -> dict[str, Any] | None:
        return next((r for r in self.config["rooms"] if r["id"] == room_id), None)

    def room_temperature(self, room: dict[str, Any]) -> float | None:
        sensor = room.get("temp_sensor")
        if sensor:
            state = self.hass.states.get(sensor)
            if state is None:
                return None
            if sensor.startswith("climate."):
                return _as_float(state.attributes.get("current_temperature"))
            return _as_float(state.state)
        values = []
        for entity_id in room["climate_entities"]:
            state = self.hass.states.get(entity_id)
            if state is not None:
                value = _as_float(state.attributes.get("current_temperature"))
                if value is not None:
                    values.append(value)
        return round(sum(values) / len(values), 1) if values else None

    def room_status(self, room: dict[str, Any]) -> dict[str, Any]:
        now = dt_util.now()
        day_type = self.today_day_type()
        points = room_schedule(room, day_type) or []
        current, following = block_at(points, now.hour * 60 + now.minute) if points else (None, None)
        manual = self._manual.get(room["id"])
        return {
            "day_type": day_type,
            "schedule_from": schedule_source(room, day_type),
            "planned": current["temp"] if current else None,
            "target": self._target.get(room["id"], current["temp"] if current else None),
            "manual": manual["temp"] if manual else None,
            "window_open": room["id"] in self._window_open,
            "block_start": current["time"] if current else None,
            "next_change": following["time"] if following else None,
            "next_temp": following["temp"] if following else None,
            "current_temperature": self.room_temperature(room),
        }

    def status(self) -> dict[str, Any]:
        now = dt_util.now()
        planned, holiday = planned_day_type(self.config, now.date(), self._workday_on())
        today, reason = self.day_type_and_reason()
        return {
            "date": now.date().isoformat(),
            "time": now.strftime("%H:%M"),
            "weekday": WEEKDAYS[now.weekday()],
            "today": today,
            "planned": planned,
            "holiday": holiday,
            "reason": reason,
            "override_active": reason == "override",
            "period": self.current_period(),
            "periods": list(self.config.get("periods") or []),
            "enabled": self.config["enabled"],
            "rooms": {room["id"]: self.room_status(room) for room in self.config["rooms"]},
        }

    # ------------------------------------------------------------------ Änderungen

    async def _async_persist(self) -> None:
        await self._store.async_save(self.config)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def async_save_config(self, raw: dict[str, Any]) -> None:
        """Komplette Konfiguration aus der Karte übernehmen."""
        new = validate_config(raw)
        old_rooms = {r["id"] for r in self.config["rooms"]}
        new_rooms = {r["id"] for r in new["rooms"]}
        old_day_types = [d["id"] for d in self.config["day_types"]]
        was_enabled = self.config["enabled"]
        self.config = new
        await self._store.async_save(self.config)

        ent_reg = er.async_get(self.hass)
        for room_id in old_rooms - new_rooms:
            entity_id = ent_reg.async_get_entity_id(
                "sensor", DOMAIN, f"{self.entry.entry_id}_room_{room_id}"
            )
            if entity_id:
                ent_reg.async_remove(entity_id)
            self._forget_room(room_id)

        if old_rooms != new_rooms or old_day_types != [d["id"] for d in new["day_types"]]:
            # Entitäten neu anlegen (Räume / Auswahllisten haben sich geändert)
            self.hass.config_entries.async_schedule_reload(self.entry.entry_id)
            return
        self._setup_room_tracking()
        await self._async_sync_windows()
        if new["enabled"] and not was_enabled:
            self._manual.clear()
            await self.async_evaluate(force=True)
        else:
            await self.async_evaluate()
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def async_set_today(self, day_type_id: str) -> None:
        if day_type_id not in {d["id"] for d in self.config["day_types"]}:
            raise ConfigError("unknown_day_type", day_type=day_type_id)
        today = dt_util.now().date()
        planned, _ = planned_day_type(self.config, today, self._workday_on())
        self.config["override"] = (
            None if day_type_id == planned else {"date": today.isoformat(), "day_type": day_type_id}
        )
        await self._async_persist()
        await self.async_evaluate()

    async def async_set_period(self, start: str, end: str, day_type_id: str) -> None:
        """Zeitraum (z. B. Urlaub) eintragen: das Profil gilt von Beginn bis Ende."""
        if day_type_id not in {d["id"] for d in self.config["day_types"]}:
            raise ConfigError("unknown_day_type", day_type=day_type_id)
        start = parse_period_time(start, "start")
        end = parse_period_time(end, "end")
        if end <= self._now_key():
            raise ConfigError("end_in_past")
        periods = validate_periods(
            [
                *(self.config.get("periods") or []),
                {"start": start, "end": end, "day_type": day_type_id},
            ],
            {d["id"] for d in self.config["day_types"]},
        )
        self.config["periods"] = periods
        await self._async_persist()
        await self.async_evaluate()

    async def async_clear_period(self, start: str | None = None) -> None:
        """Zeitraum löschen: den mit diesem Beginn, sonst den gerade laufenden."""
        periods = list(self.config.get("periods") or [])
        if start is None:
            target = self.current_period()
            if target is None:
                raise ConfigError("no_running_period")
        else:
            start = parse_period_time(start, "start")
            target = next((p for p in periods if p["start"] == start), None)
            if target is None:
                raise ConfigError("no_period_with_start")
        self.config["periods"] = [p for p in periods if p is not target]
        await self._async_persist()
        await self.async_evaluate()

    async def async_set_week(self, weekday: str, day_type_id: str) -> None:
        if weekday not in WEEKDAYS or day_type_id not in {d["id"] for d in self.config["day_types"]}:
            raise ConfigError("invalid_weekday_or_day_type")
        self.config["week"][weekday] = day_type_id
        await self._async_persist()
        await self.async_evaluate()

    async def async_set_enabled(self, enabled: bool) -> None:
        self.config["enabled"] = enabled
        await self._async_persist()
        if enabled:
            self._manual.clear()
            await self.async_evaluate(force=True)

    async def async_reset_manual(self, room_id: str | None = None) -> None:
        """Manuelle Änderung aufheben, Plan sofort wieder anwenden."""
        for rid in [room_id] if room_id else list(self._manual):
            self._manual.pop(rid, None)
            self._block.pop(rid, None)
            self._cancel_sync(rid)
        await self.async_evaluate()

    def _forget_room(self, room_id: str) -> None:
        self._window_open.discard(room_id)
        self._window_ignore.discard(room_id)
        cancel_window = self._window_timers.pop(room_id, None)
        if cancel_window:
            cancel_window()
        for store in (
            self._block,
            self._target,
            self._manual,
            self._wall_expect,
            self._ext_sent,
            self._runs,
        ):
            store.pop(room_id, None)
        cancel = self._verify.pop(room_id, None)
        if cancel:
            cancel()
        self._cancel_sync(room_id)

    def _cancel_sync(self, room_id: str) -> None:
        cancel = self._sync_pending.pop(room_id, None)
        if cancel:
            cancel()

    # ------------------------------------------------------------------ Laufzeitzustand

    def _runtime_data(self) -> dict[str, Any]:
        rooms = {}
        for room_id, manual in self._manual.items():
            block = self._block.get(room_id)
            if block is not None:
                rooms[room_id] = {"block": list(block), "manual": manual}
        return {"rooms": rooms}

    def _save_runtime(self) -> None:
        """Manuelle Änderungen speichern (verzögert, beim Beenden von HA sofort)."""
        self._runtime_store.async_delay_save(self._runtime_data, 2)

    def _restore_manual(self, room_id: str, identity: tuple) -> dict[str, Any] | None:
        """Vor dem Neustart gedrehten Wert zurückholen, wenn derselbe Planblock noch läuft."""
        saved = self._restored.pop(room_id, None)
        if not isinstance(saved, dict) or saved.get("block") != list(identity):
            return None
        manual = saved.get("manual")
        if not isinstance(manual, dict) or _as_float(manual.get("temp")) is None:
            return None
        return manual

    # ------------------------------------------------------------------ Planlogik

    async def _async_tick(self, now: datetime) -> None:
        override = self.config.get("override")
        if override and override["date"] < dt_util.now().date().isoformat():
            self.config["override"] = None
            await self._store.async_save(self.config)
        # Beendete Zeiträume wegräumen (das Ende gilt als schon vorbei)
        periods = self.config.get("periods") or []
        remaining = [p for p in periods if p["end"] > self._now_key()]
        if len(remaining) != len(periods):
            self.config["periods"] = remaining
            await self._store.async_save(self.config)
            async_dispatcher_send(self.hass, SIGNAL_UPDATED)
        changed = await self.async_evaluate()
        await self._async_refresh_external_temps()
        await self._async_ensure_trv_detection()
        if changed:
            async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def async_evaluate(self, force: bool = False) -> bool:
        """Plan prüfen und bei Blockwechsel anwenden. Gibt True zurück, wenn sich etwas änderte."""
        if not self.config["enabled"]:
            return False
        if force:
            # Offene Fenster vor dem Anwenden des Plans erkennen (z. B. nach einem Neustart)
            await self._async_sync_windows()
            await self._async_ensure_trv_detection(force=True)
        changed = False
        for room_id in [r["id"] for r in self.config["rooms"]]:
            # Das Senden kann lange dauern. Profil, Uhrzeit und Pläne deshalb je Raum neu
            # lesen, sonst bekämen die hinteren Räume einen inzwischen überholten Wert.
            if self._stopped or not self.config["enabled"]:
                break
            room = self.room(room_id)
            if room is None:
                continue
            now = dt_util.now()
            minutes = now.hour * 60 + now.minute
            day_type = self.today_day_type()
            points = room_schedule(room, day_type)
            if not points:
                continue
            current, _ = block_at(points, minutes)
            identity = (now.date().isoformat(), day_type, current["time"], current["temp"])
            if not force and self._block.get(room["id"]) == identity:
                continue
            self._block[room["id"]] = identity
            self._cancel_sync(room["id"])
            manual = self._restore_manual(room["id"], identity)
            if manual is not None:
                # Neustart mitten im Block: der gedrehte Wert gilt weiter
                self._manual[room["id"]] = manual
                await self._async_apply_room(room, float(manual["temp"]), include_wall=True)
            else:
                # Neuer Block: manuelle Änderung endet hier
                self._manual.pop(room["id"], None)
                await self._async_apply_room(room, current["temp"], include_wall=True)
            changed = True
        # Gespeicherte Werte gelten nur für den ersten Durchlauf nach dem Start
        self._restored.clear()
        if changed:
            self._save_runtime()
            async_dispatcher_send(self.hass, SIGNAL_UPDATED)
        return changed

    async def _async_apply_room(
        self,
        room: dict[str, Any],
        temp: float,
        include_wall: bool,
        skip: str | None = None,
    ) -> None:
        room_id = room["id"]
        if room_id in self._window_open:
            return  # Fenster offen: erst beim Schließen wieder senden
        await self._async_send_room(room, temp, include_wall, skip)

    def _begin_run(self, room_id: str) -> int:
        """Neuer Sollwert für den Raum: laufendes Senden und alte Nachkontrolle sind überholt."""
        self._run_counter += 1
        self._runs[room_id] = self._run_counter
        cancel = self._verify.pop(room_id, None)
        if cancel:
            cancel()
        return self._run_counter

    async def _async_send_room(
        self,
        room: dict[str, Any],
        temp: float,
        include_wall: bool = False,
        skip: str | None = None,
    ) -> None:
        """Sollwert an alle Thermostate des Raums senden, bis ein neuerer Sollwert kommt."""
        room_id = room["id"]
        run = self._begin_run(room_id)

        def is_current() -> bool:
            return self._runs.get(room_id) == run

        self._target[room_id] = temp
        before: dict[str, Any] = {}
        for entity_id in room["climate_entities"]:
            if entity_id == skip:
                continue  # an diesem TRV wurde gerade gedreht, nicht dazwischenfunken
            state = self.hass.states.get(entity_id)
            before[entity_id] = state.attributes.get("temperature") if state else None
            await self._async_set_climate(entity_id, temp, is_current)
            if not is_current():
                return
        wall = room.get("wall_thermostat")
        if include_wall and wall:
            self._wall_expect[room_id] = (temp, dt_util.utcnow())
            await self._async_set_climate(wall, temp, is_current)
            if not is_current():
                return
        self._schedule_verify(room_id, before, VERIFY_RETRIES, is_current)

    async def _async_set_climate(
        self, entity_id: str, temp: float, is_current: Callable[[], bool]
    ) -> bool:
        state = self.hass.states.get(entity_id)
        if state is None or state.state in _BAD_STATES:
            _LOGGER.debug("%s nicht erreichbar, Sollwert %.1f später", entity_id, temp)
            return False
        if state.state == HVACMode.OFF:
            # Bewusst ausgeschaltete Thermostate (z. B. im Sommer) nicht anfassen
            return True
        attrs = state.attributes
        step = _as_float(attrs.get("target_temp_step")) or 0.5
        low = _as_float(attrs.get("min_temp")) or 4.0
        high = _as_float(attrs.get("max_temp")) or 35.0
        value = min(max(round(temp / step) * step, low), high)
        value = round(value, 2)
        try:
            if state.state != HVACMode.HEAT and HVACMode.HEAT in (attrs.get("hvac_modes") or []):
                await self.hass.services.async_call(
                    "climate",
                    "set_hvac_mode",
                    {"entity_id": entity_id, "hvac_mode": HVACMode.HEAT},
                    blocking=True,
                )
                if not is_current():
                    return False
            # Ist noch ein anderer Wert unterwegs, sagt der gemeldete Wert nichts aus
            pending = self._inflight.setdefault(entity_id, [])
            if _as_float(attrs.get("temperature")) == value and all(v == value for v in pending):
                return True
            self._note_sent(entity_id, value)
            pending.append(value)
            try:
                await self.hass.services.async_call(
                    "climate",
                    "set_temperature",
                    {"entity_id": entity_id, "temperature": value},
                    blocking=True,
                )
            finally:
                pending.remove(value)
        except (HomeAssistantError, ValueError) as err:
            _LOGGER.warning("Sollwert für %s konnte nicht gesetzt werden: %s", entity_id, err)
            return False
        return True

    def _note_sent(self, entity_id: str, value: float) -> None:
        now = dt_util.utcnow()
        for store in (self._trv_sent, self._commands):
            sent = [
                item
                for item in store.get(entity_id, [])
                if (now - item[1]).total_seconds() < TRV_ECHO_WINDOW_S
            ]
            sent.append((value, now))
            store[entity_id] = sent[-10:]

    def _consume_echo(self, entity_id: str, value: float) -> bool:
        """True, wenn der gemeldete Sollwert ein Echo eines eigenen Befehls ist.

        Ein passender Eintrag wird dabei verbraucht, damit eine spätere echte
        Drehung auf denselben Wert wieder erkannt wird.
        """
        now = dt_util.utcnow()
        sent = self._trv_sent.get(entity_id, [])
        for index, (temp, when) in enumerate(sent):
            if abs(temp - value) < 0.01 and (now - when).total_seconds() < TRV_ECHO_WINDOW_S:
                del sent[index]
                return True
        return False

    def _schedule_verify(
        self,
        room_id: str,
        before: dict[str, Any],
        retries: int,
        is_current: Callable[[], bool],
    ) -> None:
        """Nach einer Pause prüfen, ob die Thermostate den aktuellen Raum-Sollwert haben."""
        if retries <= 0:
            return

        async def _check(_now: datetime) -> None:
            self._verify.pop(room_id, None)
            room = self.room(room_id)
            temp = self._target.get(room_id)
            if room is None or temp is None or not is_current() or not self.config["enabled"]:
                return
            resent = False
            for entity_id in room["climate_entities"]:
                state = self.hass.states.get(entity_id)
                if state is None or state.state == HVACMode.OFF:
                    continue
                current = _as_float(state.attributes.get("temperature"))
                if current is not None and abs(current - temp) < 0.26:
                    continue
                # Nur nachsenden, wenn der Befehl offenbar verloren ging: der Wert steht noch
                # auf dem alten Stand, stammt aus einem überholten eigenen Befehl, oder das
                # Gerät war nicht erreichbar.
                # Eine manuelle Änderung am Thermostat wird nicht überschrieben.
                outdated = [_as_float(before.get(entity_id))]
                outdated += [value for value, _ in self._commands.get(entity_id, [])]
                if state.state in _BAD_STATES or current in outdated:
                    _LOGGER.debug("Sende Sollwert %.1f erneut an %s", temp, entity_id)
                    await self._async_set_climate(entity_id, temp, is_current)
                    if not is_current():
                        return
                    resent = True
            if resent:
                self._schedule_verify(room_id, before, retries - 1, is_current)

        self._verify[room_id] = async_call_later(self.hass, VERIFY_DELAY_S, _check)

    # ------------------------------------------------------------------ Wandthermostat & Sensor

    def _setup_room_tracking(self) -> None:
        for unsub in self._room_unsubs:
            unsub()
        self._room_unsubs.clear()
        walls = {r["wall_thermostat"]: r["id"] for r in self.config["rooms"] if r.get("wall_thermostat")}
        sensors: dict[str, list[str]] = {}
        for room in self.config["rooms"]:
            if room.get("temp_sensor"):
                sensors.setdefault(room["temp_sensor"], []).append(room["id"])
        trvs = [e for r in self.config["rooms"] for e in r["climate_entities"]]
        contacts = [e for r in self.config["rooms"] for e in r.get("window_sensors") or []]
        if contacts:
            self._room_unsubs.append(
                async_track_state_change_event(self.hass, contacts, self._async_window_changed)
            )
        if walls:
            self._room_unsubs.append(
                async_track_state_change_event(self.hass, list(walls), self._async_wall_changed)
            )
        if trvs:
            self._room_unsubs.append(
                async_track_state_change_event(self.hass, trvs, self._async_trv_changed)
            )
        if sensors:
            self._room_unsubs.append(
                async_track_state_change_event(self.hass, list(sensors), self._async_sensor_changed)
            )

    async def _async_wall_changed(self, event: Event) -> None:
        """Sollwert am Wandthermostat gedreht → gilt bis zum nächsten Planblock."""
        if not self.config["enabled"]:
            return
        new_state = event.data.get("new_state")
        old_state = event.data.get("old_state")
        if new_state is None or new_state.state in _BAD_STATES:
            return
        new_temp = _as_float(new_state.attributes.get("temperature"))
        old_temp = _as_float(old_state.attributes.get("temperature")) if old_state else None
        if new_temp is None or new_temp == old_temp:
            return
        room = next(
            (r for r in self.config["rooms"] if r.get("wall_thermostat") == event.data["entity_id"]),
            None,
        )
        if room is None:
            return
        expect = self._wall_expect.get(room["id"])
        if expect and abs(expect[0] - new_temp) < 0.26 and (
            dt_util.utcnow() - expect[1]
        ).total_seconds() < WALL_ECHO_WINDOW_S:
            return  # Echo unseres eigenen Befehls
        if abs(self._target.get(room["id"], -100) - new_temp) < 0.01:
            return
        _LOGGER.debug("Manueller Sollwert %.1f am Wandthermostat in %s", new_temp, room["name"])
        self._cancel_sync(room["id"])
        self._window_override(room["id"])
        self._manual[room["id"]] = {"temp": new_temp, "since": dt_util.utcnow().isoformat()}
        self._save_runtime()
        await self._async_apply_room(room, new_temp, include_wall=False)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def _async_trv_changed(self, event: Event) -> None:
        """Sollwert an einem Heizkörperthermostat gedreht.

        Der Wert gilt bis zum nächsten Planblock und wird nach kurzer Pause an die
        übrigen Thermostate (und ein Wandthermostat) des Raums übertragen. Eigene
        Befehle werden als Echo erkannt, damit keine Rückkopplung entsteht.
        """
        if not self.config["enabled"]:
            return
        entity_id = event.data["entity_id"]
        new_state = event.data.get("new_state")
        old_state = event.data.get("old_state")
        # Nur echte Änderungen eines erreichbaren, eingeschalteten Geräts. Kommt das
        # Gerät gerade wieder online, ist der Wert kein Dreh am Knopf.
        if new_state is None or old_state is None:
            return
        if new_state.state in _BAD_STATES or old_state.state in _BAD_STATES:
            return
        if new_state.state == HVACMode.OFF:
            return
        new_temp = _as_float(new_state.attributes.get("temperature"))
        old_temp = _as_float(old_state.attributes.get("temperature"))
        if new_temp is None or new_temp == old_temp:
            return
        if self._consume_echo(entity_id, new_temp):
            return
        room = next(
            (r for r in self.config["rooms"] if entity_id in r["climate_entities"]), None
        )
        if room is None:
            return
        room_id = room["id"]
        if abs(self._target.get(room_id, -100) - new_temp) < 0.01:
            return  # entspricht schon dem Raum-Sollwert
        _LOGGER.debug(
            "Manueller Sollwert %.1f an %s in %s", new_temp, entity_id, room["name"]
        )
        self._window_override(room_id)
        self._manual[room_id] = {
            "temp": new_temp,
            "since": dt_util.utcnow().isoformat(),
            "source": entity_id,
        }
        self._target[room_id] = new_temp
        self._begin_run(room_id)  # noch laufendes Senden darf die Drehung nicht überschreiben
        self._cancel_sync(room_id)

        async def _sync(_now: datetime) -> None:
            self._sync_pending.pop(room_id, None)
            current_room = self.room(room_id)
            manual = self._manual.get(room_id)
            if (
                current_room is None
                or not self.config["enabled"]
                or not manual
                or manual["temp"] != new_temp
            ):
                return
            await self._async_apply_room(
                current_room, new_temp, include_wall=True, skip=entity_id
            )
            async_dispatcher_send(self.hass, SIGNAL_UPDATED)

        self._sync_pending[room_id] = async_call_later(self.hass, TRV_SYNC_DELAY_S, _sync)
        self._save_runtime()
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    # ------------------------------------------------------------------ Fenster

    def _window_raw_open(self, room: dict[str, Any]) -> bool:
        """True, wenn mindestens ein Fensterkontakt des Raums „offen“ meldet."""
        for entity_id in room.get("window_sensors") or []:
            state = self.hass.states.get(entity_id)
            if state is not None and state.state == "on":
                return True
        return False

    def _window_override(self, room_id: str) -> None:
        """Manuelle Änderung bei offenem Fenster: gilt, bis das Fenster erneut geöffnet wird."""
        if room_id in self._window_open:
            self._window_open.discard(room_id)
            self._window_ignore.add(room_id)

    def _intended_temp(self, room: dict[str, Any]) -> float | None:
        """Sollwert ohne Fenster: manueller Wert, sonst der Plan jetzt."""
        manual = self._manual.get(room["id"])
        if manual and _as_float(manual.get("temp")) is not None:
            return float(manual["temp"])
        points = room_schedule(room, self.today_day_type())
        if not points:
            return None
        now = dt_util.now()
        return block_at(points, now.hour * 60 + now.minute)[0]["temp"]

    async def _async_sync_windows(self) -> None:
        """Fenstermodus je Raum an den aktuellen Kontaktzustand angleichen (ohne Verzögerung)."""
        if not self.config["enabled"]:
            return
        for room in self.config["rooms"]:
            room_id = room["id"]
            raw = self._window_raw_open(room)
            if raw and room_id not in self._window_open and room_id not in self._window_ignore:
                await self._async_set_window(room, True)
            elif not raw:
                self._window_ignore.discard(room_id)
                if room_id in self._window_open:
                    await self._async_set_window(room, False)

    async def _async_window_changed(self, event: Event) -> None:
        """Ein Fensterkontakt hat gewechselt: öffnen erst nach der Verzögerung, schließen sofort."""
        if not self.config["enabled"]:
            return
        entity_id = event.data["entity_id"]
        for room in self.config["rooms"]:
            if entity_id not in (room.get("window_sensors") or []):
                continue
            room_id = room["id"]
            if not self._window_raw_open(room):
                cancel = self._window_timers.pop(room_id, None)
                if cancel:
                    cancel()
                self._window_ignore.discard(room_id)
                if room_id in self._window_open:
                    await self._async_set_window(room, False)
                continue
            if room_id in self._window_open or room_id in self._window_ignore:
                continue
            if room_id in self._window_timers:
                continue

            async def _opened(_now: datetime, room_id: str = room_id) -> None:
                self._window_timers.pop(room_id, None)
                current = self.room(room_id)
                if (
                    current is not None
                    and self.config["enabled"]
                    and room_id not in self._window_ignore
                    and self._window_raw_open(current)
                ):
                    await self._async_set_window(current, True)

            delay = room.get("window_delay")
            if delay is None:
                delay = self.config.get("window_delay", 0)
            if delay <= 0:
                await _opened(dt_util.utcnow(), room_id)
            else:
                self._window_timers[room_id] = async_call_later(self.hass, delay, _opened)

    async def _async_set_window(self, room: dict[str, Any], is_open: bool) -> None:
        room_id = room["id"]
        if is_open:
            self._window_open.add(room_id)
            self._cancel_sync(room_id)
            await self._async_send_room(room, float(self.config["window_temp"]))
        else:
            self._window_open.discard(room_id)
            temp = self._intended_temp(room)
            if temp is not None:
                await self._async_apply_room(room, temp, include_wall=True)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def _async_ensure_trv_detection(self, force: bool = False) -> None:
        """Eigene Fenstererkennung der TRVZB einschalten (Schalter in ZHA), falls gewünscht."""
        if not self.config.get("trv_window_detection") or not self.config["enabled"]:
            return
        now = dt_util.utcnow()
        last = self._trv_detection_checked
        if not force and last and now - last < timedelta(minutes=30):
            return
        self._trv_detection_checked = now
        ent_reg = er.async_get(self.hass)
        for room in self.config["rooms"]:
            for climate_entity in room["climate_entities"]:
                entry = ent_reg.async_get(climate_entity)
                if entry is None or entry.device_id is None:
                    continue
                for other in er.async_entries_for_device(ent_reg, entry.device_id):
                    key = f"{other.entity_id} {other.unique_id} {other.translation_key or ''}".lower()
                    if other.domain != "switch" or not (
                        "open_window" in key or "geoffnetes_fenster" in key
                    ):
                        continue
                    state = self.hass.states.get(other.entity_id)
                    if state is not None and state.state == "off":
                        await self._async_call("switch", "turn_on", other.entity_id)

    async def async_set_manual(self, room_id: str, temp: float) -> None:
        """Manueller Sollwert aus der Karte, gilt bis zum nächsten Planblock."""
        room = self.room(room_id)
        if room is None:
            raise ConfigError("unknown_room")
        temp = round(float(temp) * 2) / 2
        self._cancel_sync(room_id)
        self._window_override(room_id)
        self._manual[room_id] = {"temp": temp, "since": dt_util.utcnow().isoformat()}
        self._save_runtime()
        await self._async_apply_room(room, temp, include_wall=True)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def _async_sensor_changed(self, event: Event) -> None:
        for room in self.config["rooms"]:
            if room.get("temp_sensor") == event.data["entity_id"]:
                await self._async_push_external(room, force=False)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def _async_refresh_external_temps(self) -> None:
        for room in self.config["rooms"]:
            if room.get("temp_sensor") and room.get("external_sensor"):
                sent = self._ext_sent.get(room["id"])
                if sent is None or dt_util.utcnow() - sent[1] > timedelta(
                    minutes=EXTERNAL_TEMP_REFRESH_MIN
                ):
                    await self._async_push_external(room, force=True)

    def _external_targets(self, climate_entity: str) -> tuple[list[str], list[str]]:
        """Findet am Gerät des TRV die Entitäten für den externen Temperatursensor."""
        ent_reg = er.async_get(self.hass)
        entry = ent_reg.async_get(climate_entity)
        if entry is None or entry.device_id is None:
            return [], []
        numbers, selects = [], []
        for other in er.async_entries_for_device(ent_reg, entry.device_id):
            key = f"{other.entity_id} {other.unique_id} {other.original_name or ''}".lower().replace(" ", "_")
            if other.domain == "number" and "external_temperature" in key:
                numbers.append(other.entity_id)
            elif other.domain == "select" and "temperature_sensor" in key:
                selects.append(other.entity_id)
        return numbers, selects

    async def _async_push_external(self, room: dict[str, Any], force: bool) -> None:
        if not self.config["enabled"] or not room.get("external_sensor"):
            return
        temp = self.room_temperature(room)
        if temp is None:
            return
        temp = round(temp, 1)
        last = self._ext_sent.get(room["id"])
        if not force and last and abs(last[0] - temp) < 0.1:
            return
        for climate_entity in room["climate_entities"]:
            numbers, selects = self._external_targets(climate_entity)
            for select_entity in selects:
                state = self.hass.states.get(select_entity)
                if state is None or state.state in _BAD_STATES:
                    continue
                option = next(
                    (o for o in state.attributes.get("options", []) if "extern" in str(o).lower()),
                    None,
                )
                if option and state.state != option:
                    await self._async_call("select", "select_option", select_entity, option=option)
            for number_entity in numbers:
                await self._async_call("number", "set_value", number_entity, value=temp)
        self._ext_sent[room["id"]] = (temp, dt_util.utcnow())

    async def _async_call(self, domain: str, service: str, entity_id: str, **data: Any) -> None:
        try:
            await self.hass.services.async_call(
                domain, service, {"entity_id": entity_id, **data}, blocking=True
            )
        except (HomeAssistantError, ValueError) as err:
            _LOGGER.warning("%s.%s für %s fehlgeschlagen: %s", domain, service, entity_id, err)


def minutes_now() -> int:
    """Minuten seit Mitternacht (lokale Zeit)."""
    now = dt_util.now()
    return now.hour * 60 + now.minute


__all__ = ["HeatingControlManager", "minutes_now", "time_to_minutes"]
