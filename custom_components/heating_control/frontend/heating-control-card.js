/* Heating Control-Karte – Raumübersicht, Raumansicht und Heizpläne pro Profil.
   Keine externen Abhängigkeiten. Im Code heißen Profile weiterhin „day_types“. */

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const WEEKDAY_LABELS = {
  mon: "Montag", tue: "Dienstag", wed: "Mittwoch", thu: "Donnerstag",
  fri: "Freitag", sat: "Samstag", sun: "Sonntag",
};
const ALL_SECTIONS = ["today", "rooms", "week", "settings"];
const MIN_T = 4, MAX_T = 35;
// So lange nach dem letzten Tipp auf −/+ warten, bevor der Sollwert gesendet wird
const MANUAL_DEBOUNCE_MS = 800;

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));
const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const num = (v) => (v == null || Number.isNaN(Number(v)) ? null : Number(v));
const fmtN = (v) => (num(v) == null ? "–" : Number(v).toFixed(1).replace(".", ","));
const fmtT = (v) => (num(v) == null ? "–" : `${fmtN(v)} °`);
const pad2 = (n) => String(n).padStart(2, "0");
// Zeitpunkt als „JJJJ-MM-TTTHH:MM“ (lokal), das Format von <input type="datetime-local"> und des Servers
const localKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const fmtWhen = (key) => {
  const d = new Date(key);
  if (Number.isNaN(d.getTime())) return key;
  return `${["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][d.getDay()]} ${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}., ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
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
  if (num(t) == null) return "var(--divider-color)";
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
const FLAME = `<svg viewBox="0 0 24 24" class="flame" aria-label="heizt"><path fill="currentColor" d="M17.66 11.2c-.23-.3-.51-.56-.77-.82-.67-.6-1.43-1.03-2.07-1.66C13.33 7.26 13 4.85 13.95 3c-.95.23-1.78.75-2.49 1.32-2.59 2.08-3.61 5.75-2.39 8.9.04.1.08.2.08.33 0 .22-.15.42-.35.5-.23.1-.47.04-.66-.12a.58.58 0 0 1-.14-.17c-1.13-1.43-1.31-3.48-.55-5.12C5.78 10 4.87 12.3 5 14.47c.06.5.12 1 .29 1.5.14.6.41 1.2.71 1.73 1.08 1.73 2.95 2.97 4.96 3.22 2.14.27 4.43-.12 6.07-1.6 1.83-1.66 2.47-4.32 1.53-6.6l-.13-.26c-.21-.46-.77-1.26-.77-1.26z"/></svg>`;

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
    this._view = null;        // null = Übersicht, sonst Raum-ID
    this._tab = {};           // gewähltes Profil pro Raum (Heizplan)
    this._roomSettings = {};  // Raum-Einstellungen aufgeklappt
    this._settingsOpen = false;
    this._periodForm = null;  // Formular „Zeitraum planen“ (null = zu)
    this._pendingManual = {}; // Raum-ID -> Sollwert, der gleich gesendet wird
    this._manualTimer = {};
    this._sig = "";
    this._pendingRender = false;
    this._onPop = () => this._syncFromLocation();
  }

  static getStubConfig() { return {}; }

  setConfig(config) {
    // history: true → Raumansicht über die Adresse (#raum), Zurück-Taste funktioniert
    this._config = { title: "Heizung", sections: ALL_SECTIONS, history: false, ...config };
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

  connectedCallback() {
    if (this._hass && !this._unsub) this._subscribe();
    if (this._config.history) window.addEventListener("popstate", this._onPop);
  }

  disconnectedCallback() {
    if (this._unsub) { this._unsub.then((u) => u && u()).catch(() => {}); this._unsub = null; }
    window.removeEventListener("popstate", this._onPop);
  }

  async _subscribe() {
    if (!this._hass || this._unsub) return;
    this._unsub = this._hass.connection.subscribeMessage((msg) => {
      const first = !this._data;
      this._data = msg;
      if (!this._dirty) this._draft = clone(msg.config);
      if (first) this._syncFromLocation(false);
      if (this._view && !this._room(this._view)) this._view = null;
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
      if (!s) return "x";
      const a = s.attributes;
      return `${s.state}|${a.current_temperature}|${a.temperature}|${a.hvac_action}`;
    }).join(";");
  }

  // ------------------------------------------------------------ Navigation

  _syncFromLocation(render = true) {
    if (!this._config.history) return;
    const id = decodeURIComponent((location.hash || "").slice(1));
    const next = id && this._draft && this._room(id) ? id : null;
    if (next !== this._view) {
      this._view = next;
      if (render) this._render();
    }
  }

  _openRoom(id, settings = false) {
    this._view = id;
    if (settings) this._roomSettings[id] = true;
    if (this._config.history) {
      history.pushState(history.state, "", `${location.pathname}${location.search}#${encodeURIComponent(id)}`);
    }
    this._render();
    this.scrollIntoView({ block: "start" });
    window.scrollTo({ top: 0 });
  }

  _closeRoom() {
    if (this._config.history && location.hash) {
      history.back();   // popstate setzt die Ansicht zurück
      return;
    }
    this._view = null;
    this._render();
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
    try { await this._hass.callWS(msg); return true; }
    catch (err) { this._saveState = `error:${err.message || err}`; this._render(); return false; }
  }

  _bumpManual(room, delta) {
    const t0 = this._target(room);
    const t = Math.max(MIN_T, Math.min(MAX_T, (t0 ?? 20) + delta));
    this._pendingManual[room.id] = t;
    this._render();
    clearTimeout(this._manualTimer[room.id]);
    this._manualTimer[room.id] = setTimeout(async () => {
      await this._ws({ type: "heating_control/set_manual", room_id: room.id, temperature: t });
      // Anzeige erst freigeben, wenn kein neuerer Tipp dazwischenkam
      if (this._pendingManual[room.id] === t) delete this._pendingManual[room.id];
      this._render();
    }, MANUAL_DEBOUNCE_MS);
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
  _state(id) { return id && this._hass ? this._hass.states[id] : undefined; }
  _friendly(id) { const s = this._state(id); return (s && s.attributes.friendly_name) || id; }
  _room(id) { return this._draft && this._draft.rooms.find((r) => r.id === id); }
  _rs(room) { return (this._data && this._data.status.rooms || {})[room.id] || {}; }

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
    if (hw.none) return "kein Thermostat zugeordnet";
    if (hw.off) return "Thermostat aus";
    if (!this._draft.enabled) return "pausiert";
    if (st.window_open) return "Fenster offen";
    if (this._isManual(room)) return st.next_change ? `manuell bis ${st.next_change}` : "manuell bis Mitternacht";
    return st.next_change ? `ab ${st.next_change}: ${fmtT(st.next_temp)}` : "bis Mitternacht";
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
    else if (!this._draft || !this._data) body = `<div class="msg">Lade …</div>`;
    else if (this._view && this._room(this._view)) body = this._renderRoomView(this._room(this._view));
    else {
      const s = this._config.sections || ALL_SECTIONS;
      body = [
        s.includes("today") ? this._renderProfile() : "",
        s.includes("rooms") ? this._renderRooms() : "",
        s.includes("week") ? this._renderWeek() : "",
        s.includes("settings") ? this._renderSettings() : "",
      ].join("");
    }
    const title = this._config.title;
    this.shadowRoot.innerHTML = `<style>${STYLE}</style>
      <ha-card>
        ${title || this._draft ? `<div class="head">
          <div class="title">${esc(title)}</div>
          ${this._renderSaveState()}
          ${this._draft ? `<label class="switch" title="Heating Control aktiv">
            <input type="checkbox" data-act="enabled" ${this._draft.enabled ? "checked" : ""}>
            <span>${this._draft.enabled ? "Aktiv" : "Pausiert"}</span></label>` : ""}
        </div>` : ""}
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

  // ---------- Übersicht

  _renderProfile() {
    const st = this._data.status;
    const period = st.period;
    const upcoming = (st.periods || []).filter((p) => !period || p.start !== period.start);
    let main;
    if (period) {
      // Ein laufender Zeitraum überstimmt „Profil heute“, daher keine Profilwahl
      main = `<div class="banner">
        <div><strong>${esc(this._dtName(period.day_type))}</strong> bis ${esc(fmtWhen(period.end))}</div>
        <button class="btn small" data-act="perclear">Zeitraum beenden</button></div>`;
    } else {
      const chips = this._draft.day_types.map((d) => `
        <button class="seg-btn ${d.id === st.today ? "on" : ""}" data-act="today" data-id="${esc(d.id)}">${esc(d.name)}</button>`).join("");
      let hint = `${WEEKDAY_LABELS[st.weekday]} · laut Wochenplan: ${esc(this._dtName(st.planned))}`;
      if (st.holiday) hint += " (Feiertag)";
      if (st.override_active) hint += ` · gilt bis Mitternacht · <a href="#" data-act="today" data-id="${esc(st.planned)}">zurück zum Wochenplan</a>`;
      main = `<div class="segmented">${chips}</div><div class="hint">${hint}</div>`;
    }
    const list = upcoming.length ? `<ul class="periods">${upcoming.map((p) => `
      <li><span>${esc(this._dtName(p.day_type))}: ${esc(fmtWhen(p.start))} bis ${esc(fmtWhen(p.end))}</span>
        <button class="btn small" data-act="perclear" data-start="${esc(p.start)}" aria-label="Zeitraum löschen">Löschen</button></li>`).join("")}</ul>` : "";
    return `<section>
      <h3>Profil heute</h3>
      ${main}
      ${list}
      ${this._renderPeriodForm()}
    </section>`;
  }

  _periodDefaults() {
    const start = new Date();
    start.setSeconds(0, 0);
    const end = new Date(start.getTime() + 7 * 864e5);
    const away = this._draft.day_types.find((d) => d.id === "abwesend") || this._draft.day_types[0];
    return { start: localKey(start), end: localKey(end), day_type: away.id };
  }

  _renderPeriodForm() {
    const f = this._periodForm;
    if (!f) return `<div class="actions"><button class="btn small" data-act="peropen">Zeitraum planen (Urlaub)</button></div>`;
    const opts = this._draft.day_types.map((d) =>
      `<option value="${esc(d.id)}" ${d.id === f.day_type ? "selected" : ""}>${esc(d.name)}</option>`).join("");
    return `<div class="rform">
      <label class="field"><span>Von</span>
        <input type="datetime-local" value="${esc(f.start)}" data-keep data-act="perstart"></label>
      <label class="field"><span>Bis (ab dann gilt wieder der normale Plan)</span>
        <input type="datetime-local" value="${esc(f.end)}" data-keep data-act="perend"></label>
      <label class="field"><span>Profil</span>
        <select data-keep data-act="pertype">${opts}</select></label>
      <div class="actions">
        <button class="btn small" data-act="persave">Speichern</button>
        <button class="btn small" data-act="percancel">Abbrechen</button>
      </div>
    </div>`;
  }

  _renderRooms() {
    if (!this._draft.rooms.length) {
      return `<section><h3>Räume</h3><div class="msg">Noch keine Räume. Lege unten unter „Einstellungen“ deinen ersten Raum an.</div></section>`;
    }
    const tiles = this._draft.rooms.map((room) => this._renderTile(room)).join("");
    return `<section><h3>Räume</h3><div class="grid">${tiles}</div></section>`;
  }

  _renderTile(room) {
    const target = this._target(room);
    const hw = this._roomHw(room);
    const manual = this._isManual(room);
    const dim = hw.off || hw.none || !this._draft.enabled;
    return `<button class="tile ${dim ? "dim" : ""}" data-act="open" data-room="${esc(room.id)}" style="--accent:${tempColor(target)}">
      <div class="tile-top">
        <span class="tile-name">${esc(room.name)}</span>
        ${hw.heating ? FLAME : ""}
        ${hw.unavailable ? `<span class="warn-dot" title="${hw.unavailable} Thermostat(e) nicht erreichbar">!</span>` : ""}
      </div>
      <div class="tile-temps">
        <div class="ist"><div><span class="big">${fmtN(this._roomTemp(room))}</span><span class="unit">°C</span></div><small>Ist</small></div>
        <div class="soll ${manual ? "manual" : ""}"><span class="pill">${fmtT(target)}</span><small>${manual ? "Soll · manuell" : "Soll"}</small></div>
      </div>
      <div class="tile-sub">${esc(this._roomSub(room))}</div>
    </button>`;
  }

  // ---------- Raumansicht

  _renderRoomView(room) {
    const st = this._rs(room);
    const target = this._target(room);
    const manual = this._isManual(room);
    const hw = this._roomHw(room);
    const today = this._data.status.today;
    const src = this._src(room, today);
    const profile = `„${esc(this._dtName(today))}“` + (src !== today ? ` wie „${esc(this._dtName(src))}“` : "");
    let status;
    if (hw.none) status = "Noch kein Thermostat zugeordnet, siehe Raum-Einstellungen unten.";
    else if (hw.off) status = "Alle Thermostate stehen auf Aus und werden nicht angesteuert.";
    else if (!this._draft.enabled) status = "Heating Control ist pausiert.";
    else if (manual) {
      status = `Manuell ${fmtT(target)} bis ${st.next_change || "Mitternacht"}, danach wieder laut Plan (${profile}).
        <a href="#" data-act="reset" data-room="${esc(room.id)}">Zurück zum Plan</a>`;
    } else {
      status = `Laut Plan ${profile}${st.next_change ? `, ab ${st.next_change} ${fmtT(st.next_temp)}` : " bis Mitternacht"}.`;
    }

    const trvs = room.climate_entities.map((id) => {
      const s = this._state(id);
      const a = s ? s.attributes : {};
      let state = "nicht gefunden";
      if (s && s.state === "unavailable") state = "nicht erreichbar";
      else if (s) state = `${fmtT(a.current_temperature)} · Soll ${fmtT(a.temperature)}${s.state === "off" ? " · aus" : ""}`;
      return `<div class="trv ${!s || s.state === "unavailable" ? "bad" : ""}">
        <span>${esc(this._friendly(id))}</span>
        <span class="trv-state">${a.hvac_action === "heating" ? FLAME : ""}${esc(state)}</span>
      </div>`;
    }).join("");

    return `<div class="room-head">
        <button class="back" data-act="back" aria-label="Zurück zur Übersicht">‹</button>
        <div class="room-title">${esc(room.name)}</div>
      </div>
      <section class="control" style="--accent:${tempColor(target)}">
        <div class="ctl-ist">
          <small>Raumtemperatur</small>
          <div><span class="huge">${fmtN(this._roomTemp(room))}</span><span class="unit">°C</span></div>
          ${hw.heating ? `<div class="heating">${FLAME} heizt</div>` : ""}
        </div>
        <div class="ctl-soll ${manual ? "manual" : ""}">
          <small>Solltemperatur</small>
          <div class="dial">
            <button data-act="bump" data-room="${esc(room.id)}" data-d="-0.5" aria-label="kälter">−</button>
            <span class="dial-val">${fmtN(target)}<span class="unit">°C</span></span>
            <button data-act="bump" data-room="${esc(room.id)}" data-d="0.5" aria-label="wärmer">+</button>
          </div>
        </div>
      </section>
      <div class="hint status">${status}</div>
      ${trvs ? `<div class="trvs">${trvs}</div>` : ""}
      ${this._renderEditor(room)}
      ${this._renderRoomSettings(room)}`;
  }

  _renderEditor(room) {
    const st = this._data.status;
    const tab = this._tab[room.id] || st.today;
    const src = this._src(room, tab);
    const linked = src !== tab;
    const points = room.schedules[src] || [];
    const tabs = this._draft.day_types.map((d) => {
      const s = this._src(room, d.id);
      return `<button class="tab ${d.id === tab ? "on" : ""} ${s !== d.id ? "linked" : ""}" data-act="tab" data-room="${esc(room.id)}" data-id="${esc(d.id)}"
        ${s !== d.id ? `title="wie ${esc(this._dtName(s))}"` : ""}>${esc(d.name)}${d.id === st.today ? " ·&nbsp;heute" : ""}</button>`;
    }).join("");

    // „wie Profil X“: nur Profile anbieten, die nicht (über Umwege) auf dieses Profil zeigen
    const sameOpts = this._draft.day_types
      .filter((d) => d.id !== tab && this._src(room, d.id) !== tab)
      .map((d) => `<option value="${esc(d.id)}" ${room.same_as && room.same_as[tab] === d.id ? "selected" : ""}>wie ${esc(d.name)}</option>`).join("");
    const sameAs = sameOpts ? `<label class="sameas">Heizplan
        <select data-keep data-act="sameas" data-room="${esc(room.id)}">
          <option value="" ${linked ? "" : "selected"}>eigener Plan</option>${sameOpts}
        </select></label>` : "";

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
      .map((d) => `<option value="t:${esc(d.id)}">Profil ${esc(d.name)} (${esc(room.name)})</option>`).join("")
      + this._draft.rooms.filter((r) => r.id !== room.id)
        .map((r) => `<option value="r:${esc(r.id)}">${esc(this._dtName(tab))} aus ${esc(r.name)}</option>`).join("");

    return `<section>
      <h3>Heizplan je Profil</h3>
      <div class="tabs">${tabs}</div>
      ${sameAs}
      <div class="timeline">${segs}${marker}</div>
      <div class="ticks"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
      ${linked ? `<div class="hint">${esc(room.name)} nutzt an „${esc(this._dtName(tab))}“ den Plan von „${esc(this._dtName(src))}“. Änderungen daran gelten auch hier.
        <a href="#" data-act="tab" data-room="${esc(room.id)}" data-id="${esc(src)}">Plan „${esc(this._dtName(src))}“ bearbeiten</a></div>` : `${rows}
      <div class="actions">
        <button class="btn" data-act="padd" data-room="${esc(room.id)}">+ Zeitpunkt</button>
        ${copyOpts ? `<select data-keep data-act="copy" data-room="${esc(room.id)}">
          <option value="">Übernehmen von …</option>${copyOpts}</select>` : ""}
      </div>`}
    </section>`;
  }

  _renderRoomSettings(room) {
    const open = !!this._roomSettings[room.id];
    return `<section>
      <button class="sect-toggle" data-act="rsettings" data-room="${esc(room.id)}">${open ? "▾" : "▸"} Raum-Einstellungen</button>
      ${open ? this._renderRoomForm(room) : ""}
    </section>`;
  }

  // ---------- Übersicht, unten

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
      <div class="hint">Standardprofil je Wochentag. Für einzelne Tage oben unter „Profil heute“ umschalten.</div></section>`;
  }

  _renderSettings() {
    const open = this._settingsOpen;
    let inner = "";
    if (open) {
      const d = this._draft;
      const roomList = d.rooms.map((r) => `
        <div class="srow">
          <span><b>${esc(r.name)}</b><small>${r.climate_entities.length} Thermostat(e)${r.wall_thermostat ? " · Wandthermostat" : ""}${r.temp_sensor ? " · Sensor" : ""}</small></span>
          <button class="btn small" data-act="redit" data-room="${esc(r.id)}">Bearbeiten</button>
        </div>`).join("");
      const dts = d.day_types.map((t, i) => `
        <div class="srow">
          <input type="text" value="${esc(t.name)}" maxlength="40" data-keep data-act="dtname" data-i="${i}">
          ${d.day_types.length > 1 ? `<button class="del" data-act="dtdel" data-i="${i}" aria-label="löschen">✕</button>` : ""}
        </div>`).join("");
      // Nur Sensoren der Integration „Workday“ anbieten (plus den bisher gewählten).
      const binaries = this._entities("binary_sensor").filter((id) =>
        id === d.workday_entity || this._hass.entities?.[id]?.platform === "workday");
      const holidayOpts = `<option value="">– kein Feiertagssensor –</option>` + binaries.map((id) =>
        `<option value="${esc(id)}" ${id === d.workday_entity ? "selected" : ""}>${esc(this._friendly(id))}</option>`).join("");
      const holidayType = d.day_types.map((t) =>
        `<option value="${esc(t.id)}" ${t.id === d.holiday_day_type ? "selected" : ""}>${esc(t.name)}</option>`).join("");
      inner = `
        <h4>Räume</h4>${roomList}
        <div class="srow"><input type="text" placeholder="Neuer Raum, z. B. Wohnzimmer" maxlength="40" data-keep id="newroom">
          <button class="btn small" data-act="radd">Anlegen</button></div>
        <h4>Profile</h4>${dts}
        <div class="srow"><input type="text" placeholder="Neues Profil, z. B. Gäste" maxlength="40" data-keep id="newdt">
          <button class="btn small" data-act="dtadd">Anlegen</button></div>
        <div class="hint">Ein neues Profil startet in jedem Raum als Kopie des heutigen Heizplans.</div>
        <h4>Fenster</h4>
        <label class="check"><input type="checkbox" data-act="trvwin" ${d.trv_window_detection ? "checked" : ""}>
          Eigene Fenstererkennung der Thermostate einschalten (SONOFF TRVZB: erkennt einen Temperatursturz am Heizkörper)</label>
        <label class="field"><span>Temperatur bei offenem Fenster (°C, nur mit Fensterkontakten)</span>
          <input type="number" min="4" max="35" step="0.5" value="${esc(d.window_temp ?? 7)}" data-keep data-act="wintemp"></label>
        <label class="field"><span>Verzögerung, bis ein offenes Fenster zählt (Sekunden)</span>
          <input type="number" min="0" max="600" step="10" value="${esc(d.window_delay ?? 60)}" data-keep data-act="windelay"></label>
        <h4>Feiertage</h4>
        <label class="field"><span>Arbeitstag-Sensor (Integration „Workday“)</span>
          <select data-keep data-act="workday">${holidayOpts}</select></label>
        ${binaries.length ? "" : `<div class="hint">Noch kein Workday-Sensor vorhanden. Unter Einstellungen → Geräte &amp; Dienste die Integration „Workday“ hinzufügen (Deutschland, Region z. B. Bayern oder Augsburg).</div>`}
        <label class="field"><span>An Feiertagen (Mo–Fr) gilt</span>
          <select data-keep data-act="holidaytype">${holidayType}</select></label>`;
    }
    return `<section>
      <button class="sect-toggle" data-act="settings">${open ? "▾" : "▸"} Einstellungen</button>
      ${inner}
    </section>`;
  }

  _renderWindowSensors(r) {
    // Nur Kontakte, die sich als Fenster, Tür oder Öffnung melden (plus bereits gewählte)
    const contacts = this._entities("binary_sensor", (s) =>
      ["window", "door", "opening", "garage_door"].includes(s.attributes.device_class))
      .filter((id) => !id.startsWith("binary_sensor.heating_control"));
    const ids = [...new Set([...(r.window_sensors || []), ...contacts])];
    if (!ids.length) {
      return `<div class="field"><span>Fensterkontakte</span><div class="hint">Keine Fenster- oder Türkontakte gefunden. Ohne Kontakte kann die eigene Erkennung der Thermostate genutzt werden (Einstellungen → Fenster).</div></div>`;
    }
    const checks = ids.map((id) => `
      <label class="check"><input type="checkbox" data-act="rwin" data-room="${esc(r.id)}" data-entity="${esc(id)}" ${(r.window_sensors || []).includes(id) ? "checked" : ""}>
        ${esc(this._friendly(id))}</label>`).join("");
    return `<div class="field"><span>Fensterkontakte (Raum geht auf Frostschutz, solange ein Fenster offen ist)</span><div class="checks">${checks}</div></div>`;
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
      ${this._renderWindowSensors(r)}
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

  _act(e, el) {
    const a = el.dataset.act;
    const room = el.dataset.room ? this._room(el.dataset.room) : null;
    const i = el.dataset.i !== undefined ? Number(el.dataset.i) : null;
    if (el.tagName === "A" || el.tagName === "BUTTON") e.preventDefault();
    const d = this._draft;
    const st = this._data && this._data.status;
    const tab = room ? (this._tab[room.id] || st.today) : null;
    const pts = room ? room.schedules[this._src(room, tab)] : null;

    switch (a) {
      case "enabled":
        d.enabled = el.checked; this._changed(); return;
      case "today":
        this._ws({ type: "heating_control/set_today", day_type: el.dataset.id }); return;
      case "peropen":
        this._periodForm = this._periodDefaults(); this._render(); return;
      case "percancel":
        this._periodForm = null; this._render(); return;
      case "perstart":
        this._periodForm.start = el.value; return;
      case "perend":
        this._periodForm.end = el.value; return;
      case "pertype":
        this._periodForm.day_type = el.value; return;
      case "persave": {
        const f = this._periodForm;
        this._ws({ type: "heating_control/set_period", start: f.start, end: f.end, day_type: f.day_type })
          .then((ok) => { if (ok) { this._periodForm = null; this._saveState = ""; this._render(); } });
        return;
      }
      case "perclear":
        this._ws(el.dataset.start
          ? { type: "heating_control/clear_period", start: el.dataset.start }
          : { type: "heating_control/clear_period" });
        return;
      case "open":
        this._openRoom(room.id); return;
      case "back":
        this._closeRoom(); return;
      case "tab":
        this._tab[room.id] = el.dataset.id; this._render(); return;
      case "bump":
        this._bumpManual(room, Number(el.dataset.d)); return;
      case "reset":
        delete this._pendingManual[room.id];
        clearTimeout(this._manualTimer[room.id]);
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
        let src;
        if (v.startsWith("t:")) src = room.schedules[this._src(room, v.slice(2))];
        else { const other = this._room(v.slice(2)); src = other.schedules[this._src(other, tab)]; }
        if (src) room.schedules[tab] = clone(src);
        this._changed(); return;
      }
      case "sameas":
        room.same_as = { ...(room.same_as || {}) };
        if (el.value) room.same_as[tab] = el.value;
        else delete room.same_as[tab];
        this._changed(); return;
      case "week":
        d.week[el.dataset.day] = el.value; this._changed(); return;
      case "settings":
        this._settingsOpen = !this._settingsOpen; this._render(); return;
      case "rsettings":
        this._roomSettings[room.id] = !this._roomSettings[room.id]; this._render(); return;
      case "redit":
        this._openRoom(room.id, true); return;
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
      case "rwin": {
        const id = el.dataset.entity, cur = room.window_sensors || [];
        room.window_sensors = el.checked ? [...cur, id] : cur.filter((x) => x !== id);
        this._changed(); return;
      }
      case "trvwin":
        d.trv_window_detection = el.checked; this._changed(); return;
      case "wintemp": {
        const v = Number(el.value);
        if (Number.isFinite(v) && v >= MIN_T && v <= MAX_T) { d.window_temp = v; this._changed(); }
        return;
      }
      case "windelay": {
        const v = Math.round(Number(el.value));
        if (Number.isFinite(v) && v >= 0 && v <= 600) { d.window_delay = v; this._changed(); }
        return;
      }
      case "rext":
        room.external_sensor = el.checked; this._changed(); return;
      case "rdel":
        if (!confirm(`Raum „${room.name}“ mit allen Heizplänen löschen?`)) return;
        d.rooms = d.rooms.filter((r) => r !== room);
        if (this._view === room.id) this._closeRoom();
        this._changed(); return;
      case "radd": {
        const input = this.shadowRoot.getElementById("newroom");
        const name = input.value.trim();
        if (!name) return;
        const id = slug(name, new Set(d.rooms.map((r) => r.id)));
        d.rooms.push({ id, name, climate_entities: [], temp_sensor: null, wall_thermostat: null, external_sensor: false, schedules: {}, same_as: {} });
        this._changed();
        this._openRoom(id, true); return;
      }
      case "dtname":
        if (el.value.trim()) { d.day_types[i].name = el.value.trim(); this._changed(); } return;
      case "dtdel": {
        const gone = d.day_types[i];
        if (!confirm(`Profil „${gone.name}“ mit allen zugehörigen Heizplänen löschen?`)) return;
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
        for (const k of Object.keys(this._tab)) if (this._tab[k] === gone.id) delete this._tab[k];
        this._changed(); return;
      }
      case "dtadd": {
        const input = this.shadowRoot.getElementById("newdt");
        const name = input.value.trim();
        if (!name) return;
        const id = slug(name, new Set(d.day_types.map((t) => t.id)));
        d.day_types.push({ id, name });
        // Neues Profil startet als Kopie des heutigen Plans
        for (const r of d.rooms) r.schedules[id] = clone(r.schedules[this._src(r, st.today)] || [{ time: "00:00", temp: 18 }]);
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
section { margin-top: 16px; }
h3 { margin: 0 0 8px; font-size: .85em; font-weight: 500; color: var(--secondary-text-color); text-transform: uppercase; letter-spacing: .05em; }
h4 { margin: 14px 0 6px; font-weight: 500; }
.msg { padding: 8px 0; color: var(--secondary-text-color); }
.msg.warn { color: var(--error-color, #db4437); }
.banner { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 12px; border-radius:8px; background: color-mix(in srgb, var(--primary-color) 14%, transparent); }
.periods { list-style:none; margin:8px 0 0; padding:0; }
.periods li { display:flex; align-items:center; justify-content:space-between; gap:10px; padding:4px 0; font-size:.9em; }
.hint { font-size: .85em; color: var(--secondary-text-color); margin-top: 6px; line-height: 1.4; }
a { color: var(--primary-color); }
button { font: inherit; color: inherit; cursor: pointer; }
.unit { font-size: .45em; font-weight: 400; margin-left: 2px; vertical-align: super; color: var(--secondary-text-color); }

/* Profilwahl */
.segmented { display:flex; flex-wrap:wrap; gap:6px; }
.seg-btn { border: 1px solid var(--divider-color); background: none; border-radius: 20px; padding: 8px 16px; font-weight: 500; }
.seg-btn.on { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: var(--primary-color); }

/* Raumkacheln */
.grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 10px; }
.tile { display:flex; flex-direction:column; gap: 8px; text-align:left; padding: 12px 14px; border-radius: 12px;
  border: 1px solid var(--divider-color); border-top: 4px solid var(--accent);
  background: var(--secondary-background-color, rgba(127,127,127,.06)); min-width:0; transition: transform .1s; }
.tile:hover { transform: translateY(-1px); }
.tile.dim { opacity: .6; }
.tile-top { display:flex; align-items:center; gap: 6px; min-width:0; }
.tile-name { font-weight: 600; flex: 1; overflow:hidden; text-overflow: ellipsis; white-space: nowrap; }
.tile-temps { display:flex; align-items:flex-end; justify-content: space-between; gap: 8px; }
.ist, .soll { display:flex; flex-direction:column; }
.ist small, .soll small { font-size: .75em; color: var(--secondary-text-color); }
.ist .big { font-size: 2em; font-weight: 400; line-height: 1; }
.ist > div { white-space: nowrap; }
.soll { align-items:flex-end; }
.pill { font-weight: 600; padding: 3px 10px; border-radius: 14px; border: 2px solid var(--accent); white-space: nowrap; }
.soll.manual .pill { border-style: dashed; }
.tile-sub { font-size: .78em; color: var(--secondary-text-color); }
.flame { width: 18px; height: 18px; color: #e8590c; flex: none; vertical-align: middle; }
.warn-dot { width: 18px; height: 18px; border-radius: 50%; background: var(--error-color, #db4437); color:#fff; font-size: .75em; font-weight: 700; display:flex; align-items:center; justify-content:center; }

/* Raumansicht */
.room-head { display:flex; align-items:center; gap: 6px; }
.back { background:none; border:none; font-size: 1.8em; line-height: 1; width: 40px; height: 40px; border-radius: 50%; }
.back:hover { background: var(--secondary-background-color, rgba(127,127,127,.1)); }
.room-title { font-size: 1.3em; font-weight: 500; }
.control { display:flex; align-items:center; justify-content: space-around; gap: 16px; flex-wrap: wrap;
  padding: 16px; border-radius: 14px; border: 1px solid var(--divider-color); border-top: 4px solid var(--accent); }
.ctl-ist, .ctl-soll { display:flex; flex-direction:column; align-items:center; gap: 6px; }
.ctl-ist small, .ctl-soll small { color: var(--secondary-text-color); font-size: .8em; text-transform: uppercase; letter-spacing: .05em; }
.huge { font-size: 3em; line-height: 1; }
.heating { display:flex; align-items:center; gap: 4px; font-size: .85em; color: #e8590c; }
.dial { display:flex; align-items:center; gap: 6px; }
.dial button { width: 52px; height: 52px; border-radius: 50%; border: 1px solid var(--divider-color); background: none; font-size: 1.6em; }
.dial button:active { background: var(--secondary-background-color, rgba(127,127,127,.15)); }
.dial-val { font-size: 2.4em; font-weight: 500; min-width: 3.2em; text-align:center; border-bottom: 3px solid var(--accent); }
.ctl-soll.manual .dial-val { border-bottom-style: dashed; }
.status { text-align:center; }
.trvs { margin-top: 10px; display:flex; flex-direction:column; gap: 2px; }
.trv { display:flex; justify-content: space-between; gap: 8px; font-size: .85em; color: var(--secondary-text-color); padding: 2px 0; }
.trv.bad { color: var(--error-color, #db4437); }
.trv-state { display:flex; align-items:center; gap: 4px; white-space: nowrap; }
.trv .flame { width: 14px; height: 14px; }

/* Heizplan */
.tabs { display:flex; gap:6px; overflow-x:auto; padding-bottom:6px; }
.tab { border: 1px solid var(--divider-color); background: none; border-radius: 18px; white-space: nowrap; font-size: .85em; padding: 5px 12px; }
.tab.linked { border-style: dashed; }
.sameas { display:flex; align-items:center; gap: 8px; font-size: .85em; color: var(--secondary-text-color); margin: 2px 0 6px; }
.tab.on { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: var(--primary-color); }
.timeline { position:relative; display:flex; height: 30px; border-radius: 6px; overflow:hidden; margin-top: 4px; }
.seg { display:flex; align-items:center; justify-content:center; color:#fff; font-size:.75em; text-shadow: 0 0 2px rgba(0,0,0,.4); overflow:hidden; white-space:nowrap; }
.marker { position:absolute; top:0; bottom:0; width:2px; background: var(--primary-text-color); }
.ticks { display:flex; justify-content:space-between; font-size:.7em; color: var(--secondary-text-color); margin: 2px 0 6px; }
.pt { display:flex; align-items:center; gap: 10px; padding: 3px 0; }
.time { width: 7.5em; font: inherit; padding: 6px; border:1px solid var(--divider-color); border-radius: 6px; background: var(--card-background-color); color: var(--primary-text-color); box-sizing: border-box; }
.time.fixed { border-color: transparent; }
.setp { display:flex; align-items:center; border:1px solid var(--divider-color); border-radius: 20px; }
.setp button { background:none; border:none; width: 36px; height: 36px; font-size: 1.2em; }
.setp span { min-width: 3.4em; text-align:center; font-weight: 500; }
.tval { border-bottom: 3px solid; }
.del { background:none; border:none; color: var(--secondary-text-color); width: 36px; height: 36px; }
.del-ph { width: 36px; }
.actions { display:flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.btn { border:1px solid var(--primary-color); color: var(--primary-color); background:none; border-radius: 6px; padding: 6px 12px; }
.btn.small { padding: 4px 10px; font-size: .9em; }
.btn.danger { border-color: var(--error-color, #db4437); color: var(--error-color, #db4437); margin-top: 8px; }
select, input[type=text] { font: inherit; padding: 6px; border:1px solid var(--divider-color); border-radius: 6px; background: var(--card-background-color); color: var(--primary-text-color); max-width: 100%; box-sizing: border-box; }

/* Wochenplan und Einstellungen */
.week { display:grid; gap: 4px; max-width: 440px; }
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
@media (max-width: 480px) {
  .grid { grid-template-columns: 1fr 1fr; gap: 8px; }
  .tile { padding: 10px; }
  .ist .big { font-size: 1.7em; }
  .pill { padding: 2px 7px; }
}
`;

if (!customElements.get("heating-control-card")) {
  customElements.define("heating-control-card", HeatingControlCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "heating-control-card",
    name: "Heating Control",
    description: "Heizpläne pro Raum mit Profilen (Büro, Homeoffice, …)",
    preview: false,
  });
}
