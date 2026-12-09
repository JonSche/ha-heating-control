# Heating Control (ha-heating-control)

Heizpläne pro Raum mit **Tagestypen** für Home Assistant. Ein Montag im Homeoffice heizt anders als ein Montag im Büro. Alles wird in einer Dashboard-Karte bedient.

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

1. HACS → ⋮ → **Benutzerdefinierte Repositories** → `https://github.com/JonSche/ha-heating-control`, Typ **Integration**
2. „Heating Control“ herunterladen, Home Assistant neu starten
3. **Einstellungen → Geräte & Dienste → Integration hinzufügen → Heating Control**, danach ist die Seite **Heizung** in der Seitenleiste da

### Manuell

Den Ordner `custom_components/heating_control` nach `config/custom_components/heating_control` kopieren, neu starten, dann wie oben Schritt 3.

## Seite „Heizung“ in der Seitenleiste

Nach dem Hinzufügen der Integration erscheint in der Seitenleiste automatisch der Eintrag **Heizung** (`/heizung`). Dort ist die komplette Bedienung zu finden, ein eigenes Dashboard ist nicht nötig. Wird die Integration gelöscht, verschwindet auch der Eintrag.

- **Übersicht**: oben das **Profil heute** (Büro, Homeoffice, …), darunter eine Kachel je Raum mit Ist- und Solltemperatur. Eine Flamme zeigt, dass gerade geheizt wird, ein rotes Ausrufezeichen ein nicht erreichbares Thermostat. Ein gestrichelter Sollwert ist eine manuelle Änderung.
- **Raumansicht** (Kachel antippen, Adresse `/heizung#<raum>`): Solltemperatur mit −/+ wärmer oder kälter stellen (gilt bis zum nächsten Zeitblock), Zustand der einzelnen Thermostate, und **Heizplan je Profil**. Die Zurück-Taste des Browsers bzw. der App führt zur Übersicht.
- **Einstellungen** wie bei HA-Dashboards über den **Stift** oben rechts in der Kopfleiste: in der Übersicht Räume, Profile und Feiertage, in der Raumansicht die Einstellungen dieses Raums (Thermostate, Wandthermostat, Sensor). **Fertig** oder ✕ beendet das Bearbeiten.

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

1. Auf der Seite **Heizung** oben rechts auf den **Stift** tippen (in einer Dashboard-Karte: **Einstellungen** aufklappen) → Raum anlegen → die Heizkörperthermostate ankreuzen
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
- `binary_sensor.heating_control_urlaub` – an, solange ein Zeitraum läuft (Attribute: Beginn, Ende, Profil, kommende Zeiträume)

## Fenster offen

- **Mit Fensterkontakten:** In der Raumansicht unter „Raum-Einstellungen“ die Kontakte (Geräteklasse Fenster, Tür oder Öffnung) ankreuzen. Temperatur und Verzögerung stehen unter „Einstellungen → Fenster“.
- **Ohne Kontakte:** „Eigene Fenstererkennung der Thermostate einschalten“ stellt bei SONOFF TRVZB den Schalter „Geöffnetes Fenster“ in ZHA ein. Die Erkennung läuft im Thermostat (Temperatursturz), Heating Control sieht sie nicht und greift nicht ein.

## Aktionen für Automationen

- `heating_control.set_period` – Beginn, Ende und optional Profil (ohne Angabe „Abwesend“)
- `heating_control.clear_period` – löscht den laufenden Zeitraum oder, mit Beginn, einen kommenden

Zeiträume legst du auf der Seite **Heizung** unter „Profil heute“ → „Zeitraum planen“ an. Sie dürfen sich nicht überschneiden (höchstens 20) und verschwinden nach dem Ende von selbst.

## Entwicklung

```bash
pip install -r requirements_test.txt
pytest
```

GitHub Actions führt die Tests bei jedem Pull Request und Push auf `main` aus.
