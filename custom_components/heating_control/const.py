"""Konstanten für Heating Control."""

DOMAIN = "heating_control"
VERSION = "1.3.0"

STORAGE_KEY = "heating_control"
STORAGE_VERSION = 1

# Laufzeitzustand (manuelle Änderungen), damit sie einen Neustart überstehen
RUNTIME_STORAGE_KEY = "heating_control.runtime"

SIGNAL_UPDATED = "heating_control_updated"

CARD_URL = "/heating_control_static/heating-control-card.js"

# Eigene Seite in der Seitenleiste
PANEL_URL = "/heating_control_static/heating-control-panel.js"
PANEL_URL_PATH = "heizung"
# Lit und Icons, von Karte und Seite gemeinsam genutzt
VENDOR_URL = "/heating_control_static/heating-control-vendor.js"
# Tab „Verlauf“ der Seite, wird erst beim Öffnen geladen
HISTORY_URL = "/heating_control_static/heating-control-history.js"
PANEL_COMPONENT = "heating-control-panel"
# Titel in der Seitenleiste je nach Sprache von HA (Seitenleiste kennt keine Übersetzungen)
PANEL_TITLES = {"de": "Heizung", "en": "Heating"}
PANEL_ICON = "mdi:radiator"

# Wie oft ein Sollwert nachgeprüft und notfalls erneut gesendet wird
VERIFY_DELAY_S = 90
VERIFY_RETRIES = 3

# Externe Raumtemperatur spätestens alle 30 Minuten erneut an die TRVs senden
EXTERNAL_TEMP_REFRESH_MIN = 30

# Innerhalb dieser Zeit gilt eine Sollwert-Änderung am Wandthermostat als Echo
# unseres eigenen Befehls und nicht als manuelle Änderung
WALL_ECHO_WINDOW_S = 120

# Am Heizkörperthermostat gedrehter Sollwert: so lange warten, bis der Knopf ruht,
# dann den Wert an die übrigen Thermostate des Raums senden
TRV_SYNC_DELAY_S = 3

# Innerhalb dieser Zeit gilt eine Sollwert-Meldung eines TRV, die einem von uns
# gesendeten Wert entspricht, als Echo (keine manuelle Änderung)
TRV_ECHO_WINDOW_S = 300
