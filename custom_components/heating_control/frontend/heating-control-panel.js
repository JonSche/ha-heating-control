// Heating Control: eigene Seite „Heizung“ in der Seitenleiste, aufgebaut wie eine HA-Seite:
// Kopfleiste mit Menü bzw. Zurück-Pfeil, Titel und Stift (Bearbeiten), darunter die Tabs
// „Übersicht“ (die Karte) und „Verlauf“ (heating-control-history.js, erst beim Öffnen geladen).
// Karte und Bibliotheken mit derselben Versionskennung (?v=…) laden wie die Seite, damit der
// Browser nach einem Update nicht alte Dateien aus dem Cache nimmt.
const VERSION_QUERY = new URL(import.meta.url).search;
// Die Karte liefert auch die Texte (Deutsch/Englisch je nach Sprache in HA)
const { hcLocalize } = await import(new URL(`./heating-control-card.js${VERSION_QUERY}`, import.meta.url).href);
const { LitElement, html, css, nothing, mdiPencil, mdiClose } =
  await import(new URL(`./heating-control-vendor.js${VERSION_QUERY}`, import.meta.url).href);

const HISTORY_HASH = "#_verlauf";

class HeatingControlPanel extends LitElement {
  // Lit übernimmt auch Werte, die HA vor dem Registrieren des Elements gesetzt hat
  static properties = {
    hass: { attribute: false },
    narrow: { type: Boolean },
    panel: { attribute: false },
    route: { attribute: false },
    _room: { state: true },
    _editing: { state: true },
    _tab: { state: true },
  };

  constructor() {
    super();
    this._room = null;
    this._editing = false;
    this._tab = "overview";
    this._onPop = () => this._syncTab();
  }

  connectedCallback() {
    super.connectedCallback();
    this._checkSafeArea();
    window.addEventListener("popstate", this._onPop);
    this._syncTab();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("popstate", this._onPop);
  }

  // Tab „Verlauf“ steht als #_verlauf in der Adresse (Zurück-Taste, Lesezeichen);
  // die Karte ignoriert diese Adresse, weil es keinen Raum mit dieser ID gibt
  _syncTab() {
    const tab = location.hash === HISTORY_HASH ? "history" : "overview";
    if (tab === "history") this._loadHistory();
    this._tab = tab;
  }

  _loadHistory() {
    if (!this._historyLoaded) {
      this._historyLoaded = import(new URL(`./heating-control-history.js${VERSION_QUERY}`, import.meta.url).href);
    }
  }

  _setTab(tab) {
    if (tab === this._tab) return;
    if (tab === "history") {
      this._loadHistory();
      history.pushState(history.state, "", `${location.pathname}${location.search}${HISTORY_HASH}`);
    } else if (location.hash === HISTORY_HASH) {
      history.replaceState(history.state, "", `${location.pathname}${location.search}`);
    }
    this._tab = tab;
    window.scrollTo({ top: 0 });
  }

  // Hat HA den Seiten-Container schon um die Safe-Area gepolstert (Kern ohne handle_safe_area),
  // keine eigene Polsterung, sonst ist die Kopfleiste am Handy doppelt so hoch
  _checkSafeArea() {
    const pad = this.parentElement?.style?.paddingTop || "";
    this.toggleAttribute("ha-padded", pad.includes("safe-area"));
  }

  firstUpdated() {
    this._card = this.renderRoot.querySelector("heating-control-card");
    // Raumansicht über #raum in der Adresse, damit die Zurück-Taste funktioniert;
    // Kopfzeile und Stift übernimmt diese Seite
    this._card.setConfig({ title: "", history: true, header_settings: true });
    this._card.hass = this.hass;
  }

  updated(changed) {
    if (changed.has("hass") && this._card) this._card.hass = this.hass;
  }

  _onView(e) {
    this._room = e.detail.room;
    this._editing = e.detail.editing;
  }

  _setEditing(on) {
    if (this._card) this._card.editing = on;
  }

  render() {
    const t = (key, vars) => hcLocalize(this.hass, key, vars);
    const base = this.panel?.title || t("default_title");
    const historyTab = this._tab === "history";
    const room = historyTab ? null : this._room;
    const editing = !historyTab && this._editing;
    const title = editing ? (room ? t("edit_room", { room: room.name }) : t("settings")) : (room ? room.name : base);
    let nav;
    if (editing) nav = html`<ha-icon-button .path=${mdiClose} .label=${t("end_edit")} @click=${() => this._setEditing(false)}></ha-icon-button>`;
    else if (room) nav = html`<ha-icon-button-arrow-prev .hass=${this.hass} @click=${() => this._card?.closeRoom()}></ha-icon-button-arrow-prev>`;
    else nav = html`<ha-menu-button .hass=${this.hass} .narrow=${this.narrow}></ha-menu-button>`;
    return html`
      <div class="toolbar ${editing ? "edit" : ""}">
        ${nav}
        <div class="main-title">${title}</div>
        ${editing
          ? html`<ha-button appearance="filled" class="done" @click=${() => this._setEditing(false)}>${t("done")}</ha-button>`
          : historyTab || !this.hass?.user?.is_admin ? nothing
          : html`<ha-icon-button .path=${mdiPencil} .label=${room ? t("edit_room", { room: room.name }) : t("settings")}
              @click=${() => this._setEditing(true)}></ha-icon-button>`}
      </div>
      ${room || editing ? nothing : html`<div class="tabs" role="tablist">
        ${["overview", "history"].map((tab) => html`<button role="tab" class="tab ${this._tab === tab ? "active" : ""}"
          aria-selected=${this._tab === tab ? "true" : "false"} @click=${() => this._setTab(tab)}>${t(`tab_${tab}`)}</button>`)}
      </div>`}
      <div class="content">
        <heating-control-card ?hidden=${historyTab} @heating-control-view=${(e) => this._onView(e)}></heating-control-card>
        ${historyTab ? html`<heating-control-history .hass=${this.hass}></heating-control-history>` : nothing}
      </div>`;
  }

