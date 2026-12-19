/* Heating Control-Karte – Raumübersicht, Raumansicht und Heizpläne pro Profil.
   Aufgebaut wie die Standard-Oberfläche von Home Assistant: ha-card, ha-selector, ha-switch,
   ha-button, ha-alert, ha-control-circular-slider, Theme-Variablen. Im Code heißen Profile
   weiterhin „day_types“.

   Lit und die Icons kommen aus heating-control-vendor.js (kein Build-Schritt nötig). Neu erzeugen:
     npm i lit@3 @mdi/js esbuild
     esbuild entry.js --bundle --minify --format=esm --legal-comments=inline
   mit entry.js = die Exporte, die unten importiert werden. */

const VERSION_QUERY = new URL(import.meta.url).search;
const {
  LitElement, html, css, nothing, repeat,
  mdiRadiator, mdiRadiatorOff, mdiMinus, mdiPlus, mdiDeleteOutline, mdiPencil, mdiClose,
  mdiHandBackRight, mdiAlertCircle, mdiWindowOpenVariant, mdiWindowClosedVariant, mdiAirplane, mdiContentCopy,
  mdiCalendarRange, mdiArrowLeft, mdiHomePlus, mdiPlaylistPlus,
  mdiDotsVertical, mdiCalendarEdit, mdiCalendarToday, mdiCheck,
} = await import(new URL(`./heating-control-vendor.js${VERSION_QUERY}`, import.meta.url).href);

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
// Texte der Oberfläche. Sprache aus HA (hass.locale.language), Deutsch für „de*“, sonst Englisch.
// Fehlermeldungen des Servers kommen dagegen aus translations/*.json (Abschnitt „exceptions“).
const STRINGS = {
  de: {
    wd_mon: "Montag", wd_tue: "Dienstag", wd_wed: "Mittwoch", wd_thu: "Donnerstag",
    wd_fri: "Freitag", wd_sat: "Samstag", wd_sun: "Sonntag",
    default_title: "Heizung",
    card_description: "Heizpläne pro Raum mit Profilen (Büro, Homeoffice, …)",
    not_set_up: "Heating Control ist nicht eingerichtet",
    save_failed: "Speichern fehlgeschlagen: {error}",
    sub_no_thermostat: "Kein Thermostat zugeordnet",
    sub_off: "Thermostat aus",
    sub_paused: "Pausiert",
    window_open: "Fenster offen",
    window_closed: "Fenster zu",
    contact_open: "Offen",
    contact_closed: "Zu",
    sub_manual_until: "Manuell bis {time}",
    sub_manual_midnight: "Manuell bis Mitternacht",
    sub_from: "Ab {time}: {temp}",
    sub_until_midnight: "Bis Mitternacht",
    edit_room: "{room} bearbeiten",
    settings: "Einstellungen",
    back: "Zurück",
    done: "Fertig",
    edit: "Bearbeiten",
    end_edit: "Bearbeiten beenden",
    paused_title: "Heizungssteuerung pausiert",
    paused_text: "Die Thermostate werden nicht nach Plan gestellt.",
    resume: "Fortsetzen",
    period_until: "{profile} bis {end}",
    period_text: "Der Zeitraum überstimmt „Profil heute“ und den Wochenplan.",
    end_period: "Beenden",
    rooms: "Räume",
    no_rooms: "Noch keine Räume. Über den Stift den ersten Raum anlegen.",
    no_rooms_top: "Noch keine Räume. Über den Stift oben rechts den ersten Raum anlegen.",
    target_short: "Soll {temp}",
    reason_period: "Zeitraum bis {end}",
    reason_override: "Bis Mitternacht umgestellt (Plan: {profile})",
    holiday: "Feiertag",
    by_week: "Laut Wochenplan",
    profile_today: "Profil für heute",
    edit_week: "Wochenplan bearbeiten",
    plan_period: "Zeitraum planen",
    profiles: "Profile",
    today_day: "Heute, {day}",
    planned_periods: "Geplante Zeiträume",
    period_range: "{start} bis {end}",
    delete_period: "Zeitraum löschen",
    delete_period_q: "Zeitraum löschen?",
    delete_period_text: "{profile} von {start} bis {end} wird entfernt.",
    delete: "Löschen",
    back_to_week: "Zurück zum Wochenplan",
    menu: "Menü",
    quoted: "„{name}“",
    same_as_suffix: " (wie {src})",
    room_no_thermostat: "Noch kein Thermostat zugeordnet. Über den Stift zuordnen.",
    room_no_thermostat_top: "Noch kein Thermostat zugeordnet. Über den Stift oben rechts zuordnen.",
    all_off: "Alle Thermostate stehen auf Aus und werden nicht angesteuert.",
    hc_paused: "Heating Control ist pausiert.",
    window_text: "Der Raum ist auf Frostschutz, bis das Fenster wieder geschlossen ist.",
    manual_title: "Manuell {temp} bis {until}",
    midnight: "Mitternacht",
    manual_then: "Danach wieder laut Plan {profile}.",
    back_to_plan: "Zurück zum Plan",
    manual: "Manuell",
    by_plan: "Laut Plan",
    heating_dot: "Heizt · ",
    current: "Aktuell {temp}",
    target_temp: "Solltemperatur",
    colder: "Kälter",
    warmer: "Wärmer",
    plan_from: "Laut Plan {profile}, ab {time} {temp}",
    plan_midnight: "Laut Plan {profile} bis Mitternacht",
    thermostats: "Thermostate",
    not_found: "Nicht gefunden",
    unavailable: "Nicht erreichbar",
    off: "Aus",
    heating: "Heizt",
    today_suffix: "{name} (heute)",
    own_plan: "Eigener Plan",
    like: "Wie {name}",
    schedule: "Heizplan",
    profile: "Profil",
    plan: "Plan",
    linked_text: "{room} nutzt an {profile} den Plan von {src}. Änderungen daran gelten auch hier.",
    edit_plan: "Plan {profile} bearbeiten",
    time_point: "Zeitpunkt",
    copy: "Übernehmen",
    time_invalid: "Uhrzeit ungültig oder schon vergeben",
    delete_point: "Zeitpunkt löschen",
    none: "Keins",
    sensor_trv: "Temperatur der Heizkörperthermostate",
    room: "Raum",
    name: "Name",
    trvs: "Heizkörperthermostate",
    no_free_trvs: "Keine freien Thermostate gefunden.",
    temperature: "Temperatur",
    wall_thermostat: "Wandthermostat",
    wall_hint: "Sollwert-Änderungen am Wandthermostat gelten bis zum nächsten Zeitblock.",
    room_temp_from: "Raumtemperatur von",
    external_sensor: "Als externen Sensor an die Thermostate senden",
    external_hint: "Zum Beispiel für SONOFF TRVZB",
    window_contacts: "Fensterkontakte",
    window_contacts_hint: "Der Raum geht auf Frostschutz, solange ein Fenster offen ist.",
    room_window_delay: "Verzögerung in diesem Raum",
    room_window_delay_hint: "So lange muss das Fenster offen sein, bis die Heizung runterregelt. Leer = allgemeine Einstellung ({s} s).",
    no_contacts: "Keine Fenster- oder Türkontakte gefunden. Ohne Kontakte kann die eigene Erkennung der Thermostate helfen (Einstellungen → Fenster).",
    delete_room_q: "Raum „{room}“ löschen?",
    delete_room_text: "Der Raum wird mit allen Heizplänen gelöscht. Die Thermostate selbst bleiben unverändert.",
    delete_room: "Raum löschen",
    general: "Allgemein",
    active: "Heizungssteuerung aktiv",
    active_hint: "Aus: Heating Control stellt keine Thermostate mehr.",
    thermostat_one: "{n} Thermostat",
    thermostat_many: "{n} Thermostate",
    sensor: "Sensor",
    window_contact: "Fensterkontakt",
    add_room: "Raum hinzufügen",
    no_weekday: "Nicht im Wochenplan",
    delete_profile: "Profil löschen",
    add_profile: "Profil hinzufügen",
    holidays: "Feiertage",
    workday_sensor: "Arbeitstag-Sensor (Integration „Workday“)",
    no_holiday_sensor: "Kein Feiertagssensor",
    no_workday: "Noch kein Workday-Sensor vorhanden. Unter Einstellungen → Geräte & Dienste die Integration „Workday“ hinzufügen (Deutschland, Region z. B. Bayern oder Augsburg).",
    holiday_profile: "An Feiertagen (Mo–Fr) gilt",
    window: "Fenster",
    trv_detection: "Eigene Fenstererkennung der Thermostate",
    trv_detection_hint: "SONOFF TRVZB erkennt einen Temperatursturz am Heizkörper",
    window_temp: "Temperatur bei offenem Fenster",
    window_temp_hint: "Nur mit Fensterkontakten",
    window_delay: "Verzögerung, bis ein offenes Fenster zählt",
    delete_profile_q: "Profil „{name}“ löschen?",
    delete_profile_text: "Das Profil wird mit allen zugehörigen Heizplänen gelöscht.",
    rename_profile: "Profil umbenennen",
    edit_profile: "Profil bearbeiten",
    week: "Wochenplan",
    copy_profile_opt: "Profil {profile} ({room})",
    copy_room_opt: "{profile} aus {room}",
    copy_title: "Plan „{profile}“ übernehmen",
    end_after_start: "Das Ende muss nach dem Beginn liegen",
    save: "Speichern",
    add: "Hinzufügen",
    new_profile_hint: "Ein neues Profil startet in jedem Raum als Kopie des heutigen Heizplans.",
    period_hint: "Während des Zeitraums gilt das gewählte Profil in allen Räumen, danach wieder der normale Plan.",
    from: "Von",
    to: "Bis",
    today_hint: "Gilt nur heute bis Mitternacht, danach wieder der Wochenplan.",
    week_hint: "Standardprofil je Wochentag. Tippe in jeder Spalte das Profil an, das an diesem Tag gilt.",
    source: "Quelle",
    replace_hint: "Der bisherige Plan wird ersetzt.",
    close: "Schließen",
    cancel: "Abbrechen",
    tab_overview: "Übersicht",
    tab_history: "Verlauf",
    hist_room: "Raum",
    hist_range_day: "24 h",
    hist_range_week: "7 Tage",
    hist_range_month: "30 Tage",
    hist_range_year: "Jahr",
    hist_last_24h: "Letzte 24 Stunden",
    hist_earlier: "Früher",
    hist_later: "Später",
    hist_actual: "Ist",
    hist_target: "Soll",
    hist_minmax: "Min–Max",
    hist_heating: "Heizt",
    hist_heating_short: "Heizt",
    hist_window: "Fenster offen",
    hist_window_short: "Fenster",
    hist_chart_label: "Raumtemperatur und Sollwert im Zeitverlauf",
    hist_loading: "Lade Verlauf …",
    hist_no_data: "Für diesen Zeitraum gibt es noch keine Messwerte. Heating Control sammelt sie seit Version 1.2.0.",
    hist_no_rooms: "Noch keine Räume angelegt.",
    hist_summary: "Auswertung",
    hist_avg: "Durchschnitt",
    hist_min: "Tiefstwert",
    hist_max: "Höchstwert",
    hist_below: "Unter Soll",
    hist_below_hint: "Anteil der Zeit, in der es mehr als 0,5 °C kälter als der Sollwert war",
    hist_heat_time: "Heizdauer",
    hist_duration: "{h} h {m} min",
  },
  en: {
    wd_mon: "Monday", wd_tue: "Tuesday", wd_wed: "Wednesday", wd_thu: "Thursday",
    wd_fri: "Friday", wd_sat: "Saturday", wd_sun: "Sunday",
    default_title: "Heating",
    card_description: "Per-room heating schedules with profiles (office, home office, …)",
    not_set_up: "Heating Control is not set up",
    save_failed: "Saving failed: {error}",
    sub_no_thermostat: "No thermostat assigned",
    sub_off: "Thermostat off",
    sub_paused: "Paused",
    window_open: "Window open",
    window_closed: "Window closed",
    contact_open: "Open",
    contact_closed: "Closed",
    sub_manual_until: "Manual until {time}",
    sub_manual_midnight: "Manual until midnight",
    sub_from: "From {time}: {temp}",
    sub_until_midnight: "Until midnight",
    edit_room: "Edit {room}",
    settings: "Settings",
    back: "Back",
    done: "Done",
    edit: "Edit",
    end_edit: "Stop editing",
    paused_title: "Heating control paused",
    paused_text: "The thermostats are not set according to the schedule.",
    resume: "Resume",
    period_until: "{profile} until {end}",
    period_text: "The period overrides “Profile today” and the weekly schedule.",
    end_period: "End",
    rooms: "Rooms",
    no_rooms: "No rooms yet. Use the pencil to add the first room.",
    no_rooms_top: "No rooms yet. Use the pencil at the top right to add the first room.",
    target_short: "Target {temp}",
    reason_period: "Period until {end}",
    reason_override: "Changed until midnight (schedule: {profile})",
    holiday: "Holiday",
    by_week: "According to weekly schedule",
    profile_today: "Profile for today",
    edit_week: "Edit weekly schedule",
    plan_period: "Plan a period",
    profiles: "Profiles",
    today_day: "Today, {day}",
    planned_periods: "Planned periods",
    period_range: "{start} to {end}",
    delete_period: "Delete period",
    delete_period_q: "Delete period?",
    delete_period_text: "{profile} from {start} to {end} will be removed.",
    delete: "Delete",
    back_to_week: "Back to weekly schedule",
    menu: "Menu",
    quoted: "“{name}”",
    same_as_suffix: " (same as {src})",
    room_no_thermostat: "No thermostat assigned yet. Use the pencil to assign one.",
    room_no_thermostat_top: "No thermostat assigned yet. Use the pencil at the top right to assign one.",
    all_off: "All thermostats are off and are not controlled.",
    hc_paused: "Heating Control is paused.",
    window_text: "The room is on frost protection until the window is closed again.",
    manual_title: "Manual {temp} until {until}",
    midnight: "midnight",
    manual_then: "Then back to schedule {profile}.",
    back_to_plan: "Back to schedule",
    manual: "Manual",
    by_plan: "Scheduled",
    heating_dot: "Heating · ",
    current: "Currently {temp}",
    target_temp: "Target temperature",
    colder: "Colder",
    warmer: "Warmer",
    plan_from: "Schedule {profile}, from {time} {temp}",
    plan_midnight: "Schedule {profile} until midnight",
    thermostats: "Thermostats",
    not_found: "Not found",
    unavailable: "Unavailable",
    off: "Off",
    heating: "Heating",
    today_suffix: "{name} (today)",
    own_plan: "Own schedule",
    like: "Same as {name}",
    schedule: "Heating schedule",
    profile: "Profile",
    plan: "Schedule",
    linked_text: "On {profile}, {room} uses the schedule of {src}. Changes to it apply here too.",
    edit_plan: "Edit schedule {profile}",
    time_point: "Time",
    copy: "Copy",
    time_invalid: "Time invalid or already used",
    delete_point: "Delete time",
    none: "None",
    sensor_trv: "Temperature of the radiator thermostats",
    room: "Room",
    name: "Name",
    trvs: "Radiator thermostats",
    no_free_trvs: "No unassigned thermostats found.",
    temperature: "Temperature",
    wall_thermostat: "Wall thermostat",
    wall_hint: "Target changes on the wall thermostat apply until the next time block.",
    room_temp_from: "Room temperature from",
    external_sensor: "Send to the thermostats as external sensor",
    external_hint: "For example for SONOFF TRVZB",
    window_contacts: "Window contacts",
    window_contacts_hint: "The room switches to frost protection while a window is open.",
    room_window_delay: "Delay in this room",
    room_window_delay_hint: "How long the window must be open before the heating turns down. Empty = general setting ({s} s).",
    no_contacts: "No window or door contacts found. Without contacts, the thermostats’ own detection can help (Settings → Window).",
    delete_room_q: "Delete room “{room}”?",
    delete_room_text: "The room is deleted with all of its schedules. The thermostats themselves stay unchanged.",
    delete_room: "Delete room",
    general: "General",
    active: "Heating control active",
    active_hint: "Off: Heating Control no longer sets any thermostat.",
    thermostat_one: "{n} thermostat",
    thermostat_many: "{n} thermostats",
    sensor: "Sensor",
    window_contact: "Window contact",
    add_room: "Add room",
    no_weekday: "Not in the week plan",
    delete_profile: "Delete profile",
    add_profile: "Add profile",
    holidays: "Holidays",
    workday_sensor: "Workday sensor (“Workday” integration)",
    no_holiday_sensor: "No holiday sensor",
    no_workday: "No Workday sensor yet. Add the “Workday” integration under Settings → Devices & services (with your country and region).",
    holiday_profile: "On holidays (Mon–Fri) use",
    window: "Window",
    trv_detection: "Thermostats’ own window detection",
    trv_detection_hint: "SONOFF TRVZB detects a temperature drop at the radiator",
    window_temp: "Temperature while a window is open",
    window_temp_hint: "Only with window contacts",
    window_delay: "Delay until an open window counts",
    delete_profile_q: "Delete profile “{name}”?",
    delete_profile_text: "The profile is deleted with all of its schedules.",
    rename_profile: "Rename profile",
    edit_profile: "Edit profile",
    week: "Weekly schedule",
    copy_profile_opt: "Profile {profile} ({room})",
    copy_room_opt: "{profile} from {room}",
    copy_title: "Copy into schedule “{profile}”",
    end_after_start: "The end must be after the start",
    save: "Save",
    add: "Add",
    new_profile_hint: "A new profile starts in every room as a copy of today’s schedule.",
    period_hint: "During the period the chosen profile applies in all rooms, afterwards the normal schedule resumes.",
    from: "From",
    to: "To",
    today_hint: "Applies only today until midnight, then the weekly schedule resumes.",
    week_hint: "Default profile per weekday. In each column, tap the profile that applies on that day.",
    source: "Source",
    replace_hint: "The current schedule will be replaced.",
    close: "Close",
    cancel: "Cancel",
    tab_overview: "Overview",
    tab_history: "History",
    hist_room: "Room",
    hist_range_day: "24 h",
    hist_range_week: "7 days",
    hist_range_month: "30 days",
    hist_range_year: "Year",
    hist_last_24h: "Last 24 hours",
    hist_earlier: "Earlier",
    hist_later: "Later",
    hist_actual: "Actual",
    hist_target: "Target",
    hist_minmax: "Min–max",
    hist_heating: "Heating",
    hist_heating_short: "Heat",
    hist_window: "Window open",
    hist_window_short: "Window",
    hist_chart_label: "Room temperature and target over time",
    hist_loading: "Loading history …",
    hist_no_data: "No measurements for this period yet. Heating Control collects them since version 1.2.0.",
    hist_no_rooms: "No rooms set up yet.",
    hist_summary: "Summary",
    hist_avg: "Average",
    hist_min: "Lowest",
    hist_max: "Highest",
    hist_below: "Below target",
    hist_below_hint: "Share of time it was more than 0.5 °C colder than the target",
    hist_heat_time: "Heating time",
    hist_duration: "{h} h {m} min",
  },
};

