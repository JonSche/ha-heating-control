# Heating Control – Kontext für Claude Code

Repo: https://github.com/JonSche/ha-heating-control, Domain `heating_control`, Karte `custom:heating-control-card`. Home-Assistant-Integration (HACS) für Heizpläne pro Raum mit **Tagestypen** (Büro, Homeoffice, Wochenende, Abwesend, eigene). Code-Kommentare auf Deutsch. Oberfläche zweisprachig Deutsch/Englisch (siehe „Sprachen“ unten); Jonas nutzt Deutsch, das darf sich nicht ändern.

## Hardware des Nutzers

- Home Assistant mit **ZHA**, Koordinator **SONOFF ZBDongle-E** (EFR32MG21, EZSP)
- Heizkörperthermostate **SONOFF TRVZB**
- Bestellt: **Bosch Raumthermostat II (Batterie, BTH-RM, RBSH-RTH0-BAT-ZB-EU)** als Wandthermostat für einen Raum. Koppeln per `zha.permit` mit Installationscode. Noch offen: ob ZHA Sollwert-Änderungen am Drehrad zuverlässig meldet.

## Aufbau

- `custom_components/heating_control/model.py` – reine Logik ohne HA: Validierung, Tagestyp-Auflösung, Schaltpunkte
- `manager.py` – Speicherung (`.storage/heating_control`), Minuten-Tick, Anwenden der Sollwerte, Nachsenden verlorener Befehle, Wandthermostat-Sync, externer Sensor → TRVZB (`number.*external_temperature*`, `select.*temperature_sensor*`)
- `websocket.py` – API für die Karte: `heating_control/get|subscribe|save|set_today|set_manual|reset_manual`
- `select.py` (Tagestyp heute, Wochenplan), `switch.py` (Aktiv), `sensor.py` (Sollwert je Raum)
- `frontend/heating-control-card.js` – Dashboard-Karte mit Lit (ohne Build), wird per `add_extra_js_url` automatisch geladen. Aufgebaut aus HA-Bausteinen, damit sie wie Standard-HA aussieht: mehrere `ha-card` mit Kopfzeile, `ha-selector` (select/text/number/date/time) statt nativer Felder, `ha-switch`/`ha-settings-row`, `ha-md-list`, `ha-alert` (pausiert, Zeitraum, manuell, Fenster), `ha-control-select` (Profil heute, ein Tipp; ab 5 Profilen Dialog), Menü über `ha-dropdown`/`ha-dropdown-item` (Ereignis `wa-select`, Fallback: Icon-Knöpfe), `ha-control-circular-slider` + `ha-outlined-icon-button` (Raumregler wie HA-Thermostat), Farben über `--state-climate-*`, Fehler als Toast (`hass-notification`), Thermostat-Zeile öffnet `hass-more-info`. Dialoge sind ein eigenes `<dialog>` im HA-Stil, bewusst mit `show()` statt `showModal()`, sonst läge die HA-Datumsauswahl dahinter. Leerwert in Auswahllisten ist `NONE` (`__none__`), weil HA `""` als „nicht ausgefüllt“ zeichnet. Zwei Ansichten: Übersicht (Karte „Profile“: Umschalter für heute plus Wochenplan als Matrix Profile × Wochentage, nur Anzeige; Wochenplan und Zeitraum über ⋮-Menü in Dialogen (`week`, `period`, `today` nur ab 5 Profilen); darunter Raumkacheln im Stil der Kachelkarte) und Raumansicht (`_view` = Raum-ID: Regler mit Entprellung `MANUAL_DEBOUNCE_MS`, Thermostate, Heizplan je Profil); ab 820 px Breite zweispaltig (Container-Query). In der UI heißen Tagestypen „Profile“, im Code/Speicher weiter `day_types`. Mit `history: true` (setzt das Panel) steht der Raum als `#raum-id` in der Adresse
- `frontend/heating-control-vendor.js` – gebündeltes Lit 3 + benötigte MDI-Icon-Pfade (esbuild, Anleitung im Kopf der Karte). Karte und Panel laden es mit derselben `?v=`-Kennung; neue Icons dort ergänzen
- `frontend/heating-control-panel.js` – Seitenleisten-Seite `/heizung` (panel_custom, Lit), bettet die Karte ein; registriert in `async_setup_entry`, entfernt in `async_remove_entry` (nicht beim Reload). Eigene Kopfleiste wie HA-Seiten: Menü bzw. Zurück-Pfeil (Raumansicht), Titel, Stift. Setzt `header_settings: true`: Stift → `card.editing = true` (Leiste in Bearbeiten-Farbe, ✕ und „Fertig“); Übersicht zeigt dann allgemeine Einstellungen, Raumansicht die Raum-Einstellungen; die Karte meldet Ansichtswechsel per Event `heating-control-view`. Als normale Dashboard-Karte hat die Karte eine eigene kleine Kopfzeile mit Zurück-Pfeil und Stift
- Registry-Falle (HA 2026.x): HA installiert eine Polyfill für die Element-Registry erst nach dem Laden der Extra-Module. Die Karte registriert sich daher erst nach `whenDefined("home-assistant")`; das Panel ist ein LitElement, damit Eigenschaften, die HA vor dem Registrieren setzt (`hass`, `narrow`, `panel`), nicht verloren gehen (vorher blieb die Seite leer)

## Sprachen

