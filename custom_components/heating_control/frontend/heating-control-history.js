// Heating Control: Tab „Verlauf“ der Seite „Heizung“. Zeigt je Raum die gemessene
// Raumtemperatur (Linie, bei Stunden-/Tageswerten mit Min–Max-Band) gegen den Sollwert
// (gestrichelte Treppe), darunter Heiz- und Fensterzeiten und eine kurze Auswertung.
// Die Daten kommen aus dem Recorder von HA (Websocket „heating_control/history“).
// Das Diagramm ist eigenes SVG: keine HA-internen Diagramm-Elemente, die sich mit einem
// HA-Update ändern könnten.
const VERSION_QUERY = new URL(import.meta.url).search;
const { hcLocalize, hcLang } = await import(new URL(`./heating-control-card.js${VERSION_QUERY}`, import.meta.url).href);
const { LitElement, html, svg, css, nothing } =
  await import(new URL(`./heating-control-vendor.js${VERSION_QUERY}`, import.meta.url).href);

// MDI-Pfade (Pfeile zum Blättern), wie in @mdi/js
const mdiChevronLeft = "M15.41,16.58L10.83,12L15.41,7.41L14,6L8,12L14,18L15.41,16.58Z";
const mdiChevronRight = "M8.59,16.58L13.17,12L8.59,7.41L10,6L16,12L10,18L8.59,16.58Z";

const RANGES = ["day", "week", "month", "year"];
const RESOLUTION_MS = { "5minute": 5 * 60e3, hour: 3600e3, day: 86400e3 };
// Neu laden, solange der aktuelle Zeitraum angezeigt wird
const REFRESH_MS = 5 * 60e3;
const ROOM_KEY = "heating_control_history_room";
const HOUR = 3600e3, DAY = 86400e3;

class HeatingControlHistory extends LitElement {
  static properties = {
    hass: { attribute: false },
    _rooms: { state: true },
    _room: { state: true },
    _range: { state: true },
    _offset: { state: true },
    _data: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _hover: { state: true },
    _width: { state: true },
  };

  constructor() {
    super();
    this._rooms = null;
    this._room = null;
    this._range = "day";
    this._offset = 0;
    this._data = null;
    this._width = 600;
    this._req = 0;
  }

  _t(key, vars) { return hcLocalize(this.hass, key, vars); }

  connectedCallback() {
    super.connectedCallback();
    this._timer = setInterval(() => { if (this._offset === 0 && !document.hidden) this._load(true); }, REFRESH_MS);
    if (this.hass && this._rooms) this._load();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    clearInterval(this._timer);
    this._resize?.disconnect();
  }

  firstUpdated() {
    this._resize = new ResizeObserver((entries) => {
      const w = Math.round(entries[0].contentRect.width);
      if (w > 0 && Math.abs(w - this._width) > 1) this._width = w;
    });
    const box = this.renderRoot.querySelector(".chart-box");
    if (box) this._resize.observe(box);
  }

  willUpdate(changed) {
    if (changed.has("hass") && this.hass && this._rooms == null && !this._roomsLoading) this._loadRooms();
  }

  async _loadRooms() {
    this._roomsLoading = true;
    try {
      const res = await this.hass.callWS({ type: "heating_control/get" });
      this._rooms = res.config.rooms.map((r) => ({ id: r.id, name: r.name }));
      let saved = null;
      try { saved = localStorage.getItem(ROOM_KEY); } catch (e) { /* privater Modus */ }
      this._room = this._rooms.find((r) => r.id === saved)?.id || this._rooms[0]?.id || null;
      this._load();
    } catch (err) {
      this._error = err?.message || String(err);
    } finally {
      this._roomsLoading = false;
    }
  }

  async _load(quiet = false) {
    if (!this.hass || !this._room) return;
    const req = ++this._req;
    if (!quiet) { this._loading = true; this._hover = null; }
    try {
      const data = await this.hass.callWS({
        type: "heating_control/history", room_id: this._room, range: this._range, offset: this._offset,
      });
      if (req !== this._req) return;
      this._data = data;
      this._error = null;
    } catch (err) {
      if (req !== this._req) return;
      this._data = null;
      this._error = await this._errText(err);
    } finally {
      if (req === this._req) this._loading = false;
    }
  }