// Sprache der Oberfläche: Deutsch für „de“, „de-AT“ usw., sonst Englisch
export const hcLang = (hass) => {
  const lang = String(hass?.locale?.language || hass?.language || document.documentElement.lang || "en").toLowerCase();
  return lang.startsWith("de") ? "de" : "en";
};

// Text zum Schlüssel, {platzhalter} werden ersetzt
export const hcLocalize = (hass, key, vars = {}) => {
  const text = STRINGS[hcLang(hass)][key] ?? STRINGS.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
};
const ALL_SECTIONS = ["today", "rooms", "week", "settings"];
const MIN_T = 4, MAX_T = 35, STEP = 0.5;
// So lange nach dem letzten Tipp auf −/+ warten, bevor der Sollwert gesendet wird
const MANUAL_DEBOUNCE_MS = 800;
// Automatisches Speichern nach Änderungen an Plänen und Einstellungen
const SAVE_DELAY_MS = 900;

const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const num = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const pad2 = (n) => String(n).padStart(2, "0");
// Zeitpunkt als „JJJJ-MM-TTTHH:MM“ (lokal), das Format des Servers
const localKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const clone = (o) => JSON.parse(JSON.stringify(o));
// Wert für „nichts gewählt“ in Auswahllisten (ein leerer Wert gilt bei HA als „nicht ausgefüllt“)
const NONE = "__none__";
const clamp = (t) => Math.max(MIN_T, Math.min(MAX_T, t));
const slug = (name, taken) => {
  const base = name.toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "eintrag";
  let id = base, i = 2;
  while (taken.has(id)) id = `${base}_${i++}`;
  return id;
};
// Farbe eines Sollwerts für die Zeitleiste: zwischen HA-Kühlfarbe (16 °C) und HA-Heizfarbe (23 °C)
const tempColor = (t) => {
  if (num(t) == null) return "var(--disabled-color)";
  const pct = Math.round(Math.max(0, Math.min(1, (t - 16) / 7)) * 100);
  return `color-mix(in srgb, var(--state-climate-heat-color, #ff8100) ${pct}%, var(--state-climate-cool-color, #2b9af9))`;
};

class HeatingControlCard extends LitElement {
  static properties = {
    hass: { attribute: false },
    _config: { state: true },
    _data: { state: true },
    _draft: { state: true },
    _view: { state: true },
    _editing: { state: true },
    _tab: { state: true },
    _pendingManual: { state: true },
    _dialog: { state: true },
    _error: { state: true },
  };

  constructor() {
    super();
    this._config = { sections: ALL_SECTIONS, history: false, header_settings: false };
    this._data = null;        // {config, status} vom Server
    this._draft = null;       // lokal bearbeitete Konfiguration
    this._dirty = false;
    this._saveTimer = null;
    this._view = null;        // null = Übersicht, sonst Raum-ID
    this._editing = false;    // Bearbeiten-Modus (Stift)
    this._tab = {};           // gewähltes Profil pro Raum (Heizplan)
    this._pendingManual = {}; // Raum-ID -> Sollwert, der gleich gesendet wird
    this._manualTimer = {};
    this._dialog = null;      // offener Dialog {kind, …}
    this._sig = "";
    this._onPop = () => this._syncFromLocation();
  }

  static getStubConfig() { return {}; }

  setConfig(config) {
    // history: true → Raumansicht über die Adresse (#raum), Zurück-Taste funktioniert
    // header_settings: true → keine eigene Kopfzeile, die Seite „Heizung“ hat Zurück-Pfeil und Stift
    // Ohne title: „Heizung“ bzw. „Heating“ je nach Sprache
    this._config = { sections: ALL_SECTIONS, history: false, header_settings: false, ...config };
  }

  getCardSize() { return 8; }
  getGridOptions() { return { columns: 12, min_columns: 6 }; }

  // ------------------------------------------------------------ Schnittstelle für die Seite

  get editing() { return this._editing; }
  set editing(v) {
    v = !!v && this.isAdmin;
    if (v === this._editing) return;
    this._editing = v;
    this._dialog = null;
    window.scrollTo({ top: 0 });
  }

