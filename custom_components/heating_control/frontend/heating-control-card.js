/* Heating Control-Karte – Heizpläne mit Tagestypen. Keine externen Abhängigkeiten. */

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const WEEKDAY_LABELS = {
  mon: "Montag", tue: "Dienstag", wed: "Mittwoch", thu: "Donnerstag",
  fri: "Freitag", sat: "Samstag", sun: "Sonntag",
};
const ALL_SECTIONS = ["today", "rooms", "week", "settings"];
const MIN_T = 4, MAX_T = 35;

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));
const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const fmtT = (v) => (v == null || Number.isNaN(v) ? "–" : `${Number(v).toFixed(1).replace(".", ",")} °`);
const clone = (o) => JSON.parse(JSON.stringify(o));
const slug = (name, taken) => {
  let base = name.toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "eintrag";
  let id = base, i = 2;
  while (taken.has(id)) id = `${base}_${i++}`;
  return id;
};
// Farbe von kühl (blau) über neutral nach warm (orange/rot)
const STOPS = [[16, [61, 127, 214]], [18.5, [138, 160, 190]], [20.5, [240, 160, 48]], [23, [226, 84, 42]]];
const tempColor = (t) => {
  if (t <= STOPS[0][0]) return `rgb(${STOPS[0][1]})`;
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i], [t0, c0] = STOPS[i - 1];
    if (t <= t1) {
      const x = (t - t0) / (t1 - t0);
      return `rgb(${c0.map((v, k) => Math.round(v + (c1[k] - v) * x))})`;
    }
  }
  return `rgb(${STOPS[STOPS.length - 1][1]})`;
};

class HeatingControlCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._data = null;        // {config, status} vom Server
    this._draft = null;       // lokal bearbeitete Konfiguration
    this._dirty = false;
    this._saveTimer = null;
    this._saveState = "";     // "", "saving", "saved", "error:<text>"
    this._open = {};          // aufgeklappte Räume
    this._tab = {};           // gewählter Tagestyp pro Raum
    this._editRoom = null;    // Raum in den Einstellungen
    this._settingsOpen = false;
    this._sig = "";
    this._pendingRender = false;
  }

  static getStubConfig() { return {}; }

  setConfig(config) {
    this._config = { title: "Heizung", sections: ALL_SECTIONS, ...config };
    this._render();
  }

  getCardSize() { return 8; }
  getGridOptions() { return { columns: 12, min_columns: 6 }; }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._subscribe();
    const sig = this._stateSignature();
    if (sig !== this._sig) {
      this._sig = sig;
      this._render();
    }
  }

  connectedCallback() { if (this._hass && !this._unsub) this._subscribe(); }

  disconnectedCallback() {
    if (this._unsub) { this._unsub.then((u) => u && u()).catch(() => {}); this._unsub = null; }
  }

  async _subscribe() {
    if (!this._hass || this._unsub) return;
    this._unsub = this._hass.connection.subscribeMessage((msg) => {
      this._data = msg;
      if (!this._dirty) this._draft = clone(msg.config);
      this._render();
    }, { type: "heating_control/subscribe" }).catch((err) => {
      this._error = err && err.message ? err.message : "Heating Control ist nicht eingerichtet";
      this._unsub = null;
      this._render();
    });
  }

  // Nur neu zeichnen, wenn sich relevante Zustände geändert haben
  _stateSignature() {
    if (!this._hass || !this._draft) return "";
    const ids = [];
    for (const r of this._draft.rooms) {
      ids.push(...r.climate_entities);
      if (r.temp_sensor) ids.push(r.temp_sensor);
      if (r.wall_thermostat) ids.push(r.wall_thermostat);
    }
    return ids.map((id) => {
      const s = this._hass.states[id];
      return s ? `${s.state}|${s.attributes.current_temperature}|${s.attributes.temperature}` : "x";
    }).join(";");
  }

  // ------------------------------------------------------------ Server

  _changed() {
    this._dirty = true;
    this._saveState = "";
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._save(), 900);
    this._render();
  }

  async _save() {
    this._saveState = "saving";
    this._render();
    try {
      const res = await this._hass.callWS({ type: "heating_control/save", config: this._draft });
      this._dirty = false;
      this._draft = clone(res.config);
      this._saveState = "saved";
      setTimeout(() => { if (this._saveState === "saved") { this._saveState = ""; this._render(); } }, 2000);
    } catch (err) {
      this._saveState = `error:${err.message || err}`;
    }
    this._render();
  }

  async _ws(msg) {
    try { await this._hass.callWS(msg); }
    catch (err) { this._saveState = `error:${err.message || err}`; this._render(); }
  }

  // ------------------------------------------------------------ Hilfen

  _dtName(id) { return (this._draft.day_types.find((d) => d.id === id) || { name: id }).name; }
  _state(id) { return id && this._hass ? this._hass.states[id] : undefined; }
  _friendly(id) { const s = this._state(id); return (s && s.attributes.friendly_name) || id; }

  _roomTemp(room) {
    const st = this._data && this._data.status.rooms[room.id];
    if (st && st.current_temperature != null) return st.current_temperature;
    const vals = room.climate_entities.map((id) => this._state(id))
      .filter(Boolean).map((s) => Number(s.attributes.current_temperature)).filter((v) => !Number.isNaN(v));
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }

  _entities(domain, filter) {
    if (!this._hass) return [];
    return Object.keys(this._hass.states).filter((id) => id.startsWith(`${domain}.`))
      .filter((id) => !filter || filter(this._hass.states[id]))
      .filter((id) => !id.startsWith("select.heating_control") && !id.startsWith("sensor.heating_control"))
      .sort((a, b) => this._friendly(a).localeCompare(this._friendly(b)));
  }

  // ------------------------------------------------------------ Rendern

  _render() {
    if (!this.shadowRoot) return;
    const active = this.shadowRoot.activeElement;
    if (active && ["INPUT", "SELECT"].includes(active.tagName) && active.dataset.keep !== undefined) {
      // Während einer Eingabe nicht dazwischenfunken
      if (!this._pendingRender) {
        this._pendingRender = true;
        // kurz warten, damit ein Tipp auf einen Knopf noch ankommt
        active.addEventListener("blur", () => setTimeout(() => { this._pendingRender = false; this._render(); }, 250), { once: true });
      }
      return;
    }
    let body;
    if (this._error) body = `<div class="msg warn">${esc(this._error)}</div>`;
    else if (!this._draft) body = `<div class="msg">Lade …</div>`;
    else {
      const s = this._config.sections || ALL_SECTIONS;
      body = [
        s.includes("today") ? this._renderToday() : "",
        s.includes("rooms") ? this._renderRooms() : "",
        s.includes("week") ? this._renderWeek() : "",
        s.includes("settings") ? this._renderSettings() : "",
      ].join("");
    }
    this.shadowRoot.innerHTML = `<style>${STYLE}</style>
      <ha-card>
        <div class="head">
          <div class="title">${esc(this._config.title)}</div>
          ${this._renderSaveState()}
          ${this._draft ? `<label class="switch" title="Heating Control aktiv">
            <input type="checkbox" data-act="enabled" ${this._draft.enabled ? "checked" : ""}>
            <span>${this._draft.enabled ? "Aktiv" : "Pausiert"}</span></label>` : ""}
        </div>
        ${body}
      </ha-card>`;
    this._bind();
  }

  _renderSaveState() {
    const s = this._saveState;
    if (!s && this._dirty) return `<span class="save">ungespeichert</span>`;
    if (s === "saving") return `<span class="save">speichere …</span>`;
    if (s === "saved") return `<span class="save ok">gespeichert ✓</span>`;
    if (s.startsWith("error:")) return `<span class="save err">${esc(s.slice(6))}</span>`;
    return `<span class="save"></span>`;
  }

  _renderToday() {
    const st = this._data.status;
    const chips = this._draft.day_types.map((d) => `
      <button class="chip ${d.id === st.today ? "on" : ""}" data-act="today" data-id="${esc(d.id)}">${esc(d.name)}</button>`).join("");
    let hint = `${WEEKDAY_LABELS[st.weekday]} · laut Wochenplan: ${esc(this._dtName(st.planned))}`;
    if (st.holiday) hint += " (Feiertag)";
    return `<section>
      <h3>Heute</h3>
      <div class="chips">${chips}</div>
      <div class="hint">${hint}${st.override_active
        ? ` · <a href="#" data-act="today" data-id="${esc(st.planned)}">zurücksetzen</a>` : ""}</div>
    </section>`;
  }

  _renderRooms() {
    if (!this._draft.rooms.length) {
      return `<section><h3>Räume</h3><div class="msg">Noch keine Räume. Lege unten unter „Einstellungen“ deinen ersten Raum an.</div></section>`;
    }
    const rows = this._draft.rooms.map((room) => this._renderRoom(room)).join("");
    return `<section><h3>Räume</h3>${rows}</section>`;
  }

  _renderRoom(room) {
    const st = (this._data.status.rooms || {})[room.id] || {};
    const open = !!this._open[room.id];
    const target = st.target ?? st.planned;
    const unavailable = room.climate_entities.filter((id) => {
      const s = this._state(id); return !s || s.state === "unavailable";
    });
    const off = room.climate_entities.length && room.climate_entities.every((id) => {
      const s = this._state(id); return s && s.state === "off";
    });
    let sub = st.next_change ? `ab ${st.next_change}: ${fmtT(st.next_temp)}` : "bis Mitternacht";
    if (off) sub = "Thermostat aus";
    if (!room.climate_entities.length) sub = "kein Thermostat zugeordnet";
    return `<div class="room ${open ? "open" : ""}">
      <div class="room-row">
        <button class="room-name" data-act="toggle" data-room="${esc(room.id)}">
          <span class="arrow">${open ? "▾" : "▸"}</span>
          <span><b>${esc(room.name)}</b><small>${esc(sub)}${unavailable.length ? " · ⚠ nicht erreichbar" : ""}</small></span>
        </button>
        <div class="now">
          <span class="cur" title="Raumtemperatur">${fmtT(this._roomTemp(room))}</span>
          <div class="setp ${st.manual != null ? "manual" : ""}">
            <button data-act="manual" data-room="${esc(room.id)}" data-d="-0.5" aria-label="kälter">−</button>
            <span title="${st.manual != null ? "manuell bis zum nächsten Zeitblock" : "laut Plan"}">${fmtT(target)}</span>
            <button data-act="manual" data-room="${esc(room.id)}" data-d="0.5" aria-label="wärmer">+</button>
          </div>
        </div>
      </div>
      ${st.manual != null ? `<div class="hint manual-hint">Manuell ${fmtT(st.manual)} bis zum nächsten Zeitblock · <a href="#" data-act="reset" data-room="${esc(room.id)}">zurück zum Plan</a></div>` : ""}
      ${open ? this._renderEditor(room) : ""}
    </div>`;
  }

  _renderEditor(room) {
    const st = this._data.status;
    const tab = this._tab[room.id] || st.today;
    const points = room.schedules[tab] || [];
    const tabs = this._draft.day_types.map((d) => `
      <button class="tab ${d.id === tab ? "on" : ""}" data-act="tab" data-room="${esc(room.id)}" data-id="${esc(d.id)}">${esc(d.name)}</button>`).join("");

    // Zeitleiste
    const segs = points.map((p, i) => {
      const start = toMin(p.time), end = i + 1 < points.length ? toMin(points[i + 1].time) : 1440;
      const w = ((end - start) / 1440) * 100;
      return `<div class="seg" style="width:${w}%;background:${tempColor(p.temp)}" title="${p.time} ${fmtT(p.temp)}">${w > 9 ? fmtT(p.temp) : ""}</div>`;
    }).join("");
    const nowMin = toMin(st.time);
    const marker = tab === st.today ? `<div class="marker" style="left:${(nowMin / 1440) * 100}%"></div>` : "";

    const rows = points.map((p, i) => `
      <div class="pt">
        ${i === 0 ? `<span class="time fixed">00:00</span>`
          : `<input class="time" type="time" step="900" value="${p.time}" data-keep data-act="ptime" data-room="${esc(room.id)}" data-i="${i}">`}
        <div class="setp">
          <button data-act="ptemp" data-room="${esc(room.id)}" data-i="${i}" data-d="-0.5" aria-label="kälter">−</button>
          <span class="tval" style="border-color:${tempColor(p.temp)}">${fmtT(p.temp)}</span>
          <button data-act="ptemp" data-room="${esc(room.id)}" data-i="${i}" data-d="0.5" aria-label="wärmer">+</button>
        </div>
        ${i === 0 ? `<span class="del-ph"></span>` : `<button class="del" data-act="pdel" data-room="${esc(room.id)}" data-i="${i}" aria-label="löschen">✕</button>`}
      </div>`).join("");

    const copyOpts = this._draft.day_types.filter((d) => d.id !== tab)
      .map((d) => `<option value="t:${esc(d.id)}">${esc(d.name)} (${esc(room.name)})</option>`).join("")
      + this._draft.rooms.filter((r) => r.id !== room.id)
        .map((r) => `<option value="r:${esc(r.id)}">${esc(this._dtName(tab))} aus ${esc(r.name)}</option>`).join("");

    return `<div class="editor">
      <div class="tabs">${tabs}</div>
      <div class="timeline">${segs}${marker}</div>
      <div class="ticks"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
      ${rows}
      <div class="actions">
        <button class="btn" data-act="padd" data-room="${esc(room.id)}">+ Zeitpunkt</button>
        ${copyOpts ? `<select data-keep data-act="copy" data-room="${esc(room.id)}">
          <option value="">Übernehmen von …</option>${copyOpts}</select>` : ""}
      </div>
    </div>`;
  }

  _renderWeek() {
    const today = this._data.status.weekday;
    const opts = (sel) => this._draft.day_types.map((d) =>
      `<option value="${esc(d.id)}" ${d.id === sel ? "selected" : ""}>${esc(d.name)}</option>`).join("");
    const rows = WEEKDAYS.map((w) => `
      <label class="wk ${w === today ? "today" : ""}">
        <span>${WEEKDAY_LABELS[w]}</span>
        <select data-keep data-act="week" data-day="${w}">${opts(this._draft.week[w])}</select>
      </label>`).join("");
    return `<section><h3>Wochenplan</h3><div class="week">${rows}</div>
      <div class="hint">Standard je Wochentag. Für einzelne Tage oben unter „Heute“ umschalten.</div></section>`;
  }

  _renderSettings() {
    const open = this._settingsOpen;
    let inner = "";
    if (open) {
      const d = this._draft;
      const roomList = d.rooms.map((r) => `
        <div class="srow">
          <span><b>${esc(r.name)}</b><small>${r.climate_entities.length} Thermostat(e)${r.wall_thermostat ? " · Wandthermostat" : ""}${r.temp_sensor ? " · Sensor" : ""}</small></span>
          <button class="btn small" data-act="redit" data-room="${esc(r.id)}">${this._editRoom === r.id ? "Fertig" : "Bearbeiten"}</button>
        </div>
        ${this._editRoom === r.id ? this._renderRoomForm(r) : ""}`).join("");
      const dts = d.day_types.map((t, i) => `
        <div class="srow">
          <input type="text" value="${esc(t.name)}" maxlength="40" data-keep data-act="dtname" data-i="${i}">
          ${d.day_types.length > 1 ? `<button class="del" data-act="dtdel" data-i="${i}" aria-label="löschen">✕</button>` : ""}
        </div>`).join("");
      const binaries = this._entities("binary_sensor");
      const holidayOpts = `<option value="">– kein Feiertagssensor –</option>` + binaries.map((id) =>
        `<option value="${esc(id)}" ${id === d.workday_entity ? "selected" : ""}>${esc(this._friendly(id))}</option>`).join("");
      const holidayType = d.day_types.map((t) =>
        `<option value="${esc(t.id)}" ${t.id === d.holiday_day_type ? "selected" : ""}>${esc(t.name)}</option>`).join("");
      inner = `
        <h4>Räume</h4>${roomList}
        <div class="srow"><input type="text" placeholder="Neuer Raum, z. B. Wohnzimmer" maxlength="40" data-keep id="newroom">
          <button class="btn small" data-act="radd">Anlegen</button></div>
        <h4>Tagestypen</h4>${dts}
        <div class="srow"><input type="text" placeholder="Neuer Tagestyp, z. B. Gäste" maxlength="40" data-keep id="newdt">
          <button class="btn small" data-act="dtadd">Anlegen</button></div>
        <h4>Feiertage</h4>
        <label class="field"><span>Arbeitstag-Sensor (Integration „Workday“)</span>
          <select data-keep data-act="workday">${holidayOpts}</select></label>
        <label class="field"><span>An Feiertagen (Mo–Fr) gilt</span>
          <select data-keep data-act="holidaytype">${holidayType}</select></label>`;
    }
    return `<section>
      <button class="sect-toggle" data-act="settings">${open ? "▾" : "▸"} Einstellungen</button>
      ${inner}
    </section>`;
  }

  _renderRoomForm(r) {
    // Thermostate, die schon einem anderen Raum gehören, nicht anbieten
    const used = new Set(this._draft.rooms.filter((o) => o.id !== r.id)
      .flatMap((o) => [...o.climate_entities, o.wall_thermostat].filter(Boolean)));
    const climates = this._entities("climate").filter((id) => !used.has(id));
    const trvs = climates.filter((id) => id !== r.wall_thermostat).map((id) => `
      <label class="check"><input type="checkbox" data-act="rtrv" data-room="${esc(r.id)}" data-entity="${esc(id)}" ${r.climate_entities.includes(id) ? "checked" : ""}>
        ${esc(this._friendly(id))}</label>`).join("") || `<div class="hint">Keine Thermostate gefunden.</div>`;
    const wallOpts = `<option value="">– keins –</option>` + climates.filter((id) => !r.climate_entities.includes(id))
      .map((id) => `<option value="${esc(id)}" ${id === r.wall_thermostat ? "selected" : ""}>${esc(this._friendly(id))}</option>`).join("");
    const temps = this._entities("sensor", (s) => s.attributes.device_class === "temperature"
      || ["°C", "°F"].includes(s.attributes.unit_of_measurement));
    const sensorOpts = `<option value="">– Temperatur der Heizkörperthermostate –</option>`
      + [...(r.wall_thermostat ? [r.wall_thermostat] : []), ...temps].map((id) =>
        `<option value="${esc(id)}" ${id === r.temp_sensor ? "selected" : ""}>${esc(this._friendly(id))}</option>`).join("");
    return `<div class="rform">
      <label class="field"><span>Name</span>
        <input type="text" value="${esc(r.name)}" maxlength="40" data-keep data-act="rname" data-room="${esc(r.id)}"></label>
      <div class="field"><span>Heizkörperthermostate</span><div class="checks">${trvs}</div></div>
      <label class="field"><span>Wandthermostat (Sollwert-Änderung gilt bis zum nächsten Zeitblock)</span>
        <select data-keep data-act="rwall" data-room="${esc(r.id)}">${wallOpts}</select></label>
      <label class="field"><span>Raumtemperatur von</span>
        <select data-keep data-act="rsensor" data-room="${esc(r.id)}">${sensorOpts}</select></label>
      ${r.temp_sensor ? `<label class="check"><input type="checkbox" data-act="rext" data-room="${esc(r.id)}" ${r.external_sensor ? "checked" : ""}>
        Als externen Sensor an die Thermostate senden (z. B. SONOFF TRVZB)</label>` : ""}
      <button class="btn danger small" data-act="rdel" data-room="${esc(r.id)}">Raum löschen</button>
    </div>`;
  }

  // ------------------------------------------------------------ Ereignisse

  _bind() {
    const root = this.shadowRoot;
    root.querySelectorAll("[data-act]").forEach((el) => {
      const ev = ["INPUT", "SELECT"].includes(el.tagName) && el.type !== "checkbox" ? "change" : "click";
      if (el.tagName === "INPUT" && el.type === "checkbox") {
        el.addEventListener("change", (e) => this._act(e, el));
      } else {
        el.addEventListener(ev, (e) => this._act(e, el));
      }
    });
  }

  _room(id) { return this._draft.rooms.find((r) => r.id === id); }

  _act(e, el) {
    const a = el.dataset.act;
    const room = el.dataset.room ? this._room(el.dataset.room) : null;
    const i = el.dataset.i !== undefined ? Number(el.dataset.i) : null;
    if (el.tagName === "A" || el.tagName === "BUTTON") e.preventDefault();
    const d = this._draft;
    const st = this._data && this._data.status;
    const tab = room ? (this._tab[room.id] || st.today) : null;
    const pts = room ? room.schedules[tab] : null;

    switch (a) {
      case "enabled":
        d.enabled = el.checked; this._changed(); return;
      case "today":
        this._ws({ type: "heating_control/set_today", day_type: el.dataset.id }); return;
      case "toggle":
        this._open[room.id] = !this._open[room.id]; this._render(); return;
      case "tab":
        this._tab[room.id] = el.dataset.id; this._render(); return;
      case "manual": {
        const s = st.rooms[room.id] || {};
        const base = s.target ?? s.planned ?? 20;
        const t = Math.max(MIN_T, Math.min(MAX_T, base + Number(el.dataset.d)));
        // sofort anzeigen, Server bestätigt per Abo
        if (s) s.target = t, s.manual = t;
        this._render();
        this._ws({ type: "heating_control/set_manual", room_id: room.id, temperature: t }); return;
      }
      case "reset":
        this._ws({ type: "heating_control/reset_manual", room_id: room.id }); return;
      case "ptemp":
        pts[i].temp = Math.max(MIN_T, Math.min(MAX_T, pts[i].temp + Number(el.dataset.d)));
        this._changed(); return;
      case "ptime": {
        const v = el.value;
        if (!/^\d\d:\d\d$/.test(v) || v === "00:00" || pts.some((p, j) => j !== i && p.time === v)) {
          this._saveState = "error:Uhrzeit ungültig oder doppelt"; this._render(); return;
        }
        pts[i].time = v; pts.sort((x, y) => toMin(x.time) - toMin(y.time)); this._changed(); return;
      }
      case "pdel":
        pts.splice(i, 1); this._changed(); return;
      case "padd": {
        // In die größte Lücke einfügen
        let best = { gap: -1, at: 0, temp: 20 };
        pts.forEach((p, j) => {
          const start = toMin(p.time), end = j + 1 < pts.length ? toMin(pts[j + 1].time) : 1440;
          if (end - start > best.gap) best = { gap: end - start, at: start + Math.floor((end - start) / 2 / 15) * 15, temp: p.temp };
        });
        if (best.gap < 30) return;
        const h = String(Math.floor(best.at / 60)).padStart(2, "0"), m = String(best.at % 60).padStart(2, "0");
        pts.push({ time: `${h}:${m}`, temp: best.temp });
        pts.sort((x, y) => toMin(x.time) - toMin(y.time));
        this._changed(); return;
      }
      case "copy": {
        const v = el.value;
        if (!v) return;
        const src = v.startsWith("t:") ? room.schedules[v.slice(2)] : this._room(v.slice(2)).schedules[tab];
        if (src) room.schedules[tab] = clone(src);
        this._changed(); return;
      }
      case "week":
        d.week[el.dataset.day] = el.value; this._changed(); return;
      case "settings":
        this._settingsOpen = !this._settingsOpen; this._render(); return;
      case "redit":
        this._editRoom = this._editRoom === room.id ? null : room.id; this._render(); return;
      case "rname":
        if (el.value.trim()) { room.name = el.value.trim(); this._changed(); } return;
      case "rtrv": {
        const id = el.dataset.entity;
        room.climate_entities = el.checked
          ? [...room.climate_entities, id] : room.climate_entities.filter((x) => x !== id);
        this._changed(); return;
      }
      case "rwall":
        room.wall_thermostat = el.value || null;
        if (room.temp_sensor && room.temp_sensor.startsWith("climate.") && room.temp_sensor !== room.wall_thermostat) room.temp_sensor = null;
        this._changed(); return;
      case "rsensor":
        room.temp_sensor = el.value || null;
        room.external_sensor = !!room.temp_sensor;
        this._changed(); return;
      case "rext":
        room.external_sensor = el.checked; this._changed(); return;
      case "rdel":
        if (!confirm(`Raum „${room.name}“ mit allen Zeitplänen löschen?`)) return;
        d.rooms = d.rooms.filter((r) => r !== room); this._editRoom = null; this._changed(); return;
      case "radd": {
        const input = this.shadowRoot.getElementById("newroom");
        const name = input.value.trim();
        if (!name) return;
        const id = slug(name, new Set(d.rooms.map((r) => r.id)));
        d.rooms.push({ id, name, climate_entities: [], temp_sensor: null, wall_thermostat: null, external_sensor: false, schedules: {} });
        this._editRoom = id; this._open[id] = true;
        this._changed(); return;
      }
      case "dtname":
        if (el.value.trim()) { d.day_types[i].name = el.value.trim(); this._changed(); } return;
      case "dtdel": {
        const gone = d.day_types[i];
        if (!confirm(`Tagestyp „${gone.name}“ mit allen zugehörigen Zeitplänen löschen?`)) return;
        d.day_types.splice(i, 1);
        const fallback = d.day_types[0].id;
        for (const w of WEEKDAYS) if (d.week[w] === gone.id) d.week[w] = fallback;
        if (d.holiday_day_type === gone.id) d.holiday_day_type = fallback;
        if (d.override && d.override.day_type === gone.id) d.override = null;
        for (const r of d.rooms) delete r.schedules[gone.id];
        this._changed(); return;
      }
      case "dtadd": {
        const input = this.shadowRoot.getElementById("newdt");
        const name = input.value.trim();
        if (!name) return;
        const id = slug(name, new Set(d.day_types.map((t) => t.id)));
        d.day_types.push({ id, name });
        // Neuer Tagestyp startet als Kopie des heutigen Plans
        for (const r of d.rooms) r.schedules[id] = clone(r.schedules[st.today] || [{ time: "00:00", temp: 18 }]);
        this._changed(); return;
      }
      case "workday":
        d.workday_entity = el.value || null; this._changed(); return;
      case "holidaytype":
        d.holiday_day_type = el.value; this._changed(); return;
      default:
    }
  }
}

