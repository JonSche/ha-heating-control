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
  mdiHandBackRight, mdiAlertCircle, mdiWindowOpenVariant, mdiAirplane, mdiContentCopy,
  mdiCalendarRange, mdiArrowLeft, mdiHomePlus, mdiPlaylistPlus,
  mdiDotsVertical, mdiCalendarEdit, mdiCalendarToday, mdiCheck,
} = await import(new URL(`./heating-control-vendor.js${VERSION_QUERY}`, import.meta.url).href);

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const WEEKDAY_LABELS = {
  mon: "Montag", tue: "Dienstag", wed: "Mittwoch", thu: "Donnerstag",
  fri: "Freitag", sat: "Samstag", sun: "Sonntag",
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
    this._config = { title: "Heizung", sections: ALL_SECTIONS, history: false, header_settings: false };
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
    this._config = { title: "Heizung", sections: ALL_SECTIONS, history: false, header_settings: false, ...config };
  }

  getCardSize() { return 8; }
  getGridOptions() { return { columns: 12, min_columns: 6 }; }

  // ------------------------------------------------------------ Schnittstelle für die Seite

  get editing() { return this._editing; }
  set editing(v) {
    v = !!v;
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
      this._error = err && err.message ? err.message : "Heating Control ist nicht eingerichtet";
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
    }
    return ids.map((id) => {
      const s = this.hass.states[id];
      if (!s) return "x";
      const a = s.attributes;
      return `${s.state}|${a.current_temperature}|${a.temperature}|${a.hvac_action}|${a.friendly_name}`;
    }).join(";") + `|${this.hass.themes?.darkMode}`;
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
      this._toast(`Speichern fehlgeschlagen: ${err.message || err}`);
    }
  }

  async _ws(msg) {
    try { await this.hass.callWS(msg); return true; }
    catch (err) { this._toast(err.message || String(err)); return false; }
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
    const lang = this.hass?.locale?.language || this.hass?.language || "de";
    return new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(v));
  }
  _fmtT(v) { return num(v) == null ? "–" : `${this._fmtN(v)} ${this._unit}`; }
  _fmtWhen(key) {
    const d = new Date(key);
    if (Number.isNaN(d.getTime())) return key;
    const lang = this.hass?.locale?.language || "de";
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
    if (hw.none) return "Kein Thermostat zugeordnet";
    if (hw.off) return "Thermostat aus";
    if (!this._draft.enabled) return "Pausiert";
    if (st.window_open) return "Fenster offen";
    if (this._isManual(room)) return st.next_change ? `Manuell bis ${st.next_change}` : "Manuell bis Mitternacht";
    return st.next_change ? `Ab ${st.next_change}: ${this._fmtT(st.next_temp)}` : "Bis Mitternacht";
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
    if (room) body = this._editing ? this._renderRoomEdit(room) : this._renderRoomView(room);
    else if (this._editing) body = this._renderSettings();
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
    const title = this._editing ? (room ? `${room.name} bearbeiten` : "Einstellungen") : (room ? room.name : this._config.title);
    return html`<div class="own-header ${this._editing ? "edit" : ""}">
      ${room && !this._editing ? html`<ha-icon-button .path=${mdiArrowLeft} label="Zurück" @click=${() => this._closeRoom()}></ha-icon-button>` : nothing}
      <div class="own-title">${title}</div>
      ${this._editing
        ? html`<ha-button appearance="filled" @click=${() => { this.editing = false; }}>Fertig</ha-button>`
        : html`<ha-icon-button .path=${mdiPencil} label="Bearbeiten" @click=${() => { this.editing = true; }}></ha-icon-button>`}
    </div>`;
  }

  // ---------- Übersicht

  _renderAlerts() {
    const st = this._data.status;
    return html`
      ${this._draft.enabled ? nothing : html`<ha-alert alert-type="warning" title="Heizungssteuerung pausiert">
        Die Thermostate werden nicht nach Plan gestellt.
        <ha-button slot="action" appearance="plain" @click=${() => { this._draft.enabled = true; this._changed(); }}>Fortsetzen</ha-button>
      </ha-alert>`}
      ${st.period ? html`<ha-alert alert-type="info" title="${this._dtName(st.period.day_type)} bis ${this._fmtWhen(st.period.end)}">
        Der Zeitraum überstimmt „Profil heute“ und den Wochenplan.
        <ha-button slot="action" appearance="plain" @click=${() => this._ws({ type: "heating_control/clear_period" })}>Beenden</ha-button>
      </ha-alert>` : nothing}`;
  }

  _renderRooms() {
    if (!this._draft.rooms.length) {
      return html`<ha-card header="Räume"><div class="card-content secondary">
        Noch keine Räume. Über den Stift ${this._config.header_settings ? "oben rechts" : ""} den ersten Raum anlegen.</div></ha-card>`;
    }
    return html`<div class="section-title">Räume</div>
      <div class="grid">${repeat(this._draft.rooms, (r) => r.id, (r) => this._renderTile(r))}</div>`;
  }

  _renderTile(room) {
    const target = this._target(room);
    const hw = this._roomHw(room);
    const st = this._rs(room);
    const manual = this._isManual(room);
    const inactive = hw.off || hw.none || !this._draft.enabled;
    const color = hw.unavailable ? "var(--error-color)" : inactive ? "var(--state-inactive-color, var(--disabled-color))"
      : hw.heating ? "var(--state-climate-heat-color, #ff8100)" : "var(--state-climate-idle-color, var(--secondary-text-color))";
    let badge = nothing;
    if (hw.unavailable) badge = html`<span class="badge" style="--badge-color:var(--error-color)">${this._icon(mdiAlertCircle)}</span>`;
    else if (st.window_open) badge = html`<span class="badge" style="--badge-color:var(--state-climate-cool-color, #2b9af9)">${this._icon(mdiWindowOpenVariant)}</span>`;
    else if (manual) badge = html`<span class="badge" style="--badge-color:var(--primary-color)">${this._icon(mdiHandBackRight)}</span>`;
    return html`<ha-card class="tile ${inactive ? "inactive" : ""}" style="--tile-color:${color}"
        @click=${() => this._openRoom(room.id)} tabindex="0" role="button"
        @keydown=${(e) => (e.key === "Enter" || e.key === " ") && this._openRoom(room.id)}>
      <div class="tile-icon">${this._icon(hw.off ? mdiRadiatorOff : mdiRadiator)}${badge}</div>
      <div class="tile-info">
        <div class="tile-name">${room.name}</div>
        <div class="tile-state">${this._fmtT(this._roomTemp(room))} · Soll ${this._fmtT(target)}</div>
        <div class="tile-sub">${this._roomSub(room)}</div>
      </div>
    </ha-card>`;
  }

  // Kompakte Übersicht: heutiges Profil und Wochenplan als Matrix (Profile × Wochentage).
  // Profil für heute per Umschalter (ein Tipp), Wochenplan und Zeiträume über das Menü (⋮).
  _renderWeekOverview() {
    const st = this._data.status;
    const period = st.period;
    const upcoming = (st.periods || []).filter((p) => !period || p.start !== period.start);
    let reason;
    if (period) reason = `Zeitraum bis ${this._fmtWhen(period.end)}`;
    else if (st.override_active) reason = `Bis Mitternacht umgestellt (Plan: ${this._dtName(st.planned)})`;
    else if (st.holiday) reason = "Feiertag";
    else reason = "Laut Wochenplan";
    const options = this._draft.day_types.map((d) => ({ value: d.id, label: d.name }));
    // Bis 4 Profile: Umschalter mit einem Tipp direkt in der Karte, sonst über Dialog
    const oneClick = !period && options.length <= 4 && !!customElements.get("ha-control-select");
    const menu = [
      ...(period || oneClick ? [] : [{ value: "today", label: "Profil für heute", icon: mdiCalendarToday }]),
      { value: "week", label: "Wochenplan bearbeiten", icon: mdiCalendarEdit },
      { value: "period", label: "Zeitraum planen", icon: mdiCalendarRange },
    ];
    return html`<ha-card class="week-card">
      <div class="card-head">
        <h2>Profile</h2>
        ${this._menu(menu, (v) => (v === "today" ? this._openTodayDialog() : v === "week" ? this._openWeekDialog() : this._openPeriodDialog()))}
      </div>
      ${oneClick ? html`<div class="today-line"><b>Heute, ${WEEKDAY_LABELS[st.weekday]}</b> · ${reason}</div>` : html`<ha-md-list>
        <ha-md-list-item type=${period ? "text" : "button"} @click=${() => !period && this._openTodayDialog()}>
          <div slot="start" class="today-icon">${this._icon(period ? mdiAirplane : mdiCalendarToday)}</div>
          <span slot="overline">Heute, ${WEEKDAY_LABELS[st.weekday]}</span>
          <span slot="headline" class="today-name">${this._dtName(st.today)}</span>
          <span slot="supporting-text">${reason}</span>
        </ha-md-list-item>
      </ha-md-list>`}
      <div class="card-content">
        ${oneClick ? html`<ha-control-select class="profiles" .options=${options} .value=${st.today}
          @value-changed=${(e) => e.detail.value && e.detail.value !== st.today && this._ws({ type: "heating_control/set_today", day_type: e.detail.value })}></ha-control-select>` : nothing}
        ${this._weekMatrix(this._draft.week, st, false)}
        ${upcoming.length ? html`<div class="list-title">Geplante Zeiträume</div>
          <ha-md-list>${upcoming.map((p) => html`<ha-md-list-item>
            <ha-svg-icon slot="start" .path=${mdiAirplane}></ha-svg-icon>
            <span slot="headline">${this._dtName(p.day_type)}</span>
            <span slot="supporting-text">${this._fmtWhen(p.start)} bis ${this._fmtWhen(p.end)}</span>
            <ha-icon-button slot="end" .path=${mdiDeleteOutline} label="Zeitraum löschen"
              @click=${() => this._confirm("Zeitraum löschen?", `${this._dtName(p.day_type)} von ${this._fmtWhen(p.start)} bis ${this._fmtWhen(p.end)} wird entfernt.`, "Löschen",
                () => this._ws({ type: "heating_control/clear_period", start: p.start }))}></ha-icon-button>
          </ha-md-list-item>`)}</ha-md-list>` : nothing}
      </div>
      ${st.override_active && !period ? html`<div class="card-actions">
        <ha-button appearance="plain" @click=${() => this._ws({ type: "heating_control/set_today", day_type: st.planned })}>Zurück zum Wochenplan</ha-button>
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
      const label = `${WEEKDAY_LABELS[w]}: ${t.name}`;
      return editable
        ? html`<button class=${cls} aria-label=${label} aria-pressed=${on ? "true" : "false"} @click=${() => onPick(w, t.id)}>
            ${on ? this._icon(mdiCheck) : nothing}</button>`
        : html`<span class=${cls} title=${label}></span>`;
    };
    return html`<div class="matrix ${editable ? "editable" : ""}" role=${editable ? "group" : "table"}>
      <span></span>
      ${WEEKDAYS.map((w) => html`<span class="day ${w === today && !editable ? "today" : ""}">${WEEKDAY_LABELS[w].slice(0, 2)}</span>`)}
      ${types.map((t) => html`<span class="pname">${t.name}</span>${WEEKDAYS.map((w) => cell(t, w))}`)}
    </div>`;
  }

  // Menü (⋮) im HA-Stil; ohne ha-dropdown (ältere HA-Versionen) einfache Knöpfe
  _menu(items, onSelect) {
    if (customElements.get("ha-dropdown")) {
      return html`<ha-dropdown placement="bottom-end" @wa-select=${(e) => onSelect(e.detail.item.value)}>
        <ha-icon-button slot="trigger" .path=${mdiDotsVertical} label="Menü"></ha-icon-button>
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
    const profile = `„${this._dtName(today)}“` + (src !== today ? ` (wie „${this._dtName(src)}“)` : "");
    const controllable = !hw.none && !hw.off;
    let status = nothing;
    if (hw.none) {
      status = html`<ha-alert alert-type="info">Noch kein Thermostat zugeordnet. Über den Stift ${this._config.header_settings ? "oben rechts" : ""} zuordnen.</ha-alert>`;
    } else if (hw.off) {
      status = html`<ha-alert alert-type="info">Alle Thermostate stehen auf Aus und werden nicht angesteuert.</ha-alert>`;
    } else if (!this._draft.enabled) {
      status = html`<ha-alert alert-type="warning">Heating Control ist pausiert.</ha-alert>`;
    } else if (st.window_open) {
      status = html`<ha-alert alert-type="info" title="Fenster offen">Der Raum ist auf Frostschutz, bis das Fenster wieder geschlossen ist.</ha-alert>`;
    } else if (manual) {
      status = html`<ha-alert alert-type="info" title="Manuell ${this._fmtT(target)} bis ${st.next_change || "Mitternacht"}">
        Danach wieder laut Plan ${profile}.
        <ha-button slot="action" appearance="plain" @click=${() => this._resetManual(room)}>Zurück zum Plan</ha-button>
      </ha-alert>`;
    }
    const label = manual ? "Manuell" : "Laut Plan";
    const step = (d) => this._setManual(room, (this._target(room) ?? 20) + d);
    const slider = customElements.get("ha-control-circular-slider");
    const big = html`<div class="big ${manual ? "manual" : ""}">
        <div class="big-label">${label}</div>
        <div class="big-number">${this._fmtN(target)}<span class="big-unit">${this._unit}</span></div>
        <div class="big-current">${this._icon(hw.heating ? mdiRadiator : mdiRadiator)}${hw.heating ? "Heizt · " : ""}Aktuell ${this._fmtT(this._roomTemp(room))}</div>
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
              label="Solltemperatur"
              @value-changed=${(e) => this._setManual(room, e.detail.value)}
            ></ha-control-circular-slider>` : nothing}
          ${big}
        </div>
        <div class="dial-buttons">
          <ha-outlined-icon-button .disabled=${!controllable} label="Kälter" @click=${() => step(-STEP)}>${this._icon(mdiMinus)}</ha-outlined-icon-button>
          <ha-outlined-icon-button .disabled=${!controllable} label="Wärmer" @click=${() => step(STEP)}>${this._icon(mdiPlus)}</ha-outlined-icon-button>
        </div>
        ${!manual && controllable && st.next_change ? html`<div class="secondary center">Laut Plan ${profile}, ab ${st.next_change} ${this._fmtT(st.next_temp)}</div>`
          : !manual && controllable ? html`<div class="secondary center">Laut Plan ${profile} bis Mitternacht</div>` : nothing}
      </ha-card>
      ${room.climate_entities.length ? this._renderThermostats(room) : nothing}
      </div><div class="col">${this._renderEditor(room)}</div></div>`;
  }

  _renderThermostats(room) {
    return html`<ha-card header="Thermostate">
      <ha-md-list>${room.climate_entities.map((id) => {
        const s = this._state(id);
        const a = s ? s.attributes : {};
        let text = "Nicht gefunden";
        if (s && s.state === "unavailable") text = "Nicht erreichbar";
        else if (s) text = `${this._fmtT(a.current_temperature)} · Soll ${this._fmtT(a.temperature)}${s.state === "off" ? " · Aus" : a.hvac_action === "heating" ? " · Heizt" : ""}`;
        const color = !s || s.state === "unavailable" ? "var(--error-color)"
          : a.hvac_action === "heating" ? "var(--state-climate-heat-color, #ff8100)" : "var(--secondary-text-color)";
        return html`<ha-md-list-item type="button" @click=${() => this._moreInfo(id)}>
          <ha-svg-icon slot="start" style="color:${color}" .path=${s && s.state === "off" ? mdiRadiatorOff : mdiRadiator}></ha-svg-icon>
          <span slot="headline">${this._friendly(id)}</span>
          <span slot="supporting-text">${text}</span>
        </ha-md-list-item>`;
      })}</ha-md-list>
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
    const tabOptions = this._draft.day_types.map((d) => ({ value: d.id, label: d.id === st.today ? `${d.name} (heute)` : d.name }));
    // „wie Profil X“: nur Profile anbieten, die nicht (über Umwege) auf dieses Profil zeigen
    const sameOptions = [{ value: NONE, label: "Eigener Plan" }, ...this._draft.day_types
      .filter((d) => d.id !== tab && this._src(room, d.id) !== tab)
      .map((d) => ({ value: d.id, label: `Wie ${d.name}` }))];
    const segs = points.map((p, i) => {
      const start = toMin(p.time), end = i + 1 < points.length ? toMin(points[i + 1].time) : 1440;
      const w = ((end - start) / 1440) * 100;
      return html`<div class="seg" style="width:${w}%;background:${tempColor(p.temp)}" title="${p.time} ${this._fmtT(p.temp)}">${w > 11 ? this._fmtT(p.temp) : ""}</div>`;
    });
    const marker = tab === st.today ? html`<div class="marker" style="left:${(toMin(st.time) / 1440) * 100}%"></div>` : nothing;
    return html`<ha-card header="Heizplan">
      <div class="card-content">
        <div class="row2">
          ${this._select("Profil", tab, tabOptions, (v) => { if (v) this._tab = { ...this._tab, [room.id]: v }; })}
          ${sameOptions.length > 1 ? this._select("Plan", linked ? room.same_as[tab] : "", sameOptions, (v) => this._setSameAs(room, tab, v)) : nothing}
        </div>
        <div class="timeline">${segs}${marker}</div>
        <div class="ticks"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
        ${linked ? html`<div class="secondary">${room.name} nutzt an „${this._dtName(tab)}“ den Plan von „${this._dtName(src)}“. Änderungen daran gelten auch hier.</div>` : html`
          <div class="points">${points.map((p, i) => this._renderPoint(room, points, p, i))}</div>`}
      </div>
      <div class="card-actions">
        ${linked
          ? html`<ha-button appearance="plain" @click=${() => { this._tab = { ...this._tab, [room.id]: src }; }}>Plan „${this._dtName(src)}“ bearbeiten</ha-button>`
          : html`<ha-button appearance="plain" @click=${() => this._addPoint(points)}>
              <ha-svg-icon slot="start" .path=${mdiPlaylistPlus}></ha-svg-icon>Zeitpunkt</ha-button>
            <ha-button appearance="plain" @click=${() => this._openCopyDialog(room, tab)}>
              <ha-svg-icon slot="start" .path=${mdiContentCopy}></ha-svg-icon>Übernehmen</ha-button>`}
      </div>
    </ha-card>`;
  }

  _renderPoint(room, points, p, i) {
    const first = i === 0;
    const setTime = (v) => {
      const t = (v || "").slice(0, 5);
      if (!/^\d\d:\d\d$/.test(t) || t === p.time) return;
      if (t === "00:00" || points.some((q, j) => j !== i && q.time === t)) {
        this._toast("Uhrzeit ungültig oder schon vergeben");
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
        <ha-icon-button .path=${mdiMinus} label="Kälter" @click=${() => { p.temp = clamp(p.temp - STEP); this._changed(); }}></ha-icon-button>
        <span>${this._fmtT(p.temp)}</span>
        <ha-icon-button .path=${mdiPlus} label="Wärmer" @click=${() => { p.temp = clamp(p.temp + STEP); this._changed(); }}></ha-icon-button>
      </div>
      ${first ? html`<span class="pt-del"></span>` : html`<ha-icon-button class="pt-del" .path=${mdiDeleteOutline} label="Zeitpunkt löschen"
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
    const wallOptions = [{ value: NONE, label: "Keins" }, ...climates.filter((id) => !r.climate_entities.includes(id)).map(opt)];
    const temps = this._entities("sensor", (s) => s.attributes.device_class === "temperature"
      || ["°C", "°F"].includes(s.attributes.unit_of_measurement));
    const sensorOptions = [{ value: NONE, label: "Temperatur der Heizkörperthermostate" },
      ...[...(r.wall_thermostat ? [r.wall_thermostat] : []), ...temps].map(opt)];
    const contacts = this._entities("binary_sensor", (s) =>
      ["window", "door", "opening", "garage_door"].includes(s.attributes.device_class));
    const winIds = [...new Set([...(r.window_sensors || []), ...contacts])];
    return html`
      <ha-card header="Raum">
        <div class="card-content form">
          <ha-selector .hass=${this.hass} label="Name" .selector=${{ text: {} }} .value=${r.name} .required=${true}
            @value-changed=${(e) => { const v = (e.detail.value || "").trim(); if (v) { r.name = v; this._changed(); } }}></ha-selector>
        </div>
      </ha-card>
      <ha-card header="Heizkörperthermostate">
        <div class="card-content form">
          ${trvOptions.length ? this._select("", r.climate_entities, trvOptions, (v) => {
            r.climate_entities = Array.isArray(v) ? v : []; this._changed();
          }, { multiple: true, mode: "list" }) : html`<div class="secondary">Keine freien Thermostate gefunden.</div>`}
        </div>
      </ha-card>
      <ha-card header="Temperatur">
        <div class="card-content form">
          ${this._select("Wandthermostat", r.wall_thermostat || "", wallOptions, (v) => {
            r.wall_thermostat = v || null;
            if (r.temp_sensor && r.temp_sensor.startsWith("climate.") && r.temp_sensor !== r.wall_thermostat) r.temp_sensor = null;
            this._changed();
          })}
          <div class="secondary">Sollwert-Änderungen am Wandthermostat gelten bis zum nächsten Zeitblock.</div>
          ${this._select("Raumtemperatur von", r.temp_sensor || "", sensorOptions, (v) => {
            r.temp_sensor = v || null; r.external_sensor = !!r.temp_sensor; this._changed();
          })}
        </div>
        ${r.temp_sensor ? this._switchRow("Als externen Sensor an die Thermostate senden", "Zum Beispiel für SONOFF TRVZB",
          r.external_sensor, (v) => { r.external_sensor = v; this._changed(); }) : nothing}
      </ha-card>
      <ha-card header="Fensterkontakte">
        <div class="card-content form">
          ${winIds.length ? html`
            <div class="secondary">Der Raum geht auf Frostschutz, solange ein Fenster offen ist.</div>
            ${this._select("", r.window_sensors || [], winIds.map(opt), (v) => {
              r.window_sensors = Array.isArray(v) ? v : []; this._changed();
            }, { multiple: true, mode: "list" })}`
          : html`<div class="secondary">Keine Fenster- oder Türkontakte gefunden. Ohne Kontakte kann die eigene Erkennung der Thermostate helfen (Einstellungen → Fenster).</div>`}
        </div>
      </ha-card>
      <ha-card>
        <div class="card-actions danger-actions">
          <ha-button variant="danger" appearance="plain" @click=${() => this._confirm(`Raum „${r.name}“ löschen?`,
            "Der Raum wird mit allen Heizplänen gelöscht. Die Thermostate selbst bleiben unverändert.", "Löschen", () => {
              this._draft.rooms = this._draft.rooms.filter((x) => x !== r);
              this._editing = false;
              this._closeRoom();
              this._changed();
            })}>
            <ha-svg-icon slot="start" .path=${mdiDeleteOutline}></ha-svg-icon>Raum löschen</ha-button>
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
    return html`
      <ha-card header="Allgemein">
        ${this._switchRow("Heizungssteuerung aktiv", "Aus: Heating Control stellt keine Thermostate mehr.",
          d.enabled, (v) => { d.enabled = v; this._changed(); })}
      </ha-card>
      <ha-card header="Räume">
        <ha-md-list>
          ${d.rooms.map((r) => html`<ha-md-list-item type="button" @click=${() => this._openRoom(r.id)}>
            <ha-svg-icon slot="start" .path=${mdiRadiator}></ha-svg-icon>
            <span slot="headline">${r.name}</span>
            <span slot="supporting-text">${r.climate_entities.length} Thermostat${r.climate_entities.length === 1 ? "" : "e"}${r.wall_thermostat ? " · Wandthermostat" : ""}${r.temp_sensor ? " · Sensor" : ""}${(r.window_sensors || []).length ? " · Fensterkontakt" : ""}</span>
            <ha-icon-next slot="end"></ha-icon-next>
          </ha-md-list-item>`)}
        </ha-md-list>
        <div class="card-actions">
          <ha-button appearance="plain" @click=${() => this._openNameDialog("room")}>
            <ha-svg-icon slot="start" .path=${mdiHomePlus}></ha-svg-icon>Raum hinzufügen</ha-button>
        </div>
      </ha-card>
      <ha-card header="Profile">
        <ha-md-list>
          ${d.day_types.map((t, i) => html`<ha-md-list-item type="button" @click=${() => this._openNameDialog("rename", i)}>
            <span slot="headline">${t.name}</span>
            <span slot="supporting-text">${WEEKDAYS.filter((w) => d.week[w] === t.id).map((w) => WEEKDAY_LABELS[w].slice(0, 2)).join(", ") || "an keinem Wochentag"}</span>
            ${d.day_types.length > 1 ? html`<ha-icon-button slot="end" .path=${mdiDeleteOutline} label="Profil löschen"
              @click=${(e) => { e.stopPropagation(); this._deleteDayType(i); }}></ha-icon-button>` : nothing}
          </ha-md-list-item>`)}
        </ha-md-list>
        <div class="card-actions">
          <ha-button appearance="plain" @click=${() => this._openNameDialog("daytype")}>
            <ha-svg-icon slot="start" .path=${mdiPlus}></ha-svg-icon>Profil hinzufügen</ha-button>
        </div>
      </ha-card>
      <ha-card header="Feiertage">
        <div class="card-content form">
          ${this._select("Arbeitstag-Sensor (Integration „Workday“)", d.workday_entity || "",
            [{ value: NONE, label: "Kein Feiertagssensor" }, ...binaries.map((id) => ({ value: id, label: this._friendly(id) }))],
            (v) => { d.workday_entity = v || null; this._changed(); })}
          ${binaries.length ? nothing : html`<div class="secondary">Noch kein Workday-Sensor vorhanden. Unter Einstellungen → Geräte & Dienste die Integration „Workday“ hinzufügen (Deutschland, Region z. B. Bayern oder Augsburg).</div>`}
          ${this._select("An Feiertagen (Mo–Fr) gilt", d.holiday_day_type, dtOptions,
            (v) => { if (v) { d.holiday_day_type = v; this._changed(); } })}
        </div>
      </ha-card>
      <ha-card header="Fenster">
        ${this._switchRow("Eigene Fenstererkennung der Thermostate", "SONOFF TRVZB erkennt einen Temperatursturz am Heizkörper",
          d.trv_window_detection, (v) => { d.trv_window_detection = v; this._changed(); })}
        <div class="card-content form">
          <ha-selector .hass=${this.hass} label="Temperatur bei offenem Fenster" helper="Nur mit Fensterkontakten"
            .selector=${{ number: { min: MIN_T, max: MAX_T, step: STEP, mode: "box", unit_of_measurement: this._unit } }}
            .value=${d.window_temp ?? 7}
            @value-changed=${(e) => { const v = num(e.detail.value); if (v != null && v >= MIN_T && v <= MAX_T) { d.window_temp = v; this._changed(); } }}></ha-selector>
          <ha-selector .hass=${this.hass} label="Verzögerung, bis ein offenes Fenster zählt"
            .selector=${{ number: { min: 0, max: 600, step: 10, mode: "box", unit_of_measurement: "s" } }}
            .value=${d.window_delay ?? 60}
            @value-changed=${(e) => { const v = num(e.detail.value); if (v != null && v >= 0 && v <= 600) { d.window_delay = v; this._changed(); } }}></ha-selector>
        </div>
      </ha-card>`;
  }

  _deleteDayType(i) {
    const d = this._draft;
    const gone = d.day_types[i];
    this._confirm(`Profil „${gone.name}“ löschen?`, "Das Profil wird mit allen zugehörigen Heizplänen gelöscht.", "Löschen", () => {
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
    const titles = { room: "Raum hinzufügen", daytype: "Profil hinzufügen", rename: "Profil umbenennen" };
    const value = mode === "rename" ? this._draft.day_types[index].name : "";
    this._dialog = { kind: "name", mode, index, title: titles[mode], value };
  }

  _openPeriodDialog() {
    const start = new Date();
    start.setSeconds(0, 0);
    const end = new Date(start.getTime() + 7 * 864e5);
    const away = this._draft.day_types.find((d) => d.id === "abwesend") || this._draft.day_types[0];
    this._dialog = { kind: "period", title: "Zeitraum planen", start: localKey(start), end: localKey(end), day_type: away.id };
  }

  _openTodayDialog() {
    this._dialog = { kind: "today", title: "Profil für heute" };
  }

  _openWeekDialog() {
    this._dialog = { kind: "week", title: "Wochenplan", week: { ...this._draft.week } };
  }

  _openCopyDialog(room, tab) {
    const options = [
      ...this._draft.day_types.filter((d) => d.id !== tab).map((d) => ({ value: `t:${d.id}`, label: `Profil ${d.name} (${room.name})` })),
      ...this._draft.rooms.filter((r) => r.id !== room.id).map((r) => ({ value: `r:${r.id}`, label: `${this._dtName(tab)} aus ${r.name}` })),
    ];
    this._dialog = { kind: "copy", title: `Plan „${this._dtName(tab)}“ übernehmen`, room, tab, options, value: options[0]?.value || "" };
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
      if (!g.start || !g.end || g.end <= g.start) { this._toast("Das Ende muss nach dem Beginn liegen"); return; }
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
    let content, confirm = "Speichern", danger = false, noActions = false;
    if (g.kind === "confirm") {
      content = html`<p>${g.text}</p>`;
      confirm = g.confirmText;
      danger = true;
    } else if (g.kind === "name") {
      content = html`<ha-selector .hass=${this.hass} label="Name" .selector=${{ text: {} }} .value=${g.value}
        @value-changed=${upd("value")} @keydown=${(e) => e.key === "Enter" && this._submitDialog()}></ha-selector>
        ${g.mode === "daytype" ? html`<p class="secondary">Ein neues Profil startet in jedem Raum als Kopie des heutigen Heizplans.</p>` : nothing}`;
      confirm = g.mode === "rename" ? "Speichern" : "Hinzufügen";
    } else if (g.kind === "period") {
      content = html`
        <p class="secondary">Während des Zeitraums gilt das gewählte Profil in allen Räumen, danach wieder der normale Plan.</p>
        ${this._select("Profil", g.day_type, this._draft.day_types.map((t) => ({ value: t.id, label: t.name })), (v) => { if (v) this._dialog = { ...this._dialog, day_type: v }; })}
        ${this._dateTime("Von", "start", g.start)}
        ${this._dateTime("Bis", "end", g.end)}`;
    } else if (g.kind === "today") {
      const st = this._data.status;
      content = html`<p class="secondary">Gilt nur heute bis Mitternacht, danach wieder der Wochenplan.</p>
        <ha-md-list class="pick">${this._draft.day_types.map((t) => html`<ha-md-list-item type="button"
            @click=${() => { this._dialog = null; if (t.id !== st.today) this._ws({ type: "heating_control/set_today", day_type: t.id }); }}>
          <span slot="headline">${t.name}</span>
          ${t.id === st.planned ? html`<span slot="supporting-text">${st.holiday ? "Feiertag" : "Laut Wochenplan"}</span>` : nothing}
          ${t.id === st.today ? html`<ha-svg-icon slot="end" class="checked" .path=${mdiCheck}></ha-svg-icon>` : nothing}
        </ha-md-list-item>`)}</ha-md-list>`;
      noActions = true;
    } else if (g.kind === "week") {
      content = html`<p class="secondary">Standardprofil je Wochentag. Tippe in jeder Spalte das Profil an, das an diesem Tag gilt.</p>
        ${this._weekMatrix(g.week, null, true, (w, id) => { this._dialog = { ...g, week: { ...g.week, [w]: id } }; })}`;
    } else if (g.kind === "copy") {
      content = html`${this._select("Quelle", g.value, g.options, (v) => { this._dialog = { ...this._dialog, value: v }; })}
        <p class="secondary">Der bisherige Plan wird ersetzt.</p>`;
      confirm = "Übernehmen";
    }
    return html`<div class="scrim" @click=${() => this._closeDialog()}></div>
      <dialog @keydown=${(e) => e.key === "Escape" && this._closeDialog()} @close=${() => this._closeDialog()} @cancel=${(e) => { e.preventDefault(); this._closeDialog(); }}>
      <div class="dlg-head">
        <h2>${g.title}</h2>
        <ha-icon-button .path=${mdiClose} label="Schließen" @click=${() => this._closeDialog()}></ha-icon-button>
      </div>
      <div class="dlg-content">${content}</div>
      ${noActions ? html`<div class="dlg-end"></div>` : html`<div class="dlg-actions">
        <ha-button appearance="plain" @click=${() => this._closeDialog()}>Abbrechen</ha-button>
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
    ha-md-list { padding: 0; --md-list-container-color: transparent; }
    ha-settings-row { padding: 0 16px; }
    .form { display: flex; flex-direction: column; gap: 16px; }
    .form > .secondary { margin-top: -8px; }

    /* Kopfzeile auf Dashboards */
    .own-header { display: flex; align-items: center; gap: 4px; min-height: 48px; margin-bottom: 8px; }
    .own-title { flex: 1; font-size: var(--ha-font-size-xl, 20px); padding-left: 4px; }
    .own-header.edit .own-title { color: var(--primary-color); }


    /* Raumkacheln im Stil der HA-Kachelkarte */
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--hc-gap, 16px); }
    .tile { display: flex; align-items: center; gap: 12px; padding: 12px; cursor: pointer; min-width: 0; }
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
    ha-md-list.pick { margin: 0 -24px; }
    ha-md-list.pick ha-md-list-item { --md-list-item-leading-space: 24px; --md-list-item-trailing-space: 24px; }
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
    description: "Heizpläne pro Raum mit Profilen (Büro, Homeoffice, …)",
    preview: false,
  });
}
