// Heating Control: eigene Seite „Heizung“ in der Seitenleiste.
// Zeigt die Heating Control-Karte bildschirmfüllend, ohne dass ein Dashboard angelegt werden muss.
// Karte mit derselben Versionskennung (?v=…) laden wie die Seite, damit der Browser
// nach einem Update nicht die alte Karte aus dem Cache nimmt
await import(new URL(`./heating-control-card.js${new URL(import.meta.url).search}`, import.meta.url).href);

// Material-Design-Icons (mdi:pencil, mdi:close) als SVG-Pfade für ha-icon-button
const MDI_PENCIL = "M20.71,7.04C21.1,6.65 21.1,6 20.71,5.63L18.37,3.29C18,2.9 17.35,2.9 16.96,3.29L15.12,5.12L18.87,8.87M3,17.25V21H6.75L17.81,9.93L14.06,6.18L3,17.25Z";
const MDI_CLOSE = "M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z";

class HeatingControlPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._card = null;
  }

  set hass(hass) {
    this._hass = hass;
    this._ensure();
    if (this._menu) this._menu.hass = hass;
    if (this._card) this._card.hass = hass;
  }

  set narrow(narrow) {
    this._narrow = narrow;
    if (this._menu) this._menu.narrow = narrow;
  }

  set panel(panel) {
    this._panel = panel;
    this._updateToolbar();
  }

  set route(_route) {}

  _ensure() {
    if (this._card) return;
    const root = this.shadowRoot;
    root.innerHTML = `
      <style>
        :host { display:block; min-height:100vh; background: var(--primary-background-color); }
        .toolbar {
          display:flex; align-items:center; gap: 4px; height: var(--header-height, 56px);
          padding: 0 12px; box-sizing: border-box;
          background: var(--app-header-background-color, var(--primary-color));
          color: var(--app-header-text-color, var(--text-primary-color, #fff));
          border-bottom: var(--app-header-border-bottom, none);
          position: sticky; top: 0; z-index: 2;
        }
        /* Bearbeiten-Modus wie bei HA-Dashboards: andere Farbe, ✕ links, „Fertig“ rechts */
        .toolbar.edit {
          background: var(--app-header-edit-background-color, #455a64);
          color: var(--app-header-edit-text-color, #fff);
        }
        .title { font-size: 20px; font-weight: 400; margin-left: 8px; flex: 1;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        [hidden] { display: none !important; }
        .done {
          font: inherit; font-weight: 500; font-size: 14px; letter-spacing: .03em;
          color: inherit; background: none; border: 1px solid currentColor;
          border-radius: 18px; padding: 6px 14px; margin-left: 4px; cursor: pointer;
        }
        .done:hover { background: rgba(255,255,255,.12); }
        .content { max-width: 900px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
        @media (max-width: 600px) { .content { padding: 8px; } }
      </style>
      <div class="toolbar">
        <ha-menu-button></ha-menu-button>
        <ha-icon-button class="close" label="Bearbeiten beenden" hidden></ha-icon-button>
        <div class="title"></div>
        <ha-icon-button class="edit" label="Einstellungen bearbeiten" title="Einstellungen bearbeiten"></ha-icon-button>
        <button class="done" hidden>Fertig</button>
      </div>
      <div class="content"></div>`;
    this._menu = root.querySelector("ha-menu-button");
    this._menu.narrow = this._narrow;
    this._titleEl = root.querySelector(".title");
    this._toolbar = root.querySelector(".toolbar");
    this._editBtn = root.querySelector(".edit");
    this._closeBtn = root.querySelector(".close");
    this._doneBtn = root.querySelector(".done");
    this._editBtn.path = MDI_PENCIL;
    this._closeBtn.path = MDI_CLOSE;
    this._editBtn.addEventListener("click", () => this._setEditing(true));
    this._closeBtn.addEventListener("click", () => this._setEditing(false));
    this._doneBtn.addEventListener("click", () => this._setEditing(false));
    this._card = document.createElement("heating-control-card");
    // Die Seite hat bereits eine Überschrift, deshalb ohne Kartentitel;
    // Raumansicht über #raum in der Adresse, damit die Zurück-Taste funktioniert;
    // Einstellungen über den Stift in der Kopfleiste statt im Inhalt
    this._card.setConfig({ title: "", history: true, header_settings: true });
    this._card.addEventListener("heating-control-view", () => this._updateToolbar());
    root.querySelector(".content").appendChild(this._card);
    this._updateToolbar();
  }

  _setEditing(on) {
    this._card.editing = on;
    this._updateToolbar();
  }

  _updateToolbar() {
    if (!this._toolbar) return;
    const editing = !!this._card?.editing;
    const room = this._card?.currentRoom;
    this._toolbar.classList.toggle("edit", editing);
    this._menu.hidden = editing;
    this._closeBtn.hidden = !editing;
    this._editBtn.hidden = editing;
    this._doneBtn.hidden = !editing;
    const base = this._panel?.title || "Heizung";
    let title = base;
    if (editing) title = room ? `${room.name} bearbeiten` : "Einstellungen";
    this._titleEl.textContent = title;
    this._editBtn.label = room ? `${room.name} bearbeiten` : "Einstellungen bearbeiten";
  }
}

if (!customElements.get("heating-control-panel")) {
  customElements.define("heating-control-panel", HeatingControlPanel);
}