  // Fehler des Servers in der Sprache des Nutzers (Übersetzung aus translations/*.json)
  async _errText(err) {
    if (err?.translation_key && this.hass.loadBackendTranslation) {
      try {
        const localize = await this.hass.loadBackendTranslation("exceptions", "heating_control");
        const text = localize?.(`component.heating_control.exceptions.${err.translation_key}.message`, err.translation_placeholders || {});
        if (text) return text;
      } catch (e) { /* Fallback: Text des Servers */ }
    }
    return err?.message || String(err);
  }

  _setRoom(id) {
    if (!id || id === this._room) return;
    this._room = id;
    try { localStorage.setItem(ROOM_KEY, id); } catch (e) { /* privater Modus */ }
    this._load();
  }

  _setRange(range) {
    if (!range || range === this._range) return;
    this._range = range;
    this._offset = 0;
    this._load();
  }

  _page(delta) {
    const next = Math.max(0, this._offset + delta);
    if (next === this._offset) return;
    this._offset = next;
    this._load();
  }

  // ------------------------------------------------------------ Formatierung

  get _locale() { return this.hass?.locale?.language || (hcLang(this.hass) === "de" ? "de-DE" : "en-GB"); }

  _fmt(ts, opts) {
    try { return new Intl.DateTimeFormat(this._locale, opts).format(new Date(ts)); } catch (e) { return new Date(ts).toLocaleString(); }
  }

  _fmtNum(v, digits = 1) {
    if (v == null || Number.isNaN(v)) return "–";
    return new Intl.NumberFormat(this._locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  }

  get _unit() { return this.hass?.config?.unit_system?.temperature || "°C"; }

  _fmtT(v) { return v == null ? "–" : `${this._fmtNum(v)} ${this._unit}`; }

  _fmtDuration(ms) {
    const total = Math.round(ms / 60e3);
    const h = Math.floor(total / 60), m = total % 60;
    return this._t("hist_duration", { h, m });
  }

  _periodLabel(d) {
    if (this._range === "day" && this._offset === 0) return this._t("hist_last_24h");
    const short = { day: "2-digit", month: "2-digit" };
    if (this._range === "day") {
      return `${this._fmt(d.start, { ...short, hour: "2-digit", minute: "2-digit" })} – ${this._fmt(d.end, { ...short, hour: "2-digit", minute: "2-digit" })}`;
    }
    if (this._range === "year") {
      return `${this._fmt(d.start, { month: "short", year: "numeric" })} – ${this._fmt(d.end, { month: "short", year: "numeric" })}`;
    }
    return `${this._fmt(d.start, short)} – ${this._fmt(d.end, { ...short, year: "numeric" })}`;
  }

  // ------------------------------------------------------------ Auswertung

  _series(d) {
    const res = RESOLUTION_MS[d.resolution] || HOUR;
    const temps = d.temperature.filter((p) => p[1] != null).map(([t, mean, min, max]) => ({
      t: t + res / 2, from: t, to: t + res, mean, min: min ?? mean, max: max ?? mean,
    }));
    const targets = d.target.filter((p) => p[1] != null).map(([t, v]) => ({ from: t, to: t + res, v }));
    return { res, temps, targets };
  }

  _stats(d, s) {
    if (!s.temps.length) return null;
    const out = {
      avg: s.temps.reduce((a, p) => a + p.mean, 0) / s.temps.length,
      min: Math.min(...s.temps.map((p) => p.min)),
      max: Math.max(...s.temps.map((p) => p.max)),
    };
    // Anteil der Zeit, in der es mehr als 0,5 °C kälter als gewünscht war (nicht bei Tageswerten)
    if (d.resolution !== "day") {
      const byTime = new Map(s.targets.map((p) => [p.from, p.v]));
      let n = 0, below = 0;
      for (const p of s.temps) {
        const target = byTime.get(p.from);
        if (target == null) continue;
        n += 1;
        if (p.mean < target - 0.5) below += 1;
      }
      if (n) out.below = below / n;
    }
    if (d.bands) {
      out.heating = d.heating.reduce((a, [from, to]) => a + Math.max(0, Math.min(to, d.end) - Math.max(from, d.start)), 0);
    }
    return out;
  }

  // ------------------------------------------------------------ Diagramm

  _ticks(d, plotW) {
    const ticks = [];
    const start = new Date(d.start);
    const narrow = plotW < 460;
    if (this._range === "day") {
      const every = narrow ? 6 : 3;
      const t = new Date(start); t.setMinutes(0, 0, 0);
      while (t.getTime() <= d.end) {
        if (t.getTime() >= d.start && t.getHours() % every === 0) ticks.push({ t: t.getTime(), label: this._fmt(t, { hour: "2-digit", minute: "2-digit" }) });
        t.setHours(t.getHours() + 1);
      }
    } else if (this._range === "week") {
      const t = new Date(start); t.setHours(24, 0, 0, 0);
      while (t.getTime() <= d.end) {
        ticks.push({ t: t.getTime(), label: narrow ? this._fmt(t, { weekday: "short" }) : this._fmt(t, { weekday: "short", day: "numeric" }) });
        t.setDate(t.getDate() + 1);
      }
    } else if (this._range === "month") {
      const t = new Date(start); t.setHours(24, 0, 0, 0);
      while (t.getDay() !== 1) t.setDate(t.getDate() + 1);   // Montage
      while (t.getTime() <= d.end) {
        ticks.push({ t: t.getTime(), label: this._fmt(t, { day: "2-digit", month: "2-digit" }) });
        t.setDate(t.getDate() + 7);
      }
    } else {
      const t = new Date(start.getFullYear(), start.getMonth() + 1, 1);
      const every = narrow ? 2 : 1;
      while (t.getTime() <= d.end) {
        if (t.getMonth() % every === 0) ticks.push({ t: t.getTime(), label: this._fmt(t, { month: "short" }) });
        t.setMonth(t.getMonth() + 1);
      }
    }
    return ticks;
  }

  _chart(d, s) {
    const W = Math.max(280, this._width);
    const narrow = W < 500;
    const left = 44, right = 12, top = 12;
    const plotH = narrow ? 180 : 220;
    const bandRows = d.bands ? (d.has_windows ? 2 : 1) : 0;
    const plotBottom = top + plotH;
    const bandsTop = plotBottom + 10;
    const labelsY = bandsTop + bandRows * 14 + (bandRows ? 14 : 8);
    const H = labelsY + 6;
    const plotW = W - left - right;

    // Wertebereich aus den Messwerten; Sollwerte weit darunter (Fenster, aus) werden abgeschnitten
    let lo = Math.min(...s.temps.map((p) => p.min)), hi = Math.max(...s.temps.map((p) => p.max));
    for (const p of s.targets) if (p.v >= lo - 2 && p.v <= hi + 2) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); }
    lo = Math.floor(lo - 0.5); hi = Math.ceil(hi + 0.5);
    if (hi - lo < 4) { const mid = (hi + lo) / 2; lo = Math.floor(mid - 2); hi = lo + 4; }
    const span = hi - lo;
    const step = span <= 6 ? 1 : span <= 12 ? 2 : 5;