- Backend mit HA-Standardmitteln: `strings.json` (= `translations/en.json`, Englisch ist Quelle) und `translations/de.json`. Entitätsnamen über `translation_key` (Sensor je Raum mit Platzhalter `{room}`; beim Umbenennen wird der gecachte `name` per `delattr` verworfen), Attributnamen unter `state_attributes` (Schlüssel wie `laut_wochenplan` bleiben, sonst brechen Automationen), Fehler unter `exceptions`
- `model.ConfigError(key, **platzhalter)`: Schlüssel aus `exceptions`, `str()` ist Englisch, `.message(sprache)` übersetzt (Texte werden beim Import aus `translations/*.json` geladen, nicht im Event-Loop). Dienste werfen `ServiceValidationError` mit `translation_key`, Websocket-Fehler tragen `translation_key`/`translation_placeholders`; die Karte übersetzt sie per `hass.loadBackendTranslation("exceptions", "heating_control")`
- Neue Fehler: Schlüssel in alle drei JSON-Dateien eintragen (hassfest prüft das Schema)
- Karte/Panel: eigene Tabelle `STRINGS` (de/en) oben in `heating-control-card.js`, `hcLocalize(hass, key, vars)`/`this._t()`; Sprache aus `hass.locale.language` (`de*` → Deutsch, sonst Englisch). Das Panel holt `hcLocalize` per Import aus der Karte
- Seitenleisten-Titel („Heizung“/„Heating“), Gerätemodell und Namen der Standardprofile (neue Installation) nach `hass.config.language`; Profil-IDs bleiben deutsch (`buero`, `abwesend`, …). Tests laufen per Fixture auf Deutsch, `test_english` prüft Englisch

## Verhaltensregeln (bewusst so entschieden)

- Manuelle Änderung (Karte, Wandthermostat oder Drehen am TRV) gilt bis zum **nächsten Planblock**, auch über einen HA-Neustart hinweg (`.storage/heating_control.runtime`, nur wenn danach noch derselbe Planblock läuft)
- Drehen an einem TRV → nach `TRV_SYNC_DELAY_S` (3 s Ruhe) auf alle anderen TRVs (und Wandthermostat) des Raums übertragen; das gedrehte TRV selbst bekommt keinen Befehl. Echo-Erkennung über `_trv_sent` (gesendete Werte je TRV, werden beim Echo verbraucht, Fenster `TRV_ECHO_WINDOW_S`). Meldungen nach `unavailable` oder bei `off` zählen nicht als Drehung
- Andere Zeitplaner (Smart Heating Schedule, Nimbus) dürfen dieselben TRVs nicht steuern, sonst gelten deren Planwechsel als manuelle Drehung
- Thermostat auf `off` wird nicht angefasst; `auto` wird auf `heat` gestellt
- Nachsenden nur, wenn der Wert noch auf dem alten Stand steht (manuelle Änderungen am TRV werden nicht überschrieben)
- Zeiträume (Urlaub, `config["periods"]`, lokale Zeit `JJJJ-MM-TTTHH:MM`, Beginn inklusive, Ende exklusive) überstimmen „Profil heute“ und Feiertag; Rangfolge in `model.resolve_day_type`: Zeitraum › heute › Feiertag › Wochenplan. Beendete Zeiträume räumt der Minuten-Tick weg. Dienste `set_period`/`clear_period`, `binary_sensor.heating_control_urlaub`
- Fenster: Räume mit `window_sensors` (binary_sensor) gehen nach `window_delay` s offen auf `window_temp` (Standard 7 °C, 60 s); Schließen stellt sofort den manuellen Wert oder den aktuellen Plan wieder her. Bei offenem Fenster sendet `_async_apply_room` nichts (`_window_open`); eine manuelle Änderung (Karte, Wandthermostat, Drehen am TRV) übersteuert das Fenster bis zum erneuten Öffnen (`_window_ignore`). Offenes Fenster beim Start gilt ohne Verzögerung. `trv_window_detection` schaltet nur den ZHA-Schalter `*open_window*` der TRVZB ein (alle 30 min geprüft), die Erkennung selbst läuft im TRV
- Feiertag (Workday-Sensor aus) ersetzt den Tagestyp nur Mo–Fr
- „wie Profil X“: Raum-Feld `same_as` (Profil → Profil), aufgelöst über `model.room_schedule`. Der eigene Plan des Profils bleibt gespeichert; Verweise auf gelöschte Profile fallen still weg, Kreise werden abgelehnt
- Räume hinzufügen/entfernen oder Tagestypen ändern → Config-Entry wird neu geladen

## Entwickeln und testen

```bash
python3 -m venv venv && ./venv/bin/pip install -r requirements_test.txt
./venv/bin/python -m pytest
```

Tests nutzen simulierte Thermostate (`tests/conftest.py`). GitHub Actions (`.github/workflows/tests.yml`) führt sie bei jedem PR und Push auf main aus; `validate.yml` prüft mit hassfest und der HACS-Action (manifest.json: `domain`, `name`, Rest alphabetisch). Symbol der Integration liegt in `brand/icon.png` (+`@2x`, ab HA 2026.3). Neue Version: `version` im Manifest erhöhen, danach GitHub-Release `vX.Y.Z`. Lizenz MIT. Die Oberfläche wurde in einem echten HA 2026.2 (pip-Installation mit `demo:`-Thermostaten, Playwright-Screenshots) geprüft.

## Offene Ideen

- Unterstützung für einen Zigbee-Drehknopf (Moes/Tuya ERS-10TZBVK-AA) als günstige Alternative zum Wandthermostat
- Praxistest mit echten TRVZB und dem Bosch-Raumthermostat
