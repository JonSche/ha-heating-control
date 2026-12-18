# Heating Control (ha-heating-control)

[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5.svg)](https://hacs.xyz/docs/faq/custom_repositories/)
[![Tests](https://github.com/JonSche/ha-heating-control/actions/workflows/tests.yml/badge.svg)](https://github.com/JonSche/ha-heating-control/actions/workflows/tests.yml)
[![Validate](https://github.com/JonSche/ha-heating-control/actions/workflows/validate.yml/badge.svg)](https://github.com/JonSche/ha-heating-control/actions/workflows/validate.yml)
[![Lizenz: MIT](https://img.shields.io/badge/Lizenz-MIT-green.svg)](LICENSE)

Heizpläne pro Raum mit **Profilen** (Tagestypen) für Home Assistant. Ein Montag im Homeoffice heizt anders als ein Montag im Büro. Alles wird auf einer eigenen Seite **Heizung** in der Seitenleiste bedient.

> **English:** Heating Control is a Home Assistant custom integration for per-room heating schedules with day profiles (office, home office, weekend, away, custom). It adds a sidebar page with room tiles, a weekly profile plan, vacation periods, window handling and syncing of several radiator thermostats per room. The user interface is available in **English and German** and follows the language of your Home Assistant user profile (other languages fall back to English). Install it via HACS as a custom repository (see below); in English the sidebar entry is called **Heating** and the entities are e.g. `select.heating_control_profile_today` and `sensor.heating_control_<room>_target_temperature`.

## Voraussetzungen

- Home Assistant 2026.2 oder neuer (das Symbol der Integration erscheint ab 2026.3)
- Heizkörperthermostate als `climate`-Entitäten, z. B. SONOFF TRVZB über ZHA. Die Zusatzfunktionen „externer Raumsensor“ und „Fenstererkennung im Thermostat“ sind auf SONOFF TRVZB zugeschnitten, der Heizplan selbst funktioniert mit jedem Thermostat
- Oberfläche auf Deutsch oder Englisch, siehe [Sprachen](#sprachen)

## Funktionen

- **Tagestypen** (Büro, Homeoffice, Wochenende, Abwesend, eigene ergänzbar)
- **Wochenplan**: Standard-Tagestyp je Wochentag
- **Heute umschalten**: z. B. spontanes Homeoffice; ab dem nächsten Tag gilt wieder der Wochenplan
- **Feiertage**: mit der Integration *Workday* gelten Feiertage (Mo–Fr) automatisch als „Wochenende“
- **Zeitplan pro Raum und Tagestyp** mit Zeitleiste, bis zu 24 Schaltpunkte am Tag
- **„wie Profil X“**: Ein Raum kann für ein Profil den Plan eines anderen Profils nutzen, z. B. am Homeoffice-Tag den Büro-Plan. Einstellbar in der Raumansicht unter „Heizplan“; so musst du nur die Räume anpassen, die sich unterscheiden.
- **Manuell ändern** (Karte, Wandthermostat oder Drehen am Heizkörperthermostat): gilt bis zum nächsten Zeitblock, danach übernimmt wieder der Plan
- **Mehrere Heizkörperthermostate pro Raum**: Wird an einem Thermostat der Sollwert gedreht, übernimmt Heating Control den Wert nach ein paar Sekunden für alle anderen Thermostate des Raums (gilt bis zum nächsten Zeitblock). Eigene Befehle werden als Echo erkannt, es entsteht keine Rückkopplung
- **Wandthermostat** pro Raum: Planwerte werden aufs Wandthermostat gespiegelt, am Wandthermostat gedrehte Sollwerte gehen an die Heizkörperthermostate
- **Externer Raumsensor** für SONOFF TRVZB: die Raumtemperatur wird an das Thermostat übertragen (bei Änderung, spätestens alle 30 Minuten)
- **Zuverlässig mit Zigbee**: verlorene Befehle werden bis zu dreimal nachgesendet, ohne manuelle Änderungen am Thermostat zu überschreiben

## Installation

### Über HACS (empfohlen)

[![In HACS öffnen](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=JonSche&repository=ha-heating-control&category=integration)

1. HACS → ⋮ → **Benutzerdefinierte Repositories** → `https://github.com/JonSche/ha-heating-control`, Typ **Integration** (oder den Knopf oben nutzen)
2. „Heating Control“ herunterladen, Home Assistant neu starten
3. **Einstellungen → Geräte & Dienste → Integration hinzufügen → Heating Control**, danach ist die Seite **Heizung** in der Seitenleiste da

### Manuell

Den Ordner `custom_components/heating_control` nach `config/custom_components/heating_control` kopieren, neu starten, dann wie oben Schritt 3.

## Seite „Heizung“ in der Seitenleiste

Nach dem Hinzufügen der Integration erscheint in der Seitenleiste automatisch der Eintrag **Heizung** (`/heizung`). Dort ist die komplette Bedienung zu finden, ein eigenes Dashboard ist nicht nötig. Wird die Integration gelöscht, verschwindet auch der Eintrag.

- **Übersicht**: oben das **Profil heute** (Büro, Homeoffice, …), darunter eine Kachel je Raum mit Ist- und Solltemperatur. Eine Flamme zeigt, dass gerade geheizt wird, ein rotes Ausrufezeichen ein nicht erreichbares Thermostat. Ein gestrichelter Sollwert ist eine manuelle Änderung.
- **Raumansicht** (Kachel antippen, Adresse `/heizung#<raum>`): Solltemperatur mit −/+ wärmer oder kälter stellen (gilt bis zum nächsten Zeitblock), Zustand der einzelnen Thermostate, und **Heizplan je Profil**. Die Zurück-Taste des Browsers bzw. der App führt zur Übersicht.
- **Verlauf** (Tab unter der Kopfleiste, Adresse `/heizung#_verlauf`): gemessene Raumtemperatur gegen den Sollwert für 24 Stunden, 7 Tage, 30 Tage oder ein Jahr, mit Pfeilen zurückblättern. Bei 24 h und 7 Tagen zeigen Balken darunter, wann geheizt wurde und wann ein Fenster offen war. Darunter eine Auswertung: Durchschnitt, Tiefst- und Höchstwert, Anteil der Zeit unter dem Sollwert und Heizdauer. Die Daten kommen aus dem Recorder von Home Assistant (Langzeitstatistik der Sensoren Raumtemperatur und Sollwert), Heating Control speichert selbst nichts.
- **Einstellungen** wie bei HA-Dashboards über den **Stift** oben rechts in der Kopfleiste: in der Übersicht Räume, Profile und Feiertage, in der Raumansicht die Einstellungen dieses Raums (Thermostate, Wandthermostat, Sensor). **Fertig** oder ✕ beendet das Bearbeiten.
- **Berechtigungen**: Die Seite steht allen Benutzern offen. Profil heute, Raumtemperatur und Zeiträume darf jeder ändern; Einstellungen, Heizpläne und Wochenplan nur **Administratoren**. Andere Benutzer sehen die Heizpläne nur zur Ansicht und keinen Stift.

## Karte einrichten (optional)

Wer die Heizung zusätzlich in einem eigenen Dashboard haben möchte: Die Karte wird von der Integration automatisch geladen. Dashboard bearbeiten → Karte hinzufügen → **Heating Control** oder per YAML:

```yaml
type: custom:heating-control-card
```

Optional nur einzelne Bereiche anzeigen:

```yaml
type: custom:heating-control-card
title: Heizung
sections: [today, rooms]   # today, rooms, week, settings
```

Falls die Karte nach dem Update nicht erscheint: Browser-Cache leeren bzw. App neu laden.

## Erste Schritte

1. Auf der Seite **Heizung** oben rechts auf den **Stift** tippen (in einer Dashboard-Karte: Stift in der Kopfzeile der Karte) → Raum anlegen → die Heizkörperthermostate ankreuzen
2. Optional Wandthermostat und Raumtemperatur-Sensor wählen
3. Raum-Kachel antippen → unter „Heizplan je Profil“ für jedes Profil den Zeitplan anpassen (Änderungen werden automatisch gespeichert)
4. Wochenplan festlegen, optional Workday-Sensor für Feiertage wählen

## Verhalten im Detail

| Situation | Verhalten |
|---|---|
| Neuer Zeitblock beginnt | Sollwert wird an alle Thermostate des Raums gesendet, eine manuelle Änderung endet |
| Thermostat steht auf **Aus** | wird nicht angefasst (z. B. im Sommer) |
| Thermostat steht auf **Auto** (eigener Gerätezeitplan) | wird auf **Heizen** umgestellt, damit sich die Pläne nicht in die Quere kommen |
| Sollwert direkt am Heizkörperthermostat gedreht | bleibt bis zum nächsten Zeitblock |
| Thermostat nicht erreichbar | Sollwert wird bis zu dreimal im Abstand von 90 Sekunden nachgesendet, sonst beim nächsten Blockwechsel |
| Zeitraum (Urlaub) läuft | Das gewählte Profil (Standard „Abwesend“) gilt in allen Räumen von Beginn bis Ende und überstimmt „Profil heute“ und Feiertage; ab dem Ende gilt wieder der normale Plan |
| Fensterkontakt eines Raums meldet länger als die Verzögerung (Standard 60 s) „offen“ | Alle Thermostate des Raums bekommen die Fenster-Temperatur (Standard 7 °C). Beim Schließen gilt sofort wieder der manuelle Wert bzw. der Plan, der inzwischen läuft. Ein am Thermostat, Wandthermostat oder in der Karte gesetzter Wert übersteuert das Fenster, bis es erneut geöffnet wird |
| Schalter **Aktiv** aus | Heating Control sendet nichts mehr; beim Einschalten wird der Plan sofort angewendet |

## Entitäten

- `select.heating_control_tagestyp_heute` – für Automationen, z. B. „Urlaub“ per Kalender
- `select.heating_control_wochenplan_<tag>` – Wochenplan
- `switch.heating_control_aktiv`
- `sensor.heating_control_<raum>_sollwert` – aktueller Sollwert mit nächster Änderung als Attribute
- `sensor.heating_control_<raum>_raumtemperatur` – gemessene Raumtemperatur (externer Raumsensor, sonst Mittel der Thermostate). Home Assistant speichert dafür Langzeitstatistik, der Verlauf bleibt also dauerhaft erhalten
- `binary_sensor.heating_control_<raum>_heizt` – an, solange mindestens ein Thermostat des Raums heizt (`hvac_action`); unbekannt, wenn die Thermostate das nicht melden
- `binary_sensor.heating_control_urlaub` – an, solange ein Zeitraum läuft (Attribute: Beginn, Ende, Profil, kommende Zeiträume)

Die Entitäts-IDs entstehen beim ersten Einrichten aus den Namen in der Sprache von Home Assistant und ändern sich danach nicht mehr. Mit HA auf Englisch heißen sie z. B. `select.heating_control_profile_today`, `select.heating_control_weekly_schedule_monday`, `switch.heating_control_active`, `sensor.heating_control_<room>_target_temperature`, `sensor.heating_control_<room>_room_temperature`, `binary_sensor.heating_control_<room>_heating` und `binary_sensor.heating_control_vacation`. Die Namen der Attribute (`laut_wochenplan`, `naechste_aenderung`, …) sind in allen Sprachen gleich, damit Automationen nicht brechen; angezeigt werden sie übersetzt.

## Fenster offen

- **Mit Fensterkontakten:** In der Raumansicht über den Stift die Kontakte (Geräteklasse Fenster, Tür oder Öffnung) ankreuzen. Temperatur und Verzögerung stehen unter „Einstellungen → Fenster“.
- **Ohne Kontakte:** „Eigene Fenstererkennung der Thermostate einschalten“ stellt bei SONOFF TRVZB den Schalter „Geöffnetes Fenster“ in ZHA ein. Die Erkennung läuft im Thermostat (Temperatursturz), Heating Control sieht sie nicht und greift nicht ein.

## Aktionen für Automationen

- `heating_control.set_period` – Beginn, Ende und optional Profil (ohne Angabe das Profil „Abwesend“ bzw. „Away“, ID `abwesend`)
- `heating_control.clear_period` – löscht den laufenden Zeitraum oder, mit Beginn, einen kommenden

Zeiträume legst du auf der Seite **Heizung** in der Karte „Profile“ über das Menü ⋮ → „Zeitraum planen“ an. Sie dürfen sich nicht überschneiden (höchstens 20) und verschwinden nach dem Ende von selbst.

## Sprachen

Die Oberfläche gibt es auf **Deutsch** und **Englisch**. Für alles, was Home Assistant selbst anzeigt, nutzt die Integration die Standardmittel von HA: `strings.json` und `translations/de.json` bzw. `en.json` mit Einrichtungsdialog, Entitätsnamen (`translation_key`), Attributnamen, Aktionen und Fehlermeldungen (`exceptions`). Diese Texte erscheinen in der Sprache, die im HA-Benutzerprofil eingestellt ist; Entitätsnamen und die Beschriftung der Seitenleiste („Heizung“ bzw. „Heating“) richten sich nach der Systemsprache von HA.

Für eigene Seiten und Karten bietet HA keine Übersetzungs-Schnittstelle. Seite und Karte bringen deshalb eine eigene Texttabelle mit (oben in `frontend/heating-control-card.js`) und wählen die Sprache aus dem Benutzerprofil (`hass.locale.language`): Deutsch für `de*`, sonst Englisch. Fehlermeldungen des Servers kommen mit Übersetzungsschlüssel und werden über `hass.loadBackendTranslation` in derselben Sprache angezeigt.

Bei einer neuen Installation heißen die Standardprofile je nach Systemsprache „Büro, Homeoffice, Wochenende, Abwesend“ oder „Office, Home office, Weekend, Away“. Bestehende Profile und Räume werden nie umbenannt.

**Weitere Sprache ergänzen:** `translations/<sprache>.json` nach dem Muster von `en.json` anlegen und in der Karte unter `STRINGS` eine Tabelle mit denselben Schlüsseln ergänzen (sowie `hcLang` erweitern).

## Entwicklung

```bash
pip install -r requirements_test.txt
pytest
```

GitHub Actions führt bei jedem Pull Request und Push auf `main` die Tests aus und prüft das Repository mit **hassfest** und der **HACS-Action**.

### Neue Version veröffentlichen

1. `version` in `custom_components/heating_control/manifest.json` erhöhen (z. B. `1.2.0`) und auf `main` mergen
2. Warten, bis „Tests“ und „Validate“ grün sind
3. Auf GitHub ein **Release** (nicht nur ein Tag) mit dem Tag `v1.2.0` anlegen. Der Tag muss zur `version` im Manifest passen, sonst verweigert der Home-Assistant-Marketplace (HACS) die Installation. Ohne Release zeigt HACS nur den letzten Commit
4. Wird eine neuere Home-Assistant-Version vorausgesetzt, `homeassistant` in `hacs.json` anheben

## Lizenz

[MIT](LICENSE). Mitgeliefert in `frontend/heating-control-vendor.js` sind [Lit](https://lit.dev) (BSD-3-Clause, Google LLC) und Icon-Pfade aus [@mdi/js](https://pictogrammers.com/library/mdi/) (Apache-2.0, Pictogrammers), jeweils unter ihrer eigenen Lizenz. Das Symbol der Integration basiert auf dem MDI-Icon „radiator“.