    const X = (t) => left + ((t - d.start) / (d.end - d.start)) * plotW;
    const Y = (v) => top + (1 - (Math.max(lo, Math.min(hi, v)) - lo) / span) * plotH;

    // Linie und Band in Abschnitte teilen, wo Messwerte fehlen
    const segments = [];
    let seg = [];
    for (const p of s.temps) {
      if (seg.length && p.from - seg[seg.length - 1].to > s.res * 1.5) { segments.push(seg); seg = []; }
      seg.push(p);
    }
    if (seg.length) segments.push(seg);
    const linePath = segments.map((sg) => sg.map((p, i) => `${i ? "L" : "M"}${X(p.t).toFixed(1)} ${Y(p.mean).toFixed(1)}`).join("")).join("");
    const showBand = d.resolution !== "5minute";
    const bandPath = showBand ? segments.map((sg) =>
      `M${sg.map((p) => `${X(p.t).toFixed(1)} ${Y(p.max).toFixed(1)}`).join("L")}L${[...sg].reverse().map((p) => `${X(p.t).toFixed(1)} ${Y(p.min).toFixed(1)}`).join("L")}Z`).join("") : "";

    // Soll als Treppe
    let targetPath = "";
    let prev = null;
    for (const p of s.targets) {
      const x1 = X(p.from).toFixed(1), x2 = X(p.to).toFixed(1), y = Y(p.v).toFixed(1);
      targetPath += prev && prev.to === p.from ? `V${y}H${x2}` : `M${x1} ${y}H${x2}`;
      prev = p;
    }

