// Heating Control: eigene Seite „Heizung“ in der Seitenleiste.
// Zeigt die Heating Control-Karte bildschirmfüllend, ohne dass ein Dashboard angelegt werden muss.
// Karte mit derselben Versionskennung (?v=…) laden wie die Seite, damit der Browser
// nach einem Update nicht die alte Karte aus dem Cache nimmt
await import(new URL(`./heating-control-card.js${new URL(import.meta.url).search}`, import.meta.url).href);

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
    if (this._titleEl) this._titleEl.textContent = panel?.title || "Heizung";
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
        .title { font-size: 20px; font-weight: 400; margin-left: 8px; }
        .content { max-width: 900px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
        @media (max-width: 600px) { .content { padding: 8px; } }
      </style>
      <div class="toolbar">
        <ha-menu-button></ha-menu-button>
        <div class="title"></div>
      </div>
      <div class="content"></div>`;
    this._menu = root.querySelector("ha-menu-button");
    this._menu.narrow = this._narrow;
    this._titleEl = root.querySelector(".title");
    this._titleEl.textContent = this._panel?.title || "Heizung";
    this._card = document.createElement("heating-control-card");
    // Die Seite hat bereits eine Überschrift, deshalb ohne Kartentitel;
    // Raumansicht über #raum in der Adresse, damit die Zurück-Taste funktioniert
    this._card.setConfig({ title: "", history: true });
    root.querySelector(".content").appendChild(this._card);
  }
}

if (!customElements.get("heating-control-panel")) {
  customElements.define("heating-control-panel", HeatingControlPanel);
}