  // Welcher Raum gerade offen ist (oder null)
  get currentRoom() {
    const r = this._view && this._draft ? this._room(this._view) : null;
    return r ? { id: r.id, name: r.name } : null;
  }

  closeRoom() { this._closeRoom(); }

  // Einstellungen und Pläne ändern dürfen nur Admins (das Backend prüft das ebenfalls)
  get isAdmin() { return !!this.hass?.user?.is_admin; }

  // ------------------------------------------------------------ Lebenszyklus

  connectedCallback() {
    super.connectedCallback();
    if (this.hass && !this._unsub) this._subscribe();
    // Immer horchen: die Seite setzt history erst nach dem Einhängen; _syncFromLocation prüft es
    window.addEventListener("popstate", this._onPop);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._unsub) { this._unsub.then((u) => u && u()).catch(() => {}); this._unsub = null; }
    window.removeEventListener("popstate", this._onPop);
  }

  willUpdate(changed) {
    if (changed.has("hass") && this.hass && !this._unsub) this._subscribe();
    if (changed.has("hass") && this.hass) this._loadErrorTexts();
  }

  // Nur neu zeichnen, wenn sich für die Karte relevante Zustände geändert haben
  shouldUpdate(changed) {
    if (changed.size === 1 && changed.has("hass") && changed.get("hass")) {
      const sig = this._stateSignature();
      if (sig === this._sig) return false;
      this._sig = sig;
    }
    return true;
  }

  updated() {
    const sig = `${this._view || ""}|${this.currentRoom?.name || ""}|${this._editing}`;
    if (sig !== this._viewSig) {
      this._viewSig = sig;
      this.dispatchEvent(new CustomEvent("heating-control-view", {
        detail: { room: this.currentRoom, editing: this._editing }, bubbles: true, composed: true,
      }));
    }
    // Bewusst nicht showModal(): sonst lägen HA-eigene Fenster wie die Datumsauswahl dahinter
    const dlg = this.renderRoot.querySelector("dialog");
    if (dlg && !dlg.open) dlg.show();
  }

  _subscribe() {
    if (!this.hass || this._unsub) return;
    this._unsub = this.hass.connection.subscribeMessage((msg) => {
      const first = !this._data;
      this._data = msg;
      if (!this._dirty) this._draft = clone(msg.config);
      if (first) this._syncFromLocation();
      if (this._view && !this._room(this._view)) this._view = null;
    }, { type: "heating_control/subscribe" }).catch((err) => {
      this._error = err && err.message ? this._errText(err) : this._t("not_set_up");
      this._unsub = null;
    });
  }

  _stateSignature() {
    if (!this.hass || !this._draft) return "";
    const ids = [];
    for (const r of this._draft.rooms) {
      ids.push(...r.climate_entities);
      if (r.temp_sensor) ids.push(r.temp_sensor);
      if (r.wall_thermostat) ids.push(r.wall_thermostat);
      ids.push(...(r.window_sensors || []));
    }
    return ids.map((id) => {
      const s = this.hass.states[id];
      if (!s) return "x";
      const a = s.attributes;
      return `${s.state}|${a.current_temperature}|${a.temperature}|${a.hvac_action}|${a.friendly_name}`;
    }).join(";") + `|${this.hass.themes?.darkMode}|${hcLang(this.hass)}`;
  }

  // ------------------------------------------------------------ Navigation

  _syncFromLocation() {
    if (!this._config.history) return;
    const id = decodeURIComponent((location.hash || "").slice(1));
    const next = id && this._draft && this._room(id) ? id : null;
    if (next !== this._view) this._view = next;
  }

  _openRoom(id) {
    this._view = id;
    if (this._config.history) {
      history.pushState(history.state, "", `${location.pathname}${location.search}#${encodeURIComponent(id)}`);
    }
    window.scrollTo({ top: 0 });
  }

  _closeRoom() {
    if (this._config.history && location.hash) {
      history.back();   // popstate setzt die Ansicht zurück
      return;
    }
    this._view = null;
  }

  // ------------------------------------------------------------ Server

  _changed() {
    this._dirty = true;
    this._draft = { ...this._draft };   // neu zeichnen
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._save(), SAVE_DELAY_MS);
  }

  async _save() {
    try {
      const res = await this.hass.callWS({ type: "heating_control/save", config: this._draft });
      this._dirty = false;
      this._draft = clone(res.config);
    } catch (err) {
      this._toast(this._t("save_failed", { error: this._errText(err) }));
    }
  }

  async _ws(msg) {
    try { await this.hass.callWS(msg); return true; }
    catch (err) { this._toast(this._errText(err)); return false; }
  }

  // Fehlermeldungen des Servers haben einen Übersetzungsschlüssel (translations/*.json → exceptions).
  // HA lädt diese Texte in der Sprache des Nutzers; ohne sie bleibt der Text des Servers.
  _loadErrorTexts() {
    const lang = this.hass.locale?.language || this.hass.language;
    if (this._errLang === lang || typeof this.hass.loadBackendTranslation !== "function") return;
    this._errLang = lang;
    this.hass.loadBackendTranslation("exceptions", "heating_control")
      .then((localize) => { this._errLocalize = localize; })
      .catch(() => {});
  }

  _errText(err) {
    if (err && err.translation_key && this._errLocalize) {
      const text = this._errLocalize(
        `component.${err.translation_domain || "heating_control"}.exceptions.${err.translation_key}.message`,
        err.translation_placeholders || {},
      );
      if (text) return text;
    }
    return (err && err.message) || String(err);
  }

  // Meldung unten im Bild wie bei HA
  _toast(message) {
    this.dispatchEvent(new CustomEvent("hass-notification", { detail: { message }, bubbles: true, composed: true }));
  }

  _setManual(room, t) {
    t = clamp(Math.round(t / STEP) * STEP);
    this._pendingManual = { ...this._pendingManual, [room.id]: t };
    clearTimeout(this._manualTimer[room.id]);
    this._manualTimer[room.id] = setTimeout(async () => {
      await this._ws({ type: "heating_control/set_manual", room_id: room.id, temperature: t });
      // Anzeige erst freigeben, wenn kein neuerer Tipp dazwischenkam
      if (this._pendingManual[room.id] === t) {
        const p = { ...this._pendingManual };
        delete p[room.id];
        this._pendingManual = p;
      }
    }, MANUAL_DEBOUNCE_MS);
  }

  _resetManual(room) {
    clearTimeout(this._manualTimer[room.id]);
    const p = { ...this._pendingManual };
    delete p[room.id];
    this._pendingManual = p;
    this._ws({ type: "heating_control/reset_manual", room_id: room.id });
  }

  // ------------------------------------------------------------ Hilfen

  _t(key, vars) { return hcLocalize(this.hass, key, vars); }
  _wd(day) { return this._t(`wd_${day}`); }
  _q(name) { return this._t("quoted", { name }); }

  _dtName(id) { return (this._draft.day_types.find((d) => d.id === id) || { name: id }).name; }
  // Profil, dessen Plan der Raum für `id` nutzt („wie Profil X“, Ketten aufgelöst)
  _src(room, id) {
    const map = room.same_as || {};
    const seen = new Set([id]);
    while (map[id] && !seen.has(map[id])) { id = map[id]; seen.add(id); }
    return id;
  }
  _state(id) { return id && this.hass ? this.hass.states[id] : undefined; }
  _friendly(id) { const s = this._state(id); return (s && s.attributes.friendly_name) || id; }
  _room(id) { return this._draft && this._draft.rooms.find((r) => r.id === id); }
  _rs(room) { return (this._data && this._data.status.rooms || {})[room.id] || {}; }

  get _unit() { return this.hass?.config?.unit_system?.temperature || "°C"; }

  _fmtN(v) {
    if (num(v) == null) return "–";
    const lang = this.hass?.locale?.language || this.hass?.language || hcLang(this.hass);
    return new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(v));
  }
  _fmtT(v) { return num(v) == null ? "–" : `${this._fmtN(v)} ${this._unit}`; }
  _fmtWhen(key) {
    const d = new Date(key);
    if (Number.isNaN(d.getTime())) return key;
    const lang = this.hass?.locale?.language || this.hass?.language || hcLang(this.hass);
    return new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
  }

  _target(room) {
    if (this._pendingManual[room.id] != null) return this._pendingManual[room.id];
    const st = this._rs(room);
    return st.target ?? st.planned ?? null;
  }

  _isManual(room) {
    return this._pendingManual[room.id] != null || this._rs(room).manual != null;
  }

  _roomTemp(room) {
    const st = this._rs(room);
    if (st.current_temperature != null) return st.current_temperature;
    const vals = room.climate_entities.map((id) => this._state(id))
      .filter(Boolean).map((s) => num(s.attributes.current_temperature)).filter((v) => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }

  // Zustand der Thermostate eines Raums
  _roomHw(room) {
    const states = room.climate_entities.map((id) => this._state(id));
    return {
      none: !room.climate_entities.length,
      unavailable: states.filter((s) => !s || s.state === "unavailable").length,
      off: states.length > 0 && states.every((s) => s && s.state === "off"),
      heating: states.some((s) => s && s.attributes.hvac_action === "heating"),
    };
  }

  _roomSub(room) {
    const st = this._rs(room);
    const hw = this._roomHw(room);
    if (hw.none) return this._t("sub_no_thermostat");
    if (hw.off) return this._t("sub_off");
    if (!this._draft.enabled) return this._t("sub_paused");
    if (st.window_open) return this._t("window_open");
    if (this._isManual(room)) return st.next_change ? this._t("sub_manual_until", { time: st.next_change }) : this._t("sub_manual_midnight");
    return st.next_change ? this._t("sub_from", { time: st.next_change, temp: this._fmtT(st.next_temp) }) : this._t("sub_until_midnight");
  }

  _entities(domain, filter) {
    if (!this.hass) return [];
    return Object.keys(this.hass.states).filter((id) => id.startsWith(`${domain}.`))
      .filter((id) => !filter || filter(this.hass.states[id]))
      .filter((id) => !id.startsWith(`${domain}.heating_control`))
      .sort((a, b) => this._friendly(a).localeCompare(this._friendly(b)));
  }

  // ------------------------------------------------------------ Bausteine

  // Auswahlliste im HA-Stil (ha-selector, Typ „select“)
  _select(label, value, options, onChange, extra = {}) {
    return html`<ha-selector
      .hass=${this.hass}
      .label=${label}
      .value=${value === "" || value == null ? NONE : value}
      .selector=${{ select: { mode: "dropdown", options, ...extra } }}
      .required=${true}
      @value-changed=${(e) => onChange(e.detail.value === NONE ? "" : e.detail.value)}
    ></ha-selector>`;
  }

  _switchRow(heading, description, checked, onChange) {
    return html`<ha-settings-row>
      <span slot="heading">${heading}</span>
      ${description ? html`<span slot="description">${description}</span>` : nothing}
      <ha-switch .checked=${!!checked} @change=${(e) => onChange(e.target.checked)}></ha-switch>
    </ha-settings-row>`;
  }

  // Listenzeile im HA-Stil. Eigenes Markup statt ha-md-list: HA 2026.12 hat ha-md-list entfernt,
  // ein unbekanntes Element zerfällt zu Fließtext. o: { start, overline, headline, supporting, end, onClick, cls }
  _row(o) {
    const click = o.onClick;
    return html`<div class="row ${click ? "clickable" : ""} ${o.cls || ""}" role=${click ? "button" : nothing}
        tabindex=${click ? "0" : nothing} @click=${click || nothing}
        @keydown=${click ? (e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); click(e); } } : nothing}>
      ${o.start ? html`<div class="row-start">${o.start}</div>` : nothing}
      <div class="row-text">
        ${o.overline ? html`<div class="row-over">${o.overline}</div>` : nothing}
        <div class="row-head">${o.headline}</div>
        ${o.supporting ? html`<div class="row-sup">${o.supporting}</div>` : nothing}
      </div>
      ${o.end ? html`<div class="row-end">${o.end}</div>` : nothing}
    </div>`;
  }

  // Einstellungszeile: Text links, Eingabefeld rechts (schmal: darunter)
  _fieldRow(heading, description, control) {
    return html`<div class="field-row">
      <div class="field-text">
        <div class="field-head">${heading}</div>
        ${description ? html`<div class="field-desc">${description}</div>` : nothing}
      </div>
      <div class="field-control">${control}</div>
    </div>`;
  }

  _icon(path) { return html`<ha-svg-icon .path=${path}></ha-svg-icon>`; }

  _spinner() {
    return customElements.get("ha-spinner")
      ? html`<ha-spinner size="medium"></ha-spinner>`
      : html`<ha-circular-progress indeterminate></ha-circular-progress>`;
  }

  // ------------------------------------------------------------ Rendern

  render() {
    if (this._error) return html`<ha-alert alert-type="error">${this._error}</ha-alert>`;
    if (!this._draft || !this._data || !this.hass) return html`<div class="loading">${this._spinner()}</div>`;
    const hs = this._config.header_settings;
    const room = this._view ? this._room(this._view) : null;
    let body;
    const editing = this._editing && this.isAdmin;
    if (room) body = editing ? this._renderRoomEdit(room) : this._renderRoomView(room);
    else if (editing) body = this._renderSettings();
    else {
      const s = this._config.sections || ALL_SECTIONS;
      body = html`
        ${this._renderAlerts()}
        ${s.includes("today") || s.includes("week") ? this._renderWeekOverview() : nothing}
        ${s.includes("rooms") ? this._renderRooms() : nothing}`;
    }
    return html`
      ${hs ? nothing : this._renderOwnHeader(room)}
      <div class="stack">${body}</div>
      ${this._renderDialog()}`;
  }

  // Kopfzeile, wenn die Karte auf einem Dashboard liegt (auf der Seite „Heizung“ übernimmt das die Leiste)
  _renderOwnHeader(room) {
    const title = this._editing ? (room ? this._t("edit_room", { room: room.name }) : this._t("settings"))
      : (room ? room.name : (this._config.title ?? this._t("default_title")));
    return html`<div class="own-header ${this._editing ? "edit" : ""}">
      ${room && !this._editing ? html`<ha-icon-button .path=${mdiArrowLeft} .label=${this._t("back")} @click=${() => this._closeRoom()}></ha-icon-button>` : nothing}
      <div class="own-title">${title}</div>
      ${this._editing
        ? html`<ha-button appearance="filled" @click=${() => { this.editing = false; }}>${this._t("done")}</ha-button>`
        : this.isAdmin ? html`<ha-icon-button .path=${mdiPencil} .label=${this._t("edit")} @click=${() => { this.editing = true; }}></ha-icon-button>` : nothing}
    </div>`;
  }

  // ---------- Übersicht

  _renderAlerts() {
    const st = this._data.status;
    return html`
      ${this._draft.enabled ? nothing : html`<ha-alert alert-type="warning" .title=${this._t("paused_title")}>
        ${this._t("paused_text")}
        ${this.isAdmin ? html`<ha-button slot="action" appearance="plain" @click=${() => { this._draft.enabled = true; this._changed(); }}>${this._t("resume")}</ha-button>` : nothing}
      </ha-alert>`}
      ${st.period ? html`<ha-alert alert-type="info" .title=${this._t("period_until", { profile: this._dtName(st.period.day_type), end: this._fmtWhen(st.period.end) })}>
        ${this._t("period_text")}
        <ha-button slot="action" appearance="plain" @click=${() => this._ws({ type: "heating_control/clear_period" })}>${this._t("end_period")}</ha-button>
      </ha-alert>` : nothing}`;
  }

  _renderRooms() {
    if (!this._draft.rooms.length) {
      return html`<ha-card .header=${this._t("rooms")}><div class="card-content secondary">
        ${this._t(this._config.header_settings ? "no_rooms_top" : "no_rooms")}</div></ha-card>`;
    }
    return html`<div class="section-title">${this._t("rooms")}</div>
      <div class="grid">${repeat(this._draft.rooms, (r) => r.id, (r) => this._renderTile(r))}</div>`;
  }

  // Zustand eines Fensterkontakts: "open", "closed", "unavailable" oder "missing"
  _contact(id) {
    const s = this._state(id);
    if (!s) return "missing";
    if (s.state === "on") return "open";
    if (s.state === "off") return "closed";
    return "unavailable";
  }

  // Fensterzustand des Raums: offen, sobald ein Kontakt offen meldet; null ohne Kontakte
  _roomWindow(room) {
    const ids = room.window_sensors || [];
    if (!ids.length) return null;
    const states = ids.map((id) => this._contact(id));
    if (states.includes("open")) return "open";
    if (states.includes("closed")) return "closed";
    return "unavailable";
  }

  _windowIcon(state) {
    const color = state === "open" ? "var(--state-climate-cool-color, #2b9af9)"
      : state === "closed" ? "var(--secondary-text-color)" : "var(--error-color)";
    return html`<ha-svg-icon style="color:${color}"
      .path=${state === "open" ? mdiWindowOpenVariant : mdiWindowClosedVariant}></ha-svg-icon>`;
  }

  _windowText(state) {
    return this._t(state === "open" ? "window_open" : state === "closed" ? "window_closed"
      : state === "missing" ? "not_found" : "unavailable");
  }

  _renderTile(room) {
    const target = this._target(room);
    const hw = this._roomHw(room);
    const st = this._rs(room);
    const manual = this._isManual(room);
    const win = this._roomWindow(room);
    const inactive = hw.off || hw.none || !this._draft.enabled;
    const color = hw.unavailable ? "var(--error-color)" : inactive ? "var(--state-inactive-color, var(--disabled-color))"
      : hw.heating ? "var(--state-climate-heat-color, #ff8100)" : "var(--state-climate-idle-color, var(--secondary-text-color))";
    let badge = nothing;
    if (hw.unavailable) badge = html`<span class="badge" style="--badge-color:var(--error-color)">${this._icon(mdiAlertCircle)}</span>`;
    else if (st.window_open) badge = html`<span class="badge" style="--badge-color:var(--state-climate-cool-color, #2b9af9)">${this._icon(mdiWindowOpenVariant)}</span>`;
    else if (manual) badge = html`<span class="badge" style="--badge-color:var(--primary-color)">${this._icon(mdiHandBackRight)}</span>`;
    return html`<ha-card class="tile ${inactive ? "inactive" : ""} ${win ? "has-win" : ""}" style="--tile-color:${color}"
        @click=${() => this._openRoom(room.id)} tabindex="0" role="button"
        @keydown=${(e) => (e.key === "Enter" || e.key === " ") && this._openRoom(room.id)}>
      <div class="tile-icon">${this._icon(hw.off ? mdiRadiatorOff : mdiRadiator)}${badge}</div>
      <div class="tile-info">
        <div class="tile-name">${room.name}</div>
        <div class="tile-state">${this._fmtT(this._roomTemp(room))} · ${this._t("target_short", { temp: this._fmtT(target) })}</div>
        <div class="tile-sub">${this._roomSub(room)}</div>
      </div>
      ${win ? html`<div class="tile-end" title=${this._windowText(win)} aria-label=${this._windowText(win)}>${this._windowIcon(win)}</div>` : nothing}
    </ha-card>`;
  }

  // Kompakte Übersicht: heutiges Profil und Wochenplan als Matrix (Profile × Wochentage).
  // Profil für heute per Umschalter (ein Tipp), Wochenplan und Zeiträume über das Menü (⋮).
  _renderWeekOverview() {
    const st = this._data.status;
    const period = st.period;
    const upcoming = (st.periods || []).filter((p) => !period || p.start !== period.start);
    let reason;
    if (period) reason = this._t("reason_period", { end: this._fmtWhen(period.end) });
    else if (st.override_active) reason = this._t("reason_override", { profile: this._dtName(st.planned) });
    else if (st.holiday) reason = this._t("holiday");
    else reason = this._t("by_week");
    const options = this._draft.day_types.map((d) => ({ value: d.id, label: d.name }));
    // Bis 4 Profile: Umschalter mit einem Tipp direkt in der Karte, sonst über Dialog
    const oneClick = !period && options.length <= 4 && !!customElements.get("ha-control-select");
    const menu = [
      ...(period || oneClick ? [] : [{ value: "today", label: this._t("profile_today"), icon: mdiCalendarToday }]),
      ...(this.isAdmin ? [{ value: "week", label: this._t("edit_week"), icon: mdiCalendarEdit }] : []),
      { value: "period", label: this._t("plan_period"), icon: mdiCalendarRange },
    ];
    return html`<ha-card class="week-card">
      <div class="card-head">
        <h2>${this._t("profiles")}</h2>
        ${this._menu(menu, (v) => (v === "today" ? this._openTodayDialog() : v === "week" ? this._openWeekDialog() : this._openPeriodDialog()))}
      </div>
      ${oneClick ? html`<div class="today-line"><b>${this._t("today_day", { day: this._wd(st.weekday) })}</b> · ${reason}</div>` : html`<div class="list">${this._row({
        start: html`<div class="today-icon">${this._icon(period ? mdiAirplane : mdiCalendarToday)}</div>`,
        overline: this._t("today_day", { day: this._wd(st.weekday) }),
        headline: html`<span class="today-name">${this._dtName(st.today)}</span>`,
        supporting: reason,
        onClick: period ? null : () => this._openTodayDialog(),
      })}</div>`}
      <div class="card-content">
        ${oneClick ? html`<ha-control-select class="profiles" .options=${options} .value=${st.today}
          @value-changed=${(e) => e.detail.value && e.detail.value !== st.today && this._ws({ type: "heating_control/set_today", day_type: e.detail.value })}></ha-control-select>` : nothing}
        ${this._weekMatrix(this._draft.week, st, false)}
        ${upcoming.length ? html`<div class="list-title">${this._t("planned_periods")}</div>
          <div class="list flush">${upcoming.map((p) => this._row({
            start: this._icon(mdiAirplane),
            headline: this._dtName(p.day_type),
            supporting: this._t("period_range", { start: this._fmtWhen(p.start), end: this._fmtWhen(p.end) }),
            end: html`<ha-icon-button .path=${mdiDeleteOutline} .label=${this._t("delete_period")}
              @click=${() => this._confirm(this._t("delete_period_q"), this._t("delete_period_text", { profile: this._dtName(p.day_type), start: this._fmtWhen(p.start), end: this._fmtWhen(p.end) }), this._t("delete"),
                () => this._ws({ type: "heating_control/clear_period", start: p.start }))}></ha-icon-button>`,
          }))}</div>` : nothing}
      </div>
      ${st.override_active && !period ? html`<div class="card-actions">
        <ha-button appearance="plain" @click=${() => this._ws({ type: "heating_control/set_today", day_type: st.planned })}>${this._t("back_to_week")}</ha-button>
      </div>` : nothing}
    </ha-card>`;
  }

  // Matrix Profile × Wochentage. Anzeige: nur genutzte Profile, heute hervorgehoben, eine
  // Umstellung für heute als Ring. Bearbeiten (im Dialog): alle Profile, Tipp setzt das Profil des Tages.
  _weekMatrix(week, st, editable, onPick) {
    const types = this._draft.day_types.filter((t) => editable || WEEKDAYS.some((w) => week[w] === t.id) || (st && t.id === st.today));
    const today = st?.weekday;
    const cell = (t, w) => {
      const on = week[w] === t.id;
      const isToday = !editable && w === today;
      const effective = isToday && st.today === t.id && st.today !== week[w];
      const cls = `cell ${on ? "on" : ""} ${effective ? "eff" : ""} ${isToday ? "today" : ""} ${isToday && st.today !== week[w] && on ? "replaced" : ""}`;
      const label = `${this._wd(w)}: ${t.name}`;
      return editable
        ? html`<button class=${cls} aria-label=${label} aria-pressed=${on ? "true" : "false"} @click=${() => onPick(w, t.id)}>
            ${on ? this._icon(mdiCheck) : nothing}</button>`
        : html`<span class=${cls} title=${label}></span>`;
    };
    return html`<div class="matrix ${editable ? "editable" : ""}" role=${editable ? "group" : "table"}>
      <span></span>
      ${WEEKDAYS.map((w) => html`<span class="day ${w === today && !editable ? "today" : ""}">${this._wd(w).slice(0, 2)}</span>`)}
      ${types.map((t) => html`<span class="pname">${t.name}</span>${WEEKDAYS.map((w) => cell(t, w))}`)}
    </div>`;
  }

  // Menü (⋮) im HA-Stil; ohne ha-dropdown (ältere HA-Versionen) einfache Knöpfe
  _menu(items, onSelect) {
    if (customElements.get("ha-dropdown")) {
      return html`<ha-dropdown placement="bottom-end" @wa-select=${(e) => onSelect(e.detail.item.value)}>
        <ha-icon-button slot="trigger" .path=${mdiDotsVertical} .label=${this._t("menu")}></ha-icon-button>
        ${items.map((i) => html`<ha-dropdown-item .value=${i.value}><ha-svg-icon slot="icon" .path=${i.icon}></ha-svg-icon>${i.label}</ha-dropdown-item>`)}
      </ha-dropdown>`;
    }
    return html`<div class="menu-fallback">${items.map((i) => html`<ha-icon-button .path=${i.icon} .label=${i.label} title=${i.label} @click=${() => onSelect(i.value)}></ha-icon-button>`)}</div>`;
  }

  // ---------- Raumansicht

  _renderRoomView(room) {
    const st = this._rs(room);
    const target = this._target(room);
    const manual = this._isManual(room);
    const hw = this._roomHw(room);
    const today = this._data.status.today;
    const src = this._src(room, today);
    const profile = this._q(this._dtName(today)) + (src !== today ? this._t("same_as_suffix", { src: this._q(this._dtName(src)) }) : "");
    const controllable = !hw.none && !hw.off;
    let status = nothing;
    if (hw.none) {
      status = html`<ha-alert alert-type="info">${this._t(this._config.header_settings ? "room_no_thermostat_top" : "room_no_thermostat")}</ha-alert>`;
    } else if (hw.off) {
      status = html`<ha-alert alert-type="info">${this._t("all_off")}</ha-alert>`;
    } else if (!this._draft.enabled) {
      status = html`<ha-alert alert-type="warning">${this._t("hc_paused")}</ha-alert>`;
    } else if (st.window_open) {
      status = html`<ha-alert alert-type="info" .title=${this._t("window_open")}>${this._t("window_text")}</ha-alert>`;
    } else if (manual) {
      status = html`<ha-alert alert-type="info" .title=${this._t("manual_title", { temp: this._fmtT(target), until: st.next_change || this._t("midnight") })}>
        ${this._t("manual_then", { profile })}
        <ha-button slot="action" appearance="plain" @click=${() => this._resetManual(room)}>${this._t("back_to_plan")}</ha-button>
      </ha-alert>`;
    }
    const label = manual ? this._t("manual") : this._t("by_plan");
    const step = (d) => this._setManual(room, (this._target(room) ?? 20) + d);
    const slider = customElements.get("ha-control-circular-slider");
    const big = html`<div class="big ${manual ? "manual" : ""}">
        <div class="big-label">${label}</div>
        <div class="big-number">${this._fmtN(target)}<span class="big-unit">${this._unit}</span></div>
        <div class="big-current">${this._icon(hw.heating ? mdiRadiator : mdiRadiator)}${hw.heating ? this._t("heating_dot") : ""}${this._t("current", { temp: this._fmtT(this._roomTemp(room)) })}</div>
      </div>`;
    return html`
      ${status}
      <div class="room-grid"><div class="col">
      <ha-card class="thermostat">
        <div class="dial">
          ${slider ? html`<ha-control-circular-slider
              .value=${target ?? 20} .current=${this._roomTemp(room) ?? undefined}
              .min=${MIN_T} .max=${MAX_T} .step=${STEP} mode="start"
              .disabled=${!controllable}
              .label=${this._t("target_temp")}
              @value-changed=${(e) => this._setManual(room, e.detail.value)}
            ></ha-control-circular-slider>` : nothing}
          ${big}
        </div>
        <div class="dial-buttons">
          <ha-outlined-icon-button .disabled=${!controllable} .label=${this._t("colder")} @click=${() => step(-STEP)}>${this._icon(mdiMinus)}</ha-outlined-icon-button>
          <ha-outlined-icon-button .disabled=${!controllable} .label=${this._t("warmer")} @click=${() => step(STEP)}>${this._icon(mdiPlus)}</ha-outlined-icon-button>
        </div>
        ${!manual && controllable && st.next_change ? html`<div class="secondary center">${this._t("plan_from", { profile, time: st.next_change, temp: this._fmtT(st.next_temp) })}</div>`
          : !manual && controllable ? html`<div class="secondary center">${this._t("plan_midnight", { profile })}</div>` : nothing}
      </ha-card>
      ${room.climate_entities.length ? this._renderThermostats(room) : nothing}
      ${(room.window_sensors || []).length ? this._renderWindows(room) : nothing}
      </div><div class="col">${this._renderEditor(room)}</div></div>`;
  }

  _renderThermostats(room) {
    return html`<ha-card .header=${this._t("thermostats")}>
      <div class="list">${room.climate_entities.map((id) => {
        const s = this._state(id);
        const a = s ? s.attributes : {};
        let text = this._t("not_found");
        if (s && s.state === "unavailable") text = this._t("unavailable");
        else if (s) text = `${this._fmtT(a.current_temperature)} · ${this._t("target_short", { temp: this._fmtT(a.temperature) })}${s.state === "off" ? ` · ${this._t("off")}` : a.hvac_action === "heating" ? ` · ${this._t("heating")}` : ""}`;
        const color = !s || s.state === "unavailable" ? "var(--error-color)"
          : a.hvac_action === "heating" ? "var(--state-climate-heat-color, #ff8100)" : "var(--secondary-text-color)";
        return this._row({
          start: html`<ha-svg-icon style="color:${color}" .path=${s && s.state === "off" ? mdiRadiatorOff : mdiRadiator}></ha-svg-icon>`,
          headline: this._friendly(id),
          supporting: text,
          onClick: () => this._moreInfo(id),
        });
      })}</div>
    </ha-card>`;
  }

  _renderWindows(room) {
    return html`<ha-card .header=${this._t("window")}>
      <div class="list">${room.window_sensors.map((id) => {
        const c = this._contact(id);
        return this._row({
          start: this._windowIcon(c),
          headline: this._friendly(id),
          supporting: this._t(c === "open" ? "contact_open" : c === "closed" ? "contact_closed"
            : c === "missing" ? "not_found" : "unavailable"),
          onClick: () => this._moreInfo(id),
        });
      })}</div>
    </ha-card>`;
  }

  _moreInfo(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  _renderEditor(room) {
    const st = this._data.status;
    const tab = this._tab[room.id] || st.today;
    const src = this._src(room, tab);
    const linked = src !== tab;
    const points = room.schedules[src] || [];
    const tabOptions = this._draft.day_types.map((d) => ({ value: d.id, label: d.id === st.today ? this._t("today_suffix", { name: d.name }) : d.name }));
    // „wie Profil X“: nur Profile anbieten, die nicht (über Umwege) auf dieses Profil zeigen
    const sameOptions = [{ value: NONE, label: this._t("own_plan") }, ...this._draft.day_types
      .filter((d) => d.id !== tab && this._src(room, d.id) !== tab)
      .map((d) => ({ value: d.id, label: this._t("like", { name: d.name }) }))];
    const segs = points.map((p, i) => {
      const start = toMin(p.time), end = i + 1 < points.length ? toMin(points[i + 1].time) : 1440;
      const w = ((end - start) / 1440) * 100;
      return html`<div class="seg" style="width:${w}%;background:${tempColor(p.temp)}" title="${p.time} ${this._fmtT(p.temp)}">${w > 11 ? this._fmtT(p.temp) : ""}</div>`;
    });
    const marker = tab === st.today ? html`<div class="marker" style="left:${(toMin(st.time) / 1440) * 100}%"></div>` : nothing;
    return html`<ha-card .header=${this._t("schedule")}>
      <div class="card-content">
        <div class="row2">
          ${this._select(this._t("profile"), tab, tabOptions, (v) => { if (v) this._tab = { ...this._tab, [room.id]: v }; })}
          ${this.isAdmin && sameOptions.length > 1 ? this._select(this._t("plan"), linked ? room.same_as[tab] : "", sameOptions, (v) => this._setSameAs(room, tab, v)) : nothing}
        </div>
        <div class="timeline">${segs}${marker}</div>
        <div class="ticks"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
        ${linked ? html`<div class="secondary">${this._t("linked_text", { room: room.name, profile: this._q(this._dtName(tab)), src: this._q(this._dtName(src)) })}</div>` : html`
          <div class="points">${points.map((p, i) => (this.isAdmin ? this._renderPoint(room, points, p, i)
            : html`<div class="pt"><div class="pt-time">${p.time}</div><div class="pt-temp" style="--pt-color:${tempColor(p.temp)}"><span>${this._fmtT(p.temp)}</span></div></div>`))}</div>`}
      </div>
      ${this.isAdmin ? html`<div class="card-actions">
        ${linked
          ? html`<ha-button appearance="plain" @click=${() => { this._tab = { ...this._tab, [room.id]: src }; }}>${this._t("edit_plan", { profile: this._q(this._dtName(src)) })}</ha-button>`
          : html`<ha-button appearance="plain" @click=${() => this._addPoint(points)}>
              <ha-svg-icon slot="start" .path=${mdiPlaylistPlus}></ha-svg-icon>${this._t("time_point")}</ha-button>
            <ha-button appearance="plain" @click=${() => this._openCopyDialog(room, tab)}>
              <ha-svg-icon slot="start" .path=${mdiContentCopy}></ha-svg-icon>${this._t("copy")}</ha-button>`}
      </div>` : nothing}
    </ha-card>`;
  }

  _renderPoint(room, points, p, i) {
    const first = i === 0;
    const setTime = (v) => {
      const t = (v || "").slice(0, 5);
      if (!/^\d\d:\d\d$/.test(t) || t === p.time) return;
      if (t === "00:00" || points.some((q, j) => j !== i && q.time === t)) {
        this._toast(this._t("time_invalid"));
        this._draft = { ...this._draft };
        return;
      }
      p.time = t;
      points.sort((x, y) => toMin(x.time) - toMin(y.time));
      this._changed();
    };
    return html`<div class="pt">
      <div class="pt-time">
        <ha-selector .hass=${this.hass} .selector=${{ time: { no_second: true } }} .value=${`${p.time}:00`}
          .disabled=${first} .required=${true} @value-changed=${(e) => setTime(e.detail.value)}></ha-selector>
      </div>
      <div class="pt-temp" style="--pt-color:${tempColor(p.temp)}">
        <ha-icon-button .path=${mdiMinus} .label=${this._t("colder")} @click=${() => { p.temp = clamp(p.temp - STEP); this._changed(); }}></ha-icon-button>
        <span>${this._fmtT(p.temp)}</span>
        <ha-icon-button .path=${mdiPlus} .label=${this._t("warmer")} @click=${() => { p.temp = clamp(p.temp + STEP); this._changed(); }}></ha-icon-button>
      </div>
      ${first ? html`<span class="pt-del"></span>` : html`<ha-icon-button class="pt-del" .path=${mdiDeleteOutline} .label=${this._t("delete_point")}
        @click=${() => { points.splice(i, 1); this._changed(); }}></ha-icon-button>`}
    </div>`;
  }

  _addPoint(pts) {
    // In die größte Lücke einfügen
    let best = { gap: -1, at: 0, temp: 20 };
    pts.forEach((p, j) => {
      const start = toMin(p.time), end = j + 1 < pts.length ? toMin(pts[j + 1].time) : 1440;
      if (end - start > best.gap) best = { gap: end - start, at: start + Math.floor((end - start) / 2 / 15) * 15, temp: p.temp };
    });
    if (best.gap < 30) return;
    pts.push({ time: `${pad2(Math.floor(best.at / 60))}:${pad2(best.at % 60)}`, temp: best.temp });
    pts.sort((x, y) => toMin(x.time) - toMin(y.time));
    this._changed();
  }

  _setSameAs(room, tab, v) {
    room.same_as = { ...(room.same_as || {}) };
    if (v) room.same_as[tab] = v;
    else delete room.same_as[tab];
    this._changed();
  }

  // ---------- Bearbeiten: Raum

  _renderRoomEdit(r) {
    // Thermostate, die schon einem anderen Raum gehören, nicht anbieten
    const used = new Set(this._draft.rooms.filter((o) => o.id !== r.id)
      .flatMap((o) => [...o.climate_entities, o.wall_thermostat].filter(Boolean)));
    const climates = this._entities("climate").filter((id) => !used.has(id));
    const opt = (id) => ({ value: id, label: this._friendly(id) });
    const trvOptions = climates.filter((id) => id !== r.wall_thermostat).map(opt);
    const wallOptions = [{ value: NONE, label: this._t("none") }, ...climates.filter((id) => !r.climate_entities.includes(id)).map(opt)];
    const temps = this._entities("sensor", (s) => s.attributes.device_class === "temperature"
      || ["°C", "°F"].includes(s.attributes.unit_of_measurement));
    const sensorOptions = [{ value: NONE, label: this._t("sensor_trv") },
      ...[...(r.wall_thermostat ? [r.wall_thermostat] : []), ...temps].map(opt)];
    const contacts = this._entities("binary_sensor", (s) =>
      ["window", "door", "opening", "garage_door"].includes(s.attributes.device_class));
    const winIds = [...new Set([...(r.window_sensors || []), ...contacts])];
    return html`
      <ha-card .header=${this._t("room")}>
        <div class="card-content form">
          <ha-selector .hass=${this.hass} .label=${this._t("name")} .selector=${{ text: {} }} .value=${r.name} .required=${true}
            @value-changed=${(e) => { const v = (e.detail.value || "").trim(); if (v) { r.name = v; this._changed(); } }}></ha-selector>
        </div>
      </ha-card>
      <ha-card .header=${this._t("trvs")}>
        <div class="card-content form">
          ${trvOptions.length ? this._select("", r.climate_entities, trvOptions, (v) => {
            r.climate_entities = Array.isArray(v) ? v : []; this._changed();
          }, { multiple: true, mode: "list" }) : html`<div class="secondary">${this._t("no_free_trvs")}</div>`}
        </div>
      </ha-card>
      <ha-card .header=${this._t("temperature")}>
        <div class="card-content form">
          ${this._select(this._t("wall_thermostat"), r.wall_thermostat || "", wallOptions, (v) => {
            r.wall_thermostat = v || null;
            if (r.temp_sensor && r.temp_sensor.startsWith("climate.") && r.temp_sensor !== r.wall_thermostat) r.temp_sensor = null;
            this._changed();
          })}
          <div class="secondary">${this._t("wall_hint")}</div>
          ${this._select(this._t("room_temp_from"), r.temp_sensor || "", sensorOptions, (v) => {
            r.temp_sensor = v || null; r.external_sensor = !!r.temp_sensor; this._changed();
          })}
        </div>
        ${r.temp_sensor ? this._switchRow(this._t("external_sensor"), this._t("external_hint"),
          r.external_sensor, (v) => { r.external_sensor = v; this._changed(); }) : nothing}
      </ha-card>
      <ha-card .header=${this._t("window_contacts")}>
        <div class="card-content form">
          ${winIds.length ? html`
            <div class="secondary">${this._t("window_contacts_hint")}</div>
            ${this._select("", r.window_sensors || [], winIds.map(opt), (v) => {
              r.window_sensors = Array.isArray(v) ? v : []; this._changed();
            }, { multiple: true, mode: "list" })}`
          : html`<div class="secondary">${this._t("no_contacts")}</div>`}
        </div>
        ${(r.window_sensors || []).length ? this._fieldRow(this._t("room_window_delay"),
          this._t("room_window_delay_hint", { s: this._draft.window_delay ?? 60 }),
          html`<ha-selector .hass=${this.hass}
            .selector=${{ number: { min: 0, max: 600, step: 10, mode: "box", unit_of_measurement: "s" } }}
            .value=${r.window_delay ?? undefined}
            @value-changed=${(e) => {
              const v = num(e.detail.value);
              if (v == null) { r.window_delay = null; this._changed(); }
              else if (v >= 0 && v <= 600) { r.window_delay = v; this._changed(); }
            }}></ha-selector>`) : nothing}
      </ha-card>
      <ha-card>
        <div class="card-actions danger-actions">
          <ha-button variant="danger" appearance="plain" @click=${() => this._confirm(this._t("delete_room_q", { room: r.name }),
            this._t("delete_room_text"), this._t("delete"), () => {
              this._draft.rooms = this._draft.rooms.filter((x) => x !== r);
              this._editing = false;
              this._closeRoom();
              this._changed();
            })}>
            <ha-svg-icon slot="start" .path=${mdiDeleteOutline}></ha-svg-icon>${this._t("delete_room")}</ha-button>
        </div>
      </ha-card>`;
  }

  // ---------- Bearbeiten: allgemeine Einstellungen

  _renderSettings() {
    const d = this._draft;
    // Nur Sensoren der Integration „Workday“ anbieten (plus den bisher gewählten).
    const binaries = this._entities("binary_sensor").filter((id) =>
      id === d.workday_entity || this.hass.entities?.[id]?.platform === "workday");
    const dtOptions = d.day_types.map((t) => ({ value: t.id, label: t.name }));
    const addRow = (icon, label, onClick) => this._row({
      cls: "add-row", start: this._icon(icon), headline: label, onClick,
    });
    return html`
      <ha-card .header=${this._t("rooms")}>
        <div class="list">
          ${d.rooms.map((r) => this._row({
            start: this._icon(mdiRadiator),
            headline: r.name,
            supporting: [
              this._t(r.climate_entities.length === 1 ? "thermostat_one" : "thermostat_many", { n: r.climate_entities.length }),
              ...(r.wall_thermostat ? [this._t("wall_thermostat")] : []),
              ...(r.temp_sensor ? [this._t("sensor")] : []),
              ...((r.window_sensors || []).length ? [this._t("window_contact")] : []),
            ].join(" · "),
            end: html`<ha-icon-next></ha-icon-next>`,
            onClick: () => this._openRoom(r.id),
          }))}
          ${addRow(mdiHomePlus, this._t("add_room"), () => this._openNameDialog("room"))}
        </div>
      </ha-card>
      <ha-card .header=${this._t("profiles")}>
        <div class="list">
          ${d.day_types.map((t, i) => this._row({
            headline: t.name,
            supporting: WEEKDAYS.filter((w) => d.week[w] === t.id).map((w) => this._wd(w).slice(0, 2)).join(", ") || this._t("no_weekday"),
            end: html`<ha-icon-next></ha-icon-next>`,
            onClick: () => this._openNameDialog("rename", i),
          }))}
          ${addRow(mdiPlus, this._t("add_profile"), () => this._openNameDialog("daytype"))}
        </div>
      </ha-card>
      <ha-card .header=${this._t("holidays")}>
        ${this._fieldRow(this._t("workday_sensor"), binaries.length ? null : this._t("no_workday"),
          this._select("", d.workday_entity || "",
            [{ value: NONE, label: this._t("no_holiday_sensor") }, ...binaries.map((id) => ({ value: id, label: this._friendly(id) }))],
            (v) => { d.workday_entity = v || null; this._changed(); }))}
        ${this._fieldRow(this._t("holiday_profile"), null,
          this._select("", d.holiday_day_type, dtOptions,
            (v) => { if (v) { d.holiday_day_type = v; this._changed(); } }))}
      </ha-card>
      <ha-card .header=${this._t("window")}>
        ${this._switchRow(this._t("trv_detection"), this._t("trv_detection_hint"),
          d.trv_window_detection, (v) => { d.trv_window_detection = v; this._changed(); })}
        ${this._fieldRow(this._t("window_temp"), this._t("window_temp_hint"),
          html`<ha-selector .hass=${this.hass}
            .selector=${{ number: { min: MIN_T, max: MAX_T, step: STEP, mode: "box", unit_of_measurement: this._unit } }}
            .value=${d.window_temp ?? 7}
            @value-changed=${(e) => { const v = num(e.detail.value); if (v != null && v >= MIN_T && v <= MAX_T) { d.window_temp = v; this._changed(); } }}></ha-selector>`)}
        ${this._fieldRow(this._t("window_delay"), null,
          html`<ha-selector .hass=${this.hass}
            .selector=${{ number: { min: 0, max: 600, step: 10, mode: "box", unit_of_measurement: "s" } }}
            .value=${d.window_delay ?? 60}
            @value-changed=${(e) => { const v = num(e.detail.value); if (v != null && v >= 0 && v <= 600) { d.window_delay = v; this._changed(); } }}></ha-selector>`)}
      </ha-card>
      <ha-card .header=${this._t("general")}>
        ${this._switchRow(this._t("active"), this._t("active_hint"),
          d.enabled, (v) => { d.enabled = v; this._changed(); })}
      </ha-card>`;
  }

  _deleteDayType(i) {
    const d = this._draft;
    const gone = d.day_types[i];
    this._confirm(this._t("delete_profile_q", { name: gone.name }), this._t("delete_profile_text"), this._t("delete"), () => {
      d.day_types.splice(i, 1);
      const fallback = d.day_types[0].id;
      for (const w of WEEKDAYS) if (d.week[w] === gone.id) d.week[w] = fallback;
      if (d.holiday_day_type === gone.id) d.holiday_day_type = fallback;
      if (d.override && d.override.day_type === gone.id) d.override = null;
      for (const r of d.rooms) {
        delete r.schedules[gone.id];
        // „wie Profil“ auf das gelöschte Profil endet, der Raum nutzt wieder den eigenen Plan
        for (const [k, v] of Object.entries(r.same_as || {})) if (k === gone.id || v === gone.id) delete r.same_as[k];
      }
      const tab = { ...this._tab };
      for (const k of Object.keys(tab)) if (tab[k] === gone.id) delete tab[k];
      this._tab = tab;
      this._changed();
    });
  }

  // ------------------------------------------------------------ Dialoge

  _confirm(title, text, confirmText, onConfirm) {
    this._dialog = { kind: "confirm", title, text, confirmText, onConfirm };
  }

  _openNameDialog(mode, index) {
    const titles = { room: this._t("add_room"), daytype: this._t("add_profile"), rename: this._t("edit_profile") };
    const value = mode === "rename" ? this._draft.day_types[index].name : "";
    this._dialog = { kind: "name", mode, index, title: titles[mode], value };
  }

  _openPeriodDialog() {
    const start = new Date();
    start.setSeconds(0, 0);
    const end = new Date(start.getTime() + 7 * 864e5);
    const away = this._draft.day_types.find((d) => d.id === "abwesend") || this._draft.day_types[0];
    this._dialog = { kind: "period", title: this._t("plan_period"), start: localKey(start), end: localKey(end), day_type: away.id };
  }

  _openTodayDialog() {
    this._dialog = { kind: "today", title: this._t("profile_today") };
  }

  _openWeekDialog() {
    this._dialog = { kind: "week", title: this._t("week"), week: { ...this._draft.week } };
  }

  _openCopyDialog(room, tab) {
    const options = [
      ...this._draft.day_types.filter((d) => d.id !== tab).map((d) => ({ value: `t:${d.id}`, label: this._t("copy_profile_opt", { profile: d.name, room: room.name }) })),
      ...this._draft.rooms.filter((r) => r.id !== room.id).map((r) => ({ value: `r:${r.id}`, label: this._t("copy_room_opt", { profile: this._dtName(tab), room: r.name }) })),
    ];
    this._dialog = { kind: "copy", title: this._t("copy_title", { profile: this._dtName(tab) }), room, tab, options, value: options[0]?.value || "" };
  }

  _closeDialog() { this._dialog = null; }

  _submitDialog() {
    const g = this._dialog;
    const d = this._draft;
    if (!g) return;
    if (g.kind === "confirm") {
      this._dialog = null;
      g.onConfirm();
      return;
    }
    if (g.kind === "name") {
      const name = (g.value || "").trim();
      if (!name) return;
      if (g.mode === "rename") d.day_types[g.index].name = name;
      else if (g.mode === "room") {
        const id = slug(name, new Set(d.rooms.map((r) => r.id)));
        d.rooms.push({ id, name, climate_entities: [], temp_sensor: null, wall_thermostat: null, external_sensor: false, window_sensors: [], schedules: {}, same_as: {} });
        this._openRoom(id);
      } else {
        const id = slug(name, new Set(d.day_types.map((t) => t.id)));
        d.day_types.push({ id, name });
        // Neues Profil startet als Kopie des heutigen Plans
        const today = this._data.status.today;
        for (const r of d.rooms) r.schedules[id] = clone(r.schedules[this._src(r, today)] || [{ time: "00:00", temp: 18 }]);
      }
      this._dialog = null;
      this._changed();
      return;
    }
    if (g.kind === "period") {
      if (!g.start || !g.end || g.end <= g.start) { this._toast(this._t("end_after_start")); return; }
      this._ws({ type: "heating_control/set_period", start: g.start, end: g.end, day_type: g.day_type })
        .then((ok) => { if (ok) this._dialog = null; });
      return;
    }
    if (g.kind === "week") {
      this._draft.week = { ...g.week };
      this._dialog = null;
      this._changed();
      return;
    }
    if (g.kind === "copy") {
      const v = g.value;
      if (!v) return;
      const room = g.room;
      let src;
      if (v.startsWith("t:")) src = room.schedules[this._src(room, v.slice(2))];
      else { const other = this._room(v.slice(2)); src = other.schedules[this._src(other, g.tab)]; }
      if (src) room.schedules[g.tab] = clone(src);
      this._dialog = null;
      this._changed();
    }
  }

  // Datum und Uhrzeit (ohne Sekunden) für den Zeitraum-Dialog, Wert als „JJJJ-MM-TTTHH:MM“
  _dateTime(label, key, value) {
    const [date, time] = value.split("T");
    const set = (d, t) => { this._dialog = { ...this._dialog, [key]: `${d}T${t.slice(0, 5)}` }; };
    return html`<div class="dt">
      <ha-selector .hass=${this.hass} .label=${label} .selector=${{ date: {} }} .value=${date} .required=${true}
        @value-changed=${(e) => e.detail.value && set(e.detail.value, time)}></ha-selector>
      <ha-selector .hass=${this.hass} .selector=${{ time: { no_second: true } }} .value=${`${time}:00`} .required=${true}
        @value-changed=${(e) => e.detail.value && set(date, e.detail.value)}></ha-selector>
    </div>`;
  }

  _renderDialog() {
    const g = this._dialog;
    if (!g) return nothing;
    const upd = (k) => (e) => { this._dialog = { ...this._dialog, [k]: e.detail ? e.detail.value : e.target.value }; };
    let content, confirm = this._t("save"), danger = false, noActions = false;
    if (g.kind === "confirm") {
      content = html`<p>${g.text}</p>`;
      confirm = g.confirmText;
      danger = true;
    } else if (g.kind === "name") {
      content = html`<ha-selector .hass=${this.hass} .label=${this._t("name")} .selector=${{ text: {} }} .value=${g.value}
        @value-changed=${upd("value")} @keydown=${(e) => e.key === "Enter" && this._submitDialog()}></ha-selector>
        ${g.mode === "daytype" ? html`<p class="secondary">${this._t("new_profile_hint")}</p>` : nothing}`;
      confirm = g.mode === "rename" ? this._t("save") : this._t("add");
    } else if (g.kind === "period") {
      content = html`
        <p class="secondary">${this._t("period_hint")}</p>
        ${this._select(this._t("profile"), g.day_type, this._draft.day_types.map((t) => ({ value: t.id, label: t.name })), (v) => { if (v) this._dialog = { ...this._dialog, day_type: v }; })}
        ${this._dateTime(this._t("from"), "start", g.start)}
        ${this._dateTime(this._t("to"), "end", g.end)}`;
    } else if (g.kind === "today") {
      const st = this._data.status;
      content = html`<p class="secondary">${this._t("today_hint")}</p>
        <div class="list pick">${this._draft.day_types.map((t) => this._row({
          headline: t.name,
          supporting: t.id === st.planned ? (st.holiday ? this._t("holiday") : this._t("by_week")) : null,
          end: t.id === st.today ? html`<ha-svg-icon class="checked" .path=${mdiCheck}></ha-svg-icon>` : null,
          onClick: () => { this._dialog = null; if (t.id !== st.today) this._ws({ type: "heating_control/set_today", day_type: t.id }); },
        }))}</div>`;
      noActions = true;
    } else if (g.kind === "week") {
      content = html`<p class="secondary">${this._t("week_hint")}</p>
        ${this._weekMatrix(g.week, null, true, (w, id) => { this._dialog = { ...g, week: { ...g.week, [w]: id } }; })}`;
    } else if (g.kind === "copy") {
      content = html`${this._select(this._t("source"), g.value, g.options, (v) => { this._dialog = { ...this._dialog, value: v }; })}
        <p class="secondary">${this._t("replace_hint")}</p>`;
      confirm = this._t("copy");
    }
    return html`<div class="scrim" @click=${() => this._closeDialog()}></div>
      <dialog @keydown=${(e) => e.key === "Escape" && this._closeDialog()} @close=${() => this._closeDialog()} @cancel=${(e) => { e.preventDefault(); this._closeDialog(); }}>
      <div class="dlg-head">
        <h2>${g.title}</h2>
        <ha-icon-button .path=${mdiClose} .label=${this._t("close")} @click=${() => this._closeDialog()}></ha-icon-button>
      </div>
      <div class="dlg-content">${content}</div>
      ${noActions ? html`<div class="dlg-end"></div>` : html`<div class="dlg-actions">
        ${g.kind === "name" && g.mode === "rename" && this._draft.day_types.length > 1
          ? html`<ha-button class="dlg-delete" appearance="plain" variant="danger" @click=${() => this._deleteDayType(g.index)}>${this._t("delete_profile")}</ha-button>`
          : nothing}
        <ha-button appearance="plain" @click=${() => this._closeDialog()}>${this._t("cancel")}</ha-button>
        <ha-button appearance="filled" variant=${danger ? "danger" : "brand"} @click=${() => this._submitDialog()}>${confirm}</ha-button>
      </div>`}
    </dialog>`;
  }

  static styles = css`
    :host { display: block; container-type: inline-size; }
    .room-grid, .col { display: flex; flex-direction: column; gap: var(--hc-gap, 16px); }
    /* Breite Ansicht: Regler und Thermostate links, Heizplan rechts */
    @container (min-width: 820px) {
      .room-grid { display: grid; grid-template-columns: minmax(300px, 380px) 1fr; align-items: start; }
    }
    ha-alert ha-button[slot="action"] { min-width: max-content; }
    .stack { display: flex; flex-direction: column; gap: var(--hc-gap, 16px); }
    .loading { display: flex; justify-content: center; padding: 48px 0; }
    ha-card { overflow: hidden; }
    ha-alert { display: block; }
    .card-content { padding: 0 16px 16px; }
    ha-card:not([header]) > .card-content:first-child { padding-top: 16px; }
    .card-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; padding: 4px 8px 8px;
      border-top: 1px solid var(--divider-color); }
    .danger-actions { border-top: none; justify-content: flex-start; padding: 8px; }
    .secondary { color: var(--secondary-text-color); font-size: var(--ha-font-size-s, 12px); line-height: 1.5; margin-top: 8px; }
    .center { text-align: center; padding: 0 16px 16px; margin: 0; }
    .section-title { font-size: var(--ha-font-size-l, 16px); font-weight: var(--ha-font-weight-medium, 500);
      color: var(--primary-text-color); margin: 8px 4px -8px; }
    .list-title { font-size: var(--ha-font-size-m, 14px); font-weight: var(--ha-font-weight-medium, 500); margin-top: 16px; }
    /* Listenzeilen (eigenes Markup, sieht aus wie die Listen in den HA-Einstellungen) */
    .list { display: flex; flex-direction: column; padding-bottom: 8px; }
    .list.flush { margin: 0 -16px; padding-bottom: 0; }
    .row { position: relative; display: flex; align-items: center; gap: 16px; min-height: 56px; box-sizing: border-box;
      padding: 8px 16px; color: var(--primary-text-color); outline: none; -webkit-tap-highlight-color: transparent; }
    .row.clickable { cursor: pointer; }
    .row.clickable::before { content: ""; position: absolute; inset: 0; background: var(--primary-text-color);
      opacity: 0; transition: opacity 15ms linear; pointer-events: none; }
    .row.clickable:hover::before { opacity: .04; }
    .row.clickable:active::before { opacity: .12; }
    .row.clickable:focus-visible::before { opacity: .12; }
    .row-start { flex: none; display: flex; align-items: center; justify-content: center; min-width: 24px;
      color: var(--state-icon-color, var(--secondary-text-color)); }
    .row-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .row-over { font-size: var(--ha-font-size-s, 12px); color: var(--secondary-text-color); line-height: 16px; }
    .row-head { font-size: var(--ha-font-size-m, 14px); line-height: 20px; overflow: hidden; text-overflow: ellipsis; }
    .row-sup { font-size: var(--ha-font-size-s, 12px); line-height: 16px; color: var(--secondary-text-color);
      overflow: hidden; text-overflow: ellipsis; }
    .row-end { flex: none; display: flex; align-items: center; color: var(--secondary-text-color); margin-right: -4px; }
    .row-end ha-icon-button { margin: -8px -8px -8px 0; }
    .add-row, .add-row .row-start { color: var(--primary-color); }
    .add-row .row-head { font-weight: var(--ha-font-weight-medium, 500); }
    /* Einstellungszeile: Beschreibung links, Feld rechts; schmal untereinander */
    .field-row { display: flex; align-items: center; gap: 8px 16px; padding: 8px 16px; min-height: 56px; flex-wrap: wrap; }
    .field-row:last-child { padding-bottom: 16px; }
    .field-text { flex: 1 1 240px; min-width: 0; }
    .field-head { font-size: var(--ha-font-size-m, 14px); line-height: 20px; }
    .field-desc { font-size: var(--ha-font-size-s, 12px); line-height: 16px; color: var(--secondary-text-color); margin-top: 2px; }
    .field-control { flex: 1 1 220px; max-width: 320px; }
    .field-control ha-selector { display: block; }
    @container (max-width: 520px) { .field-control { max-width: none; } }
    ha-settings-row { padding: 0 16px; }
    .form { display: flex; flex-direction: column; gap: 16px; }
    .form > .secondary { margin-top: -8px; }

    /* Kopfzeile auf Dashboards */
    .own-header { display: flex; align-items: center; gap: 4px; min-height: 48px; margin-bottom: 8px; }
    .own-title { flex: 1; font-size: var(--ha-font-size-xl, 20px); padding-left: 4px; }
    .own-header.edit .own-title { color: var(--primary-color); }


    /* Raumkacheln im Stil der HA-Kachelkarte */
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--hc-gap, 16px); }
    .tile { position: relative; display: flex; align-items: center; gap: 12px; padding: 12px; cursor: pointer; min-width: 0; }
    .tile:focus-visible { outline: 2px solid var(--primary-color); outline-offset: -2px; }
    .tile-icon { position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%;
      display: flex; align-items: center; justify-content: center; color: var(--tile-color);
      background: color-mix(in srgb, var(--tile-color) 20%, transparent); }
    .tile-icon > ha-svg-icon { --mdc-icon-size: 24px; }
    .badge { position: absolute; top: -4px; right: -4px; width: 18px; height: 18px; border-radius: 50%;
      display: flex; align-items: center; justify-content: center; background: var(--badge-color);
      color: var(--text-primary-color, #fff); }
    .badge ha-svg-icon { --mdc-icon-size: 12px; }
    .tile-info { min-width: 0; flex: 1; }
    /* Fenster-Symbol rechts oben, damit alle Kacheln gleich hoch bleiben */
    .tile-end { position: absolute; top: 12px; right: 12px; display: flex; color: var(--secondary-text-color); }
    .tile-end ha-svg-icon { --mdc-icon-size: 20px; }
    .tile.has-win .tile-info { padding-right: 20px; }
    .tile-name { font-size: var(--ha-font-size-m, 14px); font-weight: var(--ha-font-weight-medium, 500); line-height: 20px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tile-state, .tile-sub { font-size: var(--ha-font-size-s, 12px); line-height: 16px; color: var(--primary-text-color);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tile-sub { color: var(--secondary-text-color); }
    .tile.inactive .tile-state { color: var(--secondary-text-color); }

    /* Profile: heute und Wochenplan */
    .card-head { display: flex; align-items: center; gap: 8px; padding: 12px 4px 0 16px; }
    .card-head h2 { flex: 1; margin: 0; font-size: var(--ha-card-header-font-size, var(--ha-font-size-2xl, 24px));
      font-weight: var(--ha-font-weight-normal, 400); line-height: 48px; color: var(--ha-card-header-color, var(--primary-text-color)); }
    .menu-fallback { display: flex; }
    .today-line { padding: 4px 16px 12px; color: var(--secondary-text-color); font-size: var(--ha-font-size-m, 14px); }
    .today-line b { color: var(--primary-text-color); font-weight: var(--ha-font-weight-medium, 500); }
    ha-control-select.profiles { display: block; margin-bottom: 20px; --control-select-thickness: 48px;
      --control-select-border-radius: var(--ha-border-radius-lg, 12px); --control-select-color: var(--primary-color); width: 100%; }
    .today-icon { width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
      color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 20%, transparent); }
    .today-name { font-size: var(--ha-font-size-l, 16px); font-weight: var(--ha-font-weight-medium, 500); }
    .matrix { display: grid; grid-template-columns: auto repeat(7, minmax(26px, 1fr)); align-items: center; max-width: 480px;
      row-gap: 6px; column-gap: 2px; justify-items: center; }
    .matrix .day { font-size: var(--ha-font-size-s, 12px); color: var(--secondary-text-color); line-height: 24px; width: 100%;
      text-align: center; border-radius: 12px; }
    .matrix .day.today { color: var(--text-primary-color, #fff); background: var(--primary-color); font-weight: var(--ha-font-weight-medium, 500); }
    .matrix .pname { justify-self: start; max-width: 100%; font-size: var(--ha-font-size-m, 14px); overflow: hidden;
      text-overflow: ellipsis; white-space: nowrap; padding-right: 8px; }
    .cell { width: 14px; height: 14px; border-radius: 50%; background: var(--divider-color); box-sizing: border-box; }
    .cell.on { width: 22px; height: 22px; background: color-mix(in srgb, var(--primary-color) 45%, transparent); }
    .cell.today.on { background: var(--primary-color); }
    .cell.today.replaced { background: transparent; border: 2px dashed color-mix(in srgb, var(--primary-color) 60%, transparent); }
    .cell.eff { width: 22px; height: 22px; background: var(--primary-color); }
    .matrix.editable { row-gap: 4px; }
    .matrix.editable .cell { all: unset; box-sizing: border-box; width: 32px; height: 32px; border-radius: 50%; cursor: pointer;
      display: flex; align-items: center; justify-content: center; border: 2px solid var(--outline-color, var(--divider-color)); }
    .matrix.editable .cell.on { background: var(--primary-color); border-color: var(--primary-color); color: var(--text-primary-color, #fff); }
    .matrix.editable .cell:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
    .matrix.editable .cell ha-svg-icon { --mdc-icon-size: 18px; }
    .list.pick { margin: 0 -24px; padding-bottom: 0; }
    .list.pick .row { padding: 8px 24px; }
    .checked { color: var(--primary-color); }
    .dlg-end { height: 16px; }

    /* Raumansicht: Thermostat */
    .thermostat { padding: 16px 0 0; }
    .dial { position: relative; width: 100%; max-width: 320px; margin: 0 auto; aspect-ratio: 1; }
    .dial ha-control-circular-slider { width: 100%; height: 100%;
      --control-circular-slider-color: var(--state-climate-heat-color, #ff8100);
      --control-circular-slider-low-color: var(--state-climate-heat-color, #ff8100); }
    .big { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
      pointer-events: none; }
    .big-label { font-size: var(--ha-font-size-l, 16px); color: var(--secondary-text-color); }
    .big.manual .big-label { color: var(--primary-color); font-weight: var(--ha-font-weight-medium, 500); }
    .big-number { font-size: 57px; line-height: 64px; font-weight: var(--ha-font-weight-normal, 400); }
    .big-unit { font-size: 22px; vertical-align: top; margin-left: 2px; line-height: 40px; }
    .big-current { display: flex; align-items: center; gap: 4px; font-size: var(--ha-font-size-m, 14px); color: var(--secondary-text-color); }
    .big-current ha-svg-icon { --mdc-icon-size: 16px; display: none; }
    .dial-buttons { display: flex; justify-content: center; gap: 24px; margin: -32px 0 16px; position: relative; }
    .dial-buttons ha-outlined-icon-button { --md-outlined-icon-button-container-width: 48px; --md-outlined-icon-button-container-height: 48px; }

    /* Heizplan */
    .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .timeline { position: relative; display: flex; height: 32px; border-radius: var(--ha-border-radius-md, 8px); overflow: hidden; margin-top: 16px; }
    .seg { display: flex; align-items: center; justify-content: center; color: #fff; font-size: var(--ha-font-size-s, 12px);
      text-shadow: 0 0 2px rgba(0, 0, 0, .4); overflow: hidden; white-space: nowrap; }
    .marker { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--primary-text-color); }
    .ticks { display: flex; justify-content: space-between; font-size: var(--ha-font-size-xs, 10px); color: var(--secondary-text-color); margin: 2px 0 8px; }
    .points { display: flex; flex-direction: column; gap: 8px; }
    .pt { display: flex; align-items: center; gap: 8px; }
    .pt-time { flex: 0 1 190px; min-width: 0; }
    .pt-temp { display: flex; align-items: center; border: 1px solid var(--outline-color, var(--divider-color)); border-radius: 24px; }
    .pt-temp span { min-width: 4.2em; text-align: center; font-weight: var(--ha-font-weight-medium, 500);
      border-bottom: 3px solid var(--pt-color); line-height: 24px; }
    .pt-del { width: 48px; flex: none; }

    /* Dialog im Stil der HA-Dialoge */
    dialog { border: none; padding: 0; width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 64px);
      border-radius: var(--ha-dialog-border-radius, 28px); background: var(--ha-dialog-surface-background, var(--card-background-color, #fff));
      color: var(--primary-text-color); box-shadow: var(--dialog-box-shadow, 0 8px 24px rgba(0, 0, 0, .3)); overflow: visible; }
    dialog[open] { position: fixed; inset: 0; margin: auto; height: fit-content; z-index: 6; outline: none; }
    .scrim { position: fixed; inset: 0; z-index: 5; background: var(--mdc-dialog-scrim-color, rgba(0, 0, 0, .32)); }
    .dt { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .dlg-head { display: flex; align-items: center; gap: 8px; padding: 12px 12px 0 24px; }
    .dlg-head h2 { flex: 1; margin: 0; font-size: var(--ha-font-size-2xl, 24px); font-weight: var(--ha-font-weight-normal, 400); line-height: 32px; }
    .dlg-content { padding: 8px 24px 8px; display: flex; flex-direction: column; gap: 16px; }
    .dlg-content p { margin: 0; }
    .dlg-actions { display: flex; justify-content: flex-end; gap: 8px; padding: 16px 24px 24px; }
    .dlg-delete { margin-right: auto; }

    @media (max-width: 600px) {
      .grid { grid-template-columns: 1fr 1fr; gap: 8px; }
      .tile { flex-direction: column; align-items: flex-start; gap: 8px; }
      .tile-info { width: 100%; }
      .row2 { grid-template-columns: 1fr; }
      dialog[open] { width: 100vw; max-width: 100vw; max-height: 100vh; margin: auto 0 0; border-radius: var(--ha-dialog-border-radius, 28px) var(--ha-dialog-border-radius, 28px) 0 0; }
    }
  `;
}

// HA kann eine Polyfill für die Element-Registry erst nach dem Laden dieser Datei installieren.
// Dann wäre ein zu früh registriertes Element für HA unsichtbar („Custom element doesn't exist“).
// Deshalb erst registrieren, wenn die HA-Oberfläche selbst registriert ist (höchstens 10 s warten).
if (!customElements.get("home-assistant") && document.querySelector("home-assistant")) {
  await Promise.race([customElements.whenDefined("home-assistant"), new Promise((r) => setTimeout(r, 10000))]);
}
if (!window.customElements.get("heating-control-card")) {
  window.customElements.define("heating-control-card", HeatingControlCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "heating-control-card",
    name: "Heating Control",
    description: hcLocalize(document.querySelector("home-assistant")?.hass, "card_description"),
    preview: false,
  });
}
