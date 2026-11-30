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
    return customElements.get("evohome-mode-card").isModeEntity(this._hass, id);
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
    const recognised = (id) => this._isScheduleEntity(id);
    const ids = new Set([
      ...selected.keys(),
      ...Object.keys(this._hass?.states || {}).filter(recognised),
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
      if (!recognised(id)) text.textContent += " (not recognised; uncheck to remove)";
      input.addEventListener("change", () => {
        const values = Array.isArray(this._config.entities) ? this._config.entities : [];
        const remaining = values.filter((item) => (typeof item === "string" ? item : item.entity) !== id);
        this._change("entities", input.checked ? [...remaining, id] : remaining);
        if (!input.checked && !recognised(id)) this._render();
      });
      label.append(input, text);
      fieldset.append(label);
    }
    this.shadowRoot.append(fieldset);
  }

  _zoneEntities() {
    const values = Array.isArray(this._config.entities)
      ? this._config.entities
      : this._config.entity ? [this._config.entity] : [];
    const entityId = (item) => typeof item === "string" ? item : item.entity;
    const recognised = (id) => id.startsWith("climate.") && this._isScheduleEntity(id);
    const fieldset = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "Zones";
    fieldset.append(legend);

    const list = document.createElement("div");
    list.className = "zone-list";
    const move = (from, to) => {
      if (from === to || to < 0 || to >= values.length) return;
      const reordered = [...values];
      reordered.splice(to, 0, reordered.splice(from, 1)[0]);
      this._change("entities", reordered);
      this._render();
    };
    values.forEach((item, index) => {
      const id = entityId(item);
      const friendly = this._hass?.states?.[id]?.attributes?.friendly_name;
      const name = friendly ? `${friendly} (${id})` : id;
      const row = document.createElement("div");
      row.className = "zone-row";
      const handle = document.createElement("button");
      handle.type = "button";
      handle.className = "drag-handle";
      handle.textContent = "≡";
      handle.setAttribute("aria-label", `Drag to reorder ${name}`);
      handle.title = "Drag to reorder";
      let startY;
      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        startY = event.clientY;
        handle.setPointerCapture(event.pointerId);
        row.classList.add("dragging");
      });
      handle.addEventListener("pointermove", (event) => {
        if (startY != null) row.style.transform = `translateY(${event.clientY - startY}px)`;
      });
      handle.addEventListener("pointerup", (event) => {
        row.classList.remove("dragging");
        row.style.transform = "";
        const moved = startY != null && Math.abs(event.clientY - startY) >= 4;
        startY = null;
        if (!moved) return;
        const rows = [...list.children];
        let target = rows.filter((entry) => {
          const rect = entry.getBoundingClientRect();
          return event.clientY > rect.top + rect.height / 2;
        }).length;
        if (target > index) target--;
        move(index, Math.min(target, values.length - 1));
      });
      handle.addEventListener("pointercancel", () => {
        startY = null;
        row.classList.remove("dragging");
        row.style.transform = "";
      });
      const text = document.createElement("span");
      text.className = "zone-name";
      text.textContent = recognised(id) ? name : `${name} (not recognised)`;
      const up = document.createElement("button");
      up.type = "button";
      up.textContent = "↑";
      up.disabled = index === 0;
      up.setAttribute("aria-label", `Move ${name} up`);
      up.addEventListener("click", () => move(index, index - 1));
      const down = document.createElement("button");
      down.type = "button";
      down.textContent = "↓";
      down.disabled = index === values.length - 1;
      down.setAttribute("aria-label", `Move ${name} down`);
      down.addEventListener("click", () => move(index, index + 1));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Remove ${name}`);
      remove.addEventListener("click", () => {
        this._change("entities", values.filter((_, i) => i !== index));
        this._render();
      });
      row.append(handle, text, up, down, remove);
      list.append(row);
    });
    fieldset.append(list);

    const selected = new Set(values.map(entityId));
    const ids = Object.keys(this._hass?.states || {})
      .filter((id) => recognised(id) && !selected.has(id))
      .sort();
    const select = document.createElement("select");
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Add a zone";
    select.append(placeholder);
    for (const id of ids) {
      const option = document.createElement("option");
      option.value = id;
      const friendly = this._hass.states[id].attributes?.friendly_name;
      option.textContent = friendly ? `${friendly} (${id})` : id;
      select.append(option);
    }
    select.setAttribute("aria-label", "Add a zone");
    select.addEventListener("change", () => {
      if (!select.value) return;
      this._change("entities", [...values, select.value]);
      this._render();
    });
    fieldset.append(select);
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
      .zone-list { display: flex; flex-direction: column; gap: 4px; margin-bottom: 8px; }
      .zone-row { display: flex; align-items: center; gap: 4px; }
      .zone-row.dragging { position: relative; z-index: 1; background: var(--secondary-background-color); }
      .zone-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
      .zone-row button { padding: 6px; border: 0; border-radius: 4px; background: transparent; color: var(--primary-text-color); cursor: pointer; }
      .zone-row button:disabled { opacity: 0.3; cursor: default; }
      .drag-handle { cursor: grab !important; touch-action: none; }
    `;
    this.shadowRoot.append(style);

    if (this.cardType === "schedule") {
      this._textField("title", "Title");
      this._scheduleEntities();
    } else if (this.cardType === "zone") {
      this._zoneEntities();
      this._textField("name", "Display name");
    } else {
      this._entitySelect("entity", "System or hot water entity",
        ["climate", "water_heater"], (id) => this._isModeEntity(id));
      this._textField("title", "Display name");
      this._textField("system_service_domain", "Evohome service domain (optional)");
    }
  }
}

customElements.define("evohome-plus-card-editor", EvohomePlusCardEditor);