  static styles = css`
    /* Safe-Area (Statusleiste, Home-Indikator) wie ha-top-app-bar-fixed: HA setzt die
       Variablen --safe-area-inset-*, ältere Versionen nicht, dann env(). Die Seite ist bei HA
       mit handle_safe_area angemeldet; polstert HA trotzdem selbst (ältere Kern-Version),
       setzt _checkSafeArea() --hc-safe-* auf 0, damit nichts doppelt ist. */
    :host {
      display: block; min-height: 100vh; background: var(--primary-background-color);
      --hc-safe-top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px));
      --hc-safe-bottom: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px));
      --hc-safe-left: var(--safe-area-content-inset-left, var(--safe-area-inset-left, 0px));
      --hc-safe-right: var(--safe-area-content-inset-right, var(--safe-area-inset-right, 0px));
    }
    :host([ha-padded]) { --hc-safe-top: 0px; --hc-safe-bottom: 0px; --hc-safe-left: 0px; --hc-safe-right: 0px; }
    /* Wie die Kopfleiste der HA-Seiten (ha-top-app-bar-fixed) */
    .toolbar {
      display: flex; align-items: center; gap: 4px; box-sizing: border-box;
      padding: var(--hc-safe-top) calc(12px + var(--hc-safe-right)) 0 calc(4px + var(--hc-safe-left));
      height: calc(var(--header-height, 56px) + var(--hc-safe-top));
      background: var(--app-header-background-color, var(--primary-color));
      color: var(--app-header-text-color, var(--text-primary-color, #fff));
      border-bottom: var(--app-header-border-bottom, none);
      font-family: var(--ha-font-family-body, Roboto, sans-serif);
      position: sticky; top: 0; z-index: 4;
    }
    /* Bearbeiten-Modus wie bei HA-Dashboards */
    .toolbar.edit {
      background: var(--app-header-edit-background-color, #455a64);
      color: var(--app-header-edit-text-color, #fff);
    }
    .main-title {
      flex: 1; margin-left: 20px; font-size: var(--ha-font-size-xl, 20px); font-weight: var(--ha-font-weight-normal, 400);
      line-height: 28px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    /* Tabs unter der Kopfleiste, wie die Tabs der HA-Einstellungsseiten */
    .tabs {
      display: flex; justify-content: center; box-sizing: border-box;
      padding: 0 var(--hc-safe-right) 0 var(--hc-safe-left);
      background: var(--app-header-background-color, var(--primary-color));
      color: var(--app-header-text-color, var(--text-primary-color, #fff));
      border-bottom: var(--app-header-border-bottom, none);
      position: sticky; top: calc(var(--header-height, 56px) + var(--hc-safe-top)); z-index: 3;
    }
    .tab {
      flex: 0 1 160px; height: 48px; border: none; background: none; color: inherit; cursor: pointer; opacity: 0.75;
      font-family: var(--ha-font-family-body, Roboto, sans-serif); font-size: var(--ha-font-size-m, 14px);
      font-weight: var(--ha-font-weight-medium, 500); border-bottom: 2px solid transparent; padding: 0 16px;
    }
    .tab.active { opacity: 1; border-bottom-color: currentColor; }
    .tab:focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
    [hidden] { display: none !important; }
    ha-menu-button + .main-title, ha-icon-button-arrow-prev + .main-title, ha-icon-button + .main-title { margin-left: 12px; }
    .content {
      max-width: 1000px; margin: 0 auto; box-sizing: border-box;
      padding: 16px calc(16px + var(--hc-safe-right)) calc(16px + var(--hc-safe-bottom)) calc(16px + var(--hc-safe-left));
    }
    @media (max-width: 600px) {
      .content { padding: 8px calc(8px + var(--hc-safe-right)) calc(8px + var(--hc-safe-bottom)) calc(8px + var(--hc-safe-left)); }
      heating-control-card { --hc-gap: 8px; }
    }
  `;
}

if (!customElements.get("heating-control-panel")) {
  customElements.define("heating-control-panel", HeatingControlPanel);
}
