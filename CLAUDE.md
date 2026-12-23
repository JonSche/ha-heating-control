# Heating Control – notes for AI coding assistants

Repo: https://github.com/JonSche/ha-heating-control, domain `heating_control`, card `custom:heating-control-card`. Home Assistant custom integration (HACS / Marketplace) for per-room heating schedules with **day types** (office, home office, weekend, away, custom). Code comments are written in German; keep that style. The UI is bilingual German/English (see "Languages"); existing German texts must not change.

## Target hardware

- Radiator thermostats as `climate` entities. Developed and tested with **SONOFF TRVZB** via ZHA; the optional features "external room sensor" and "thermostat window detection" are specific to the TRVZB, the schedule itself works with any thermostat.
- Optional wall thermostat per room (any `climate` entity) and window contacts (`binary_sensor`).

## Structure

- `custom_components/heating_control/model.py` – pure logic without HA: validation, day type resolution, switch points
- `manager.py` – storage (`.storage/heating_control`), minute tick, applying set points, resending lost commands, wall thermostat sync, external sensor → TRVZB (`number.*external_temperature*`, `select.*temperature_sensor*`)
- `websocket.py` – API for the card: `heating_control/get|subscribe|save|set_today|set_manual|reset_manual|set_period|clear_period|history`. `history` (`room_history.py`) reads the recorder: statistics of the room temperature and target sensors (5minute/hour/day by range), heating/window intervals from state history only for 24 h and 7 days. `save` (rooms, thermostats, schedules, week plan, settings) requires admin; the everyday commands are open to all users
- `select.py` (day type today, week plan), `switch.py` (active), `sensor.py` (set point and measured room temperature per room; the latter has `state_class: measurement` so the recorder keeps long-term statistics for the history), `binary_sensor.py` (vacation period running, room heating from `hvac_action`). Per-room measurement entities follow their source entities themselves (`RoomEntityMixin` in `entity.py`)
- `frontend/heating-control-card.js` – dashboard card built with Lit (no build step), loaded automatically via `add_extra_js_url`. Built from HA components so it looks like stock HA: several `ha-card`s with headers, `ha-selector` (select/text/number/date/time) instead of native inputs, `ha-switch`/`ha-settings-row`, lists via the card's own `_row()` (HA 2026.12 removed `ha-md-list`; do not use HA-internal list elements again), settings fields via `_fieldRow()`, `ha-alert` (paused, period, manual, window), window contact state as icon on the room tile and card "Window" in the room view (`_roomWindow`/`_contact`, contacts are part of `_stateSignature`), `ha-control-select` (profile today, one tap; dialog from 5 profiles on), menu via `ha-dropdown`/`ha-dropdown-item` (event `wa-select`, fallback: icon buttons), `ha-control-circular-slider` + `ha-outlined-icon-button` (room dial like the HA thermostat), colours via `--state-climate-*`, errors as toast (`hass-notification`), thermostat row opens `hass-more-info`. Dialogs are a custom `<dialog>` in HA style, deliberately opened with `show()` instead of `showModal()`, otherwise the HA date picker would end up behind it. Empty value in select lists is `NONE` (`__none__`) because HA renders `""` as "not filled in". Two views: overview (card "Profiles": switcher for today plus week plan as a profiles × weekdays matrix, display only; week plan and period via the ⋮ menu in dialogs (`week`, `period`, `today` only from 5 profiles on); below that room tiles in tile-card style) and room view (`_view` = room id: dial with debounce `MANUAL_DEBOUNCE_MS`, thermostats, schedule per profile); two columns from 820 px width (container query). In the UI day types are called "profiles", in code and storage they stay `day_types`. With `history: true` (set by the panel) the room is kept as `#room-id` in the URL. Non-admins (`hass.user.is_admin` false) get no pencil, no week plan editing and a read-only schedule
- `frontend/heating-control-vendor.js` – bundled Lit 3 + the required MDI icon paths (esbuild, instructions in the card's header comment). Card and panel load it with the same `?v=` key; add new icons there
- `frontend/heating-control-panel.js` – sidebar page `/heizung` (panel_custom, Lit), embeds the card; registered in `async_setup_entry`, removed in `async_remove_entry` (not on reload). Own top bar like HA pages: menu or back arrow (room view), title, pencil. Sets `header_settings: true`: pencil → `card.editing = true` (bar in edit colour, ✕ and "Done"); the overview then shows the general settings, the room view the room settings; the card reports view changes via the `heating-control-view` event. As a normal dashboard card it has its own small header with back arrow and pencil
- `frontend/heating-control-history.js` – tab "History" of the panel (`#_verlauf` in the URL, loaded lazily by the panel, tabs hidden in room view and edit mode): own SVG chart (no HA chart internals), range via `ha-control-select`, room via `ha-selector`, summary card. Strings live in the card's `STRINGS` (`hist_*`, `tab_*`)
- Registry pitfall (HA 2026.x): HA installs a polyfill for the element registry only after loading extra modules. The card therefore registers itself only after `whenDefined("home-assistant")`; the panel is a LitElement so that properties HA sets before registration (`hass`, `narrow`, `panel`) are not lost (otherwise the page stayed blank)

## Languages

- Backend with HA standard means: `strings.json` (= `translations/en.json`, English is the source) and `translations/de.json`. Entity names via `translation_key` (sensor per room with placeholder `{room}`; on rename the cached `name` is dropped via `delattr`), attribute names under `state_attributes` (keys such as `laut_wochenplan` stay unchanged, otherwise automations break), errors under `exceptions`
- `model.ConfigError(key, **placeholders)`: key from `exceptions`, `str()` is English, `.message(language)` translates (texts are loaded from `translations/*.json` at import time, not in the event loop). Services raise `ServiceValidationError` with `translation_key`, websocket errors carry `translation_key`/`translation_placeholders`; the card translates them via `hass.loadBackendTranslation("exceptions", "heating_control")`
- New errors: add the key to all three JSON files (hassfest checks the schema)
- Card/panel: own table `STRINGS` (de/en) at the top of `heating-control-card.js`, `hcLocalize(hass, key, vars)`/`this._t()`; language from `hass.locale.language` (`de*` → German, otherwise English). The panel imports `hcLocalize` from the card
- Sidebar title ("Heizung"/"Heating"), device model and names of the default profiles (new installation) follow `hass.config.language`; profile IDs stay German (`buero`, `abwesend`, …). Tests run in German via a fixture, `test_english` checks English

## Behaviour rules (deliberate decisions)

- A manual change (card, wall thermostat or turning the TRV) lasts until the **next schedule block**, also across an HA restart (`.storage/heating_control.runtime`, only if the same block is still running afterwards)
- Turning one TRV → after `TRV_SYNC_DELAY_S` (3 s of quiet) copied to all other TRVs (and the wall thermostat) of the room; the turned TRV itself gets no command. Echo detection via `_trv_sent` (values sent per TRV, consumed on echo, window `TRV_ECHO_WINDOW_S`). Reports after `unavailable` or while `off` do not count as a turn
- Other schedulers must not control the same TRVs, otherwise their schedule changes count as manual turns
- A thermostat set to `off` is left alone; `auto` is switched to `heat`
- Every new set point for a room (`_begin_run`) supersedes a send still running and its pending check: Zigbee calls can block for many seconds, so an older run stops after its current call instead of sending outdated values. `async_evaluate` re-reads profile, time and schedules for every room
- Resend (check against the current room set point) only if the value is still at the old state or comes from one of our own superseded commands (manual changes on the TRV are not overwritten)
- Periods (vacation, `config["periods"]`, local time `YYYY-MM-DDTHH:MM`, start inclusive, end exclusive) override "profile today" and holidays; precedence in `model.resolve_day_type`: period › today › holiday › week plan. The minute tick removes finished periods. Services `set_period`/`clear_period`, binary sensor for vacation
- Windows: rooms with `window_sensors` (binary_sensor) go to `window_temp` after `window_delay` s open (default 7 °C, 60 s; a room's own `window_delay` overrides the general one, `None` = general); closing immediately restores the manual value or the current plan. While a window is open `_async_apply_room` sends nothing (`_window_open`); a manual change (card, wall thermostat, turning the TRV) overrides the window until it is opened again (`_window_ignore`). A window open at startup counts without delay. `trv_window_detection` only switches on the ZHA switch `*open_window*` of the TRVZB (checked every 30 min); detection itself runs in the TRV
- Holiday (Workday sensor off) replaces the day type only Mon–Fri
- "same as profile X": room field `same_as` (profile → profile), resolved via `model.room_schedule`. The profile's own plan stays stored; references to deleted profiles are dropped silently, cycles are rejected
- Adding/removing rooms or changing day types → the config entry is reloaded

## Develop and test

```bash
python3 -m venv venv && ./venv/bin/pip install -r requirements_test.txt
./venv/bin/python -m pytest
```

Tests use simulated thermostats (`tests/conftest.py`). GitHub Actions (`.github/workflows/tests.yml`) runs them on every PR and push to main; `validate.yml` checks with hassfest and the HACS action (manifest.json: `domain`, `name`, rest alphabetical; `categories` set). Integration icon in `brand/icon.png` (+`@2x`, from HA 2026.3). Minimum HA version is `homeassistant` in `hacs.json` (tests run against the HA version pinned by `pytest-homeassistant-custom-component`). New version: bump `version` in the manifest, then create a GitHub release `vX.Y.Z` matching it. License MIT.

## Open ideas

- Support for a cheap Zigbee rotary knob as an alternative to a wall thermostat