const STYLE = `
:host { display:block; }
ha-card { padding: 12px 16px 16px; }
.head { display:flex; align-items:center; gap:8px; }
.title { font-size: 1.25em; font-weight: 500; flex: 1; }
.save { font-size: .8em; color: var(--secondary-text-color); }
.save.ok { color: var(--success-color, #43a047); }
.save.err { color: var(--error-color, #db4437); }
section { margin-top: 14px; }
h3 { margin: 0 0 8px; font-size: .95em; font-weight: 500; color: var(--secondary-text-color); text-transform: uppercase; letter-spacing: .04em; }
h4 { margin: 14px 0 6px; font-weight: 500; }
.msg { padding: 8px 0; color: var(--secondary-text-color); }
.msg.warn { color: var(--error-color, #db4437); }
.hint { font-size: .85em; color: var(--secondary-text-color); margin-top: 6px; }
a { color: var(--primary-color); }
button { font: inherit; color: inherit; cursor: pointer; }
.chips { display:flex; flex-wrap:wrap; gap:6px; }
.chip, .tab { border: 1px solid var(--divider-color); background: none; border-radius: 18px; padding: 6px 12px; }
.chip.on, .tab.on { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: var(--primary-color); }
.room { border-top: 1px solid var(--divider-color); padding: 6px 0; }
.room-row { display:flex; align-items:center; gap: 8px; }
.room-name { flex:1; display:flex; gap:8px; align-items:center; background:none; border:none; text-align:left; padding:6px 0; min-width:0; }
.room-name small { display:block; color: var(--secondary-text-color); font-size: .8em; }
.arrow { width: 1em; color: var(--secondary-text-color); }
.now { display:flex; align-items:center; gap: 10px; }
.cur { font-size: .9em; color: var(--secondary-text-color); min-width: 3.4em; text-align:right; }
.setp { display:flex; align-items:center; border:1px solid var(--divider-color); border-radius: 20px; }
.setp button { background:none; border:none; width: 36px; height: 36px; font-size: 1.2em; }
.setp span { min-width: 3.4em; text-align:center; font-weight: 500; }
.setp.manual { border-color: var(--warning-color, #ffa600); }
.manual-hint { margin: 0 0 4px 1.6em; }
.editor { padding: 6px 0 4px; }
.tabs { display:flex; gap:6px; overflow-x:auto; padding-bottom:6px; }
.tab { white-space: nowrap; font-size: .85em; padding: 4px 10px; }
.timeline { position:relative; display:flex; height: 30px; border-radius: 6px; overflow:hidden; margin-top: 4px; }
.seg { display:flex; align-items:center; justify-content:center; color:#fff; font-size:.75em; text-shadow: 0 0 2px rgba(0,0,0,.4); overflow:hidden; white-space:nowrap; }
.marker { position:absolute; top:0; bottom:0; width:2px; background: var(--primary-text-color); }
.ticks { display:flex; justify-content:space-between; font-size:.7em; color: var(--secondary-text-color); margin: 2px 0 6px; }
.pt { display:flex; align-items:center; gap: 10px; padding: 3px 0; }
.time { width: 7.5em; font: inherit; padding: 6px; border:1px solid var(--divider-color); border-radius: 6px; background: var(--card-background-color); color: var(--primary-text-color); box-sizing: border-box; }
.time.fixed { border-color: transparent; }
.tval { border-bottom: 3px solid; }
.del { background:none; border:none; color: var(--secondary-text-color); width: 36px; height: 36px; }
.del-ph { width: 36px; }
.actions { display:flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.btn { border:1px solid var(--primary-color); color: var(--primary-color); background:none; border-radius: 6px; padding: 6px 12px; }
.btn.small { padding: 4px 10px; font-size: .9em; }
.btn.danger { border-color: var(--error-color, #db4437); color: var(--error-color, #db4437); margin-top: 8px; }
select, input[type=text] { font: inherit; padding: 6px; border:1px solid var(--divider-color); border-radius: 6px; background: var(--card-background-color); color: var(--primary-text-color); max-width: 100%; box-sizing: border-box; }
.week { display:grid; gap: 4px; }
.wk { display:flex; align-items:center; justify-content: space-between; gap: 8px; }
.wk.today span { font-weight: 600; }
.wk select { min-width: 9em; }
.sect-toggle { background:none; border:none; padding: 6px 0; font-weight: 500; color: var(--secondary-text-color); }
.srow { display:flex; align-items:center; justify-content: space-between; gap: 8px; padding: 4px 0; }
.srow input[type=text] { flex: 1; }
.srow small { display:block; color: var(--secondary-text-color); font-size: .8em; }
.rform { border-left: 3px solid var(--primary-color); padding: 4px 0 8px 10px; margin-bottom: 6px; }
.field { display:flex; flex-direction:column; gap: 4px; margin: 8px 0; }
.field > span { font-size: .85em; color: var(--secondary-text-color); }
.checks { display:flex; flex-direction:column; gap: 2px; }
.check { display:flex; align-items:center; gap: 6px; font-size: .95em; }
.switch { display:flex; align-items:center; gap: 4px; font-size: .85em; }
`;

if (!customElements.get("heating-control-card")) {
  customElements.define("heating-control-card", HeatingControlCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "heating-control-card",
    name: "Heating Control",
    description: "Heizpläne pro Raum mit Tagestypen (Büro, Homeoffice, …)",
    preview: false,
  });
}
