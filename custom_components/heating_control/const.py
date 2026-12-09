"""Konstanten für Heating Control."""

DOMAIN = "heating_control"
VERSION = "0.1.0"

STORAGE_KEY = "heating_control"
STORAGE_VERSION = 1

SIGNAL_UPDATED = "heating_control_updated"

CARD_URL = "/heating_control_static/heating-control-card.js"

# Eigene Seite in der Seitenleiste
PANEL_URL = "/heating_control_static/heating-control-panel.js"
PANEL_URL_PATH = "heizung"
PANEL_COMPONENT = "heating-control-panel"
PANEL_TITLE = "Heizung"
PANEL_ICON = "mdi:radiator"

# Wie oft ein Sollwert nachgeprüft und notfalls erneut gesendet wird
VERIFY_DELAY_S = 90
VERIFY_RETRIES = 3

# Externe Raumtemperatur spätestens alle 30 Minuten erneut an die TRVs senden
EXTERNAL_TEMP_REFRESH_MIN = 30

# Innerhalb dieser Zeit gilt eine Sollwert-Änderung am Wandthermostat als Echo
# unseres eigenen Befehls und nicht als manuelle Änderung
WALL_ECHO_WINDOW_S = 120

WEEKDAY_LABELS = {
    "mon": "Montag",
    "tue": "Dienstag",
    "wed": "Mittwoch",
    "thu": "Donnerstag",
    "fri": "Freitag",
    "sat": "Samstag",
    "sun": "Sonntag",
}
