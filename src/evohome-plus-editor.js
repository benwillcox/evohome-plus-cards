class EvohomePlusCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._entityIds = "";
  }

  setConfig(config) {
    this._config = { ...config };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const ids = Object.keys(hass?.states || {}).sort().map((id) =>
      `${id}:${this._isModeEntity(id)}:${this._isScheduleEntity(id)}:${hass.states[id].attributes?.friendly_name || ""}`
    ).join(",");
    if (ids !== this._entityIds) {
      this._entityIds = ids;
      this._render();
    }
  }

  _change(name, value) {
    const config = { ...this._config };
    if (value === "" || value == null) delete config[name];
    else config[name] = value;
    this._config = config;
    this.dispatchEvent(new CustomEvent("config-changed", {
      detail: { config },
      bubbles: true,
      composed: true,
    }));
  }

  _field(label, input) {
    const wrapper = document.createElement("label");
    const text = document.createElement("span");
    text.textContent = label;
    wrapper.append(text, input);
    this.shadowRoot.append(wrapper);
  }

  _textField(name, label, type = "text") {
    const input = document.createElement("input");
    input.type = type;
    if (type === "number") {
      input.step = "0.5";
      input.min = name === "step" ? "0.5" : "5";
      if (name !== "step") input.max = "35";
    }
    input.value = this._config[name] ?? "";
    input.addEventListener("change", () => {
      if (type === "number" && input.value !== "" && !input.reportValidity()) return;
      this._change(name, type === "number" && input.value !== "" ? input.valueAsNumber : input.value);
    });
    this._field(label, input);
  }

  _isModeEntity(id) {
    const status = this._hass?.states?.[id]?.attributes?.status;
    if (!status || typeof status !== "object") return false;
    return (id.startsWith("climate.") && Object.prototype.hasOwnProperty.call(status, "system_id")) ||
      (id.startsWith("water_heater.") && Object.prototype.hasOwnProperty.call(status, "dhw_id"));
  }

  _isScheduleEntity(id) {
    return customElements.get("evohome-schedule-card").isScheduleEntity(this._hass, id);
  }

  _entitySelect(name, label, domains, filter = null) {
    const select = document.createElement("select");
    const current = this._config[name] || "";
    const ids = Object.keys(this._hass?.states || {})
      .filter((id) => !domains || domains.some((domain) => id.startsWith(`${domain}.`)))
      .filter((id) => !filter || filter(id))
      .sort();
    if (current && !ids.includes(current)) ids.unshift(current);
    for (const id of ["", ...ids]) {
      const option = document.createElement("option");
      option.value = id;
      const friendly = this._hass?.states?.[id]?.attributes?.friendly_name;
      option.textContent = id ? (friendly ? `${friendly} (${id})` : id) : "Select an entity";
      select.append(option);
    }
    select.value = current;
    select.addEventListener("change", () => this._change(name, select.value));
    this._field(label, select);
  }

  _scheduleEntities() {
    const configured = Array.isArray(this._config.entities) ? this._config.entities : [];
    const selected = new Map(configured.map((item) => [
      typeof item === "string" ? item : item.entity, item,
    ]));
    const ids = new Set([
      ...selected.keys(),
      ...Object.keys(this._hass?.states || {}).filter((id) => this._isScheduleEntity(id)),
    ]);
    const fieldset = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "Schedule entities";
    fieldset.append(legend);
    for (const id of [...ids].sort()) {
      if (!id) continue;
      const label = document.createElement("label");
      label.className = "checkbox";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = selected.has(id);
      const text = document.createElement("span");
      const friendly = this._hass?.states?.[id]?.attributes?.friendly_name;
      text.textContent = friendly ? `${friendly} (${id})` : id;
      if (!this._isScheduleEntity(id)) text.textContent += " (not recognised; uncheck to remove)";
      input.addEventListener("change", () => {
        const values = Array.isArray(this._config.entities) ? this._config.entities : [];
        const remaining = values.filter((item) => (typeof item === "string" ? item : item.entity) !== id);
        this._change("entities", input.checked ? [...remaining, id] : remaining);
        if (!input.checked && !this._isScheduleEntity(id)) this._render();
      });
      label.append(input, text);
      fieldset.append(label);
    }
    this.shadowRoot.append(fieldset);
  }

  _render() {
    if (!this.shadowRoot || !this.cardType) return;
    this.shadowRoot.replaceChildren();
    const style = document.createElement("style");
    style.textContent = `
      :host { display: block; color: var(--primary-text-color); }
      label { display: flex; flex-direction: column; gap: 4px; margin: 12px 0; }
      input, select { box-sizing: border-box; padding: 8px; width: 100%; color: var(--primary-text-color); background: var(--secondary-background-color); border: 1px solid var(--divider-color); border-radius: 4px; }
      fieldset { border: 1px solid var(--divider-color); }
      .checkbox { flex-direction: row; align-items: center; }
      .checkbox input { width: auto; }
    `;
    this.shadowRoot.append(style);

    if (this.cardType === "schedule") {
      this._textField("title", "Title");
      this._scheduleEntities();
    } else {
      this._entitySelect("entity", this.cardType === "zone" ? "Zone entity" : "System or hot water entity",
        this.cardType === "zone" ? ["climate"] : ["climate", "water_heater"],
        this.cardType === "mode" ? (id) => this._isModeEntity(id) : null);
      this._textField(this.cardType === "zone" ? "name" : "title", "Display name");
      this._textField("icon", "Icon (for example mdi:radiator)");
      if (this.cardType === "zone") {
        this._entitySelect("demand_entity", "Heat demand entity (optional)", null);
        this._textField("step", "Temperature step", "number");
        this._textField("min", "Minimum temperature (°C)", "number");
        this._textField("max", "Maximum temperature (°C)", "number");
      } else {
        this._textField("system_service_domain", "Evohome service domain (optional)");
      }
    }
  }
}

customElements.define("evohome-plus-card-editor", EvohomePlusCardEditor);