    const yTicks = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) yTicks.push(v);
    const xTicks = this._ticks(d, plotW);
    const band = (from, to) => {
      const x1 = X(Math.max(from, d.start)), x2 = X(Math.min(to, d.end));
      return Math.max(1.5, x2 - x1);
    };

    const hover = this._hover;
    return html`
      <svg class="chart" width=${W} height=${H} viewBox="0 0 ${W} ${H}" role="img" aria-label=${this._t("hist_chart_label")}
        @pointermove=${(e) => this._onPointer(e, d, s, X)} @pointerleave=${() => { this._hover = null; }}
        @pointerdown=${(e) => this._onPointer(e, d, s, X)}>
        ${svg`
          <g class="grid">
            ${yTicks.map((v) => svg`<line x1=${left} x2=${W - right} y1=${Y(v)} y2=${Y(v)}></line>
              <text class="ylabel" x=${left - 6} y=${Y(v) + 4}>${this._fmtNum(v, 0)}°</text>`)}
            ${xTicks.map((tk) => svg`<line class="xgrid" x1=${X(tk.t)} x2=${X(tk.t)} y1=${top} y2=${plotBottom}></line>
              <text class="xlabel" x=${X(tk.t)} y=${labelsY}>${tk.label}</text>`)}
          </g>
          ${bandPath ? svg`<path class="range" d=${bandPath}></path>` : nothing}
          <path class="target" d=${targetPath}></path>
          <path class="actual" d=${linePath}></path>
          ${d.bands ? svg`
            <text class="blabel" x=${left - 6} y=${bandsTop + 8}>${this._t("hist_heating_short")}</text>
            <rect class="track" x=${left} y=${bandsTop} width=${plotW} height="8" rx="2"></rect>
            ${d.heating.filter(([from, to]) => to > d.start && from < d.end).map(([from, to]) => svg`<rect class="heat" x=${X(Math.max(from, d.start))} y=${bandsTop} width=${band(from, to)} height="8" rx="2"></rect>`)}
            ${bandRows > 1 ? svg`
              <text class="blabel" x=${left - 6} y=${bandsTop + 22}>${this._t("hist_window_short")}</text>
              <rect class="track" x=${left} y=${bandsTop + 14} width=${plotW} height="8" rx="2"></rect>
              ${d.window.filter(([from, to]) => to > d.start && from < d.end).map(([from, to]) => svg`<rect class="window" x=${X(Math.max(from, d.start))} y=${bandsTop + 14} width=${band(from, to)} height="8" rx="2"></rect>`)}` : nothing}` : nothing}
          ${hover ? svg`<line class="cursor" x1=${hover.x} x2=${hover.x} y1=${top} y2=${plotBottom}></line>
            <circle class="dot" cx=${hover.x} cy=${Y(hover.p.mean)} r="4"></circle>` : nothing}
        `}
      </svg>
      ${hover ? this._tooltip(hover, d, W) : nothing}`;
  }

  _onPointer(e, d, s, X) {
    if (!s.temps.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    let best = s.temps[0], bestDist = Infinity;
    for (const p of s.temps) {
      const dist = Math.abs(X(p.t) - x);
      if (dist < bestDist) { best = p; bestDist = dist; }
    }
    if (bestDist > 40) { this._hover = null; return; }
    const target = s.targets.find((p) => p.from === best.from)?.v;
    this._hover = { x: X(best.t), p: best, target };
  }

  _tooltip(hover, d, W) {
    const { p, target } = hover;
    const when = d.resolution === "day"
      ? this._fmt(p.from, { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" })
      : d.resolution === "hour"
        ? `${this._fmt(p.from, { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`
        : this._fmt(p.from, { hour: "2-digit", minute: "2-digit" });
    const leftSide = hover.x > W / 2;
    const style = leftSide ? `right:${W - hover.x + 10}px` : `left:${hover.x + 10}px`;
    return html`<div class="tooltip" style=${style}>
      <div class="tt-when">${when}</div>
      <div><span class="sw actual"></span>${this._t("hist_actual")}: <b>${this._fmtT(p.mean)}</b></div>
      ${d.resolution !== "5minute" ? html`<div class="tt-sub">${this._fmtNum(p.min)} – ${this._fmtT(p.max)}</div>` : nothing}
      ${target != null ? html`<div><span class="sw target"></span>${this._t("hist_target")}: ${this._fmtT(target)}</div>` : nothing}
    </div>`;
  }

  // ------------------------------------------------------------ Aufbau

  _rangeSelect() {
    const options = RANGES.map((r) => ({ value: r, label: this._t(`hist_range_${r}`) }));
    if (customElements.get("ha-control-select")) {
      return html`<ha-control-select class="ranges" .options=${options} .value=${this._range}
        @value-changed=${(e) => this._setRange(e.detail.value)}></ha-control-select>`;
    }
    return html`<div class="ranges fallback">${options.map((o) => html`<button class=${o.value === this._range ? "on" : ""}
      @click=${() => this._setRange(o.value)}>${o.label}</button>`)}</div>`;
  }

  _roomSelect() {
    const options = (this._rooms || []).map((r) => ({ value: r.id, label: r.name }));
    return html`<ha-selector class="room" .hass=${this.hass} .label=${this._t("hist_room")} .value=${this._room}
      .required=${true} .selector=${{ select: { mode: "dropdown", options } }}
      @value-changed=${(e) => this._setRoom(e.detail.value)}></ha-selector>`;
  }

  render() {
    if (!this.hass) return nothing;
    if (this._rooms && !this._rooms.length) {
      return html`<ha-card><div class="card-content"><ha-alert alert-type="info">${this._t("hist_no_rooms")}</ha-alert></div></ha-card>`;
    }
    const d = this._data && this._data.room_id === this._room && this._data.range === this._range ? this._data : null;
    const s = d ? this._series(d) : null;
    const stats = d ? this._stats(d, s) : null;
    return html`
      <ha-card>
        <div class="card-head"><h2>${this._t("tab_history")}</h2></div>
        <div class="card-content">
          <div class="controls">
            ${this._roomSelect()}
            ${this._rangeSelect()}
          </div>
          <div class="pager">
            <ha-icon-button .path=${mdiChevronLeft} .label=${this._t("hist_earlier")} @click=${() => this._page(1)}></ha-icon-button>
            <div class="period">${d ? this._periodLabel(d) : "\u00a0"}</div>
            <ha-icon-button .path=${mdiChevronRight} .label=${this._t("hist_later")} .disabled=${this._offset === 0}
              @click=${() => this._page(-1)}></ha-icon-button>
          </div>
          <div class="chart-box ${this._loading ? "loading" : ""}">
            ${this._error ? html`<ha-alert alert-type="warning">${this._error}</ha-alert>`
              : !d ? html`<div class="empty">${this._t("hist_loading")}</div>`
              : !s.temps.length ? html`<div class="empty">${this._t("hist_no_data")}</div>`
              : this._chart(d, s)}
          </div>
          ${d && s.temps.length ? html`<div class="legend">
            <span><span class="sw actual"></span>${this._t("hist_actual")}</span>
            ${d.resolution !== "5minute" ? html`<span><span class="sw range"></span>${this._t("hist_minmax")}</span>` : nothing}
            <span><span class="sw target"></span>${this._t("hist_target")}</span>
            ${d.bands ? html`<span><span class="sw heat"></span>${this._t("hist_heating")}</span>` : nothing}
            ${d.bands && d.has_windows ? html`<span><span class="sw window"></span>${this._t("hist_window")}</span>` : nothing}
          </div>` : nothing}
        </div>
      </ha-card>
      ${stats ? html`<ha-card class="stats-card">
        <div class="card-head"><h2>${this._t("hist_summary")}</h2></div>
        <div class="card-content stats">
          ${this._stat(this._t("hist_avg"), this._fmtT(stats.avg))}
          ${this._stat(this._t("hist_min"), this._fmtT(stats.min))}
          ${this._stat(this._t("hist_max"), this._fmtT(stats.max))}
          ${stats.below != null ? this._stat(this._t("hist_below"), `${this._fmtNum(stats.below * 100, 0)} %`, this._t("hist_below_hint")) : nothing}
          ${stats.heating != null ? this._stat(this._t("hist_heat_time"), this._fmtDuration(stats.heating)) : nothing}
        </div>
      </ha-card>` : nothing}`;
  }

  _stat(label, value, hint) {
    return html`<div class="stat" title=${hint || ""}><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div>`;
  }

  static styles = css`
    :host { display: flex; flex-direction: column; gap: var(--hc-gap, 16px); }
    .card-head { display: flex; align-items: center; gap: 8px; padding: 12px 4px 0 16px; }
    .card-head h2 { flex: 1; margin: 0; font-size: var(--ha-card-header-font-size, var(--ha-font-size-2xl, 24px));
      font-weight: var(--ha-font-weight-normal, 400); line-height: 48px; color: var(--ha-card-header-color, var(--primary-text-color)); }
    .card-content { padding: 0 16px 16px; }
    .controls { display: grid; grid-template-columns: minmax(160px, 240px) 1fr; gap: 12px; align-items: center; }
    @media (max-width: 600px) { .controls { grid-template-columns: 1fr; } }
    ha-control-select.ranges { display: block; --control-select-thickness: 40px;
      --control-select-border-radius: var(--ha-border-radius-lg, 12px); --control-select-color: var(--primary-color); }
    .ranges.fallback { display: flex; gap: 4px; }
    .ranges.fallback button { flex: 1; height: 40px; border-radius: 12px; border: 1px solid var(--divider-color);
      background: none; color: var(--primary-text-color); font: inherit; cursor: pointer; }
    .ranges.fallback button.on { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: var(--primary-color); }
    .pager { display: flex; align-items: center; justify-content: space-between; margin: 8px -12px 0; color: var(--secondary-text-color); }
    .period { flex: 1; text-align: center; font-size: var(--ha-font-size-m, 14px); }
    .chart-box { position: relative; min-height: 120px; }
    .chart-box.loading { opacity: 0.5; transition: opacity 0.2s; }
    .empty { padding: 40px 0; text-align: center; color: var(--secondary-text-color); }
    svg.chart { display: block; touch-action: pan-y; font-family: var(--ha-font-family-body, Roboto, sans-serif); }
    .grid line { stroke: var(--divider-color); stroke-width: 1; }
    .grid line.xgrid { stroke-dasharray: 2 4; }
    .ylabel { text-anchor: end; font-size: 11px; fill: var(--secondary-text-color); }
    .xlabel { text-anchor: middle; font-size: 11px; fill: var(--secondary-text-color); }
    .blabel { text-anchor: end; font-size: 10px; fill: var(--secondary-text-color); }
    path.actual { fill: none; stroke: var(--primary-color); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
    path.range { fill: var(--primary-color); fill-opacity: 0.15; stroke: none; }
    path.target { fill: none; stroke: var(--secondary-text-color); stroke-width: 1.5; stroke-dasharray: 5 4; }
    rect.track { fill: var(--divider-color); opacity: 0.5; }
    rect.heat { fill: var(--state-climate-heat-color, #ff8100); }
    rect.window { fill: var(--state-climate-cool-color, #2b9af9); }
    line.cursor { stroke: var(--secondary-text-color); stroke-width: 1; }
    circle.dot { fill: var(--primary-color); stroke: var(--card-background-color, #fff); stroke-width: 2; }
    .tooltip { position: absolute; top: 4px; pointer-events: none; z-index: 2; padding: 8px 10px; border-radius: 8px;
      background: var(--card-background-color, #fff); color: var(--primary-text-color); font-size: 12px; line-height: 18px;
      box-shadow: var(--ha-card-box-shadow, 0 2px 8px rgba(0, 0, 0, 0.2)); border: 1px solid var(--divider-color); white-space: nowrap; }
    .tt-when { color: var(--secondary-text-color); margin-bottom: 2px; }
    .tt-sub { color: var(--secondary-text-color); padding-left: 16px; }
    .legend { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px; font-size: 12px; color: var(--secondary-text-color); }
    .legend > span { display: inline-flex; align-items: center; }
    .sw { display: inline-block; width: 14px; height: 10px; margin-right: 6px; border-radius: 2px; }
    .sw.actual { height: 3px; background: var(--primary-color); }
    .sw.range { background: color-mix(in srgb, var(--primary-color) 15%, transparent); }
    .sw.target { height: 0; border-top: 2px dashed var(--secondary-text-color); border-radius: 0; }
    .sw.heat { background: var(--state-climate-heat-color, #ff8100); }
    .sw.window { background: var(--state-climate-cool-color, #2b9af9); }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 12px; }
    .stat-value { font-size: var(--ha-font-size-xl, 20px); color: var(--primary-text-color); }
    .stat-label { font-size: 12px; color: var(--secondary-text-color); margin-top: 2px; }
  `;
}

if (!customElements.get("heating-control-history")) {
  customElements.define("heating-control-history", HeatingControlHistory);
}
