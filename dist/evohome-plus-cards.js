// Evohome Plus Cards v1.6.0
// evohome-plus-editor.js
{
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
    } else {
      this._entitySelect("entity", "System or hot water entity",
        ["climate", "water_heater"], (id) => this._isModeEntity(id));
      this._textField("title", "Display name");
      this._textField("system_service_domain", "Evohome service domain (optional)");
    }
  }
}

customElements.define("evohome-plus-card-editor", EvohomePlusCardEditor);
}

// evohome-mode-card.js
{
function formatTimeHHMM(date) {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatDayDate(date) {
  return date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

function describeDuration(type, count) {
  const now = new Date();
  if (type === "hours") {
    const end = new Date(now.getTime() + count * 3600 * 1000);
    const isTomorrow = end.getDate() !== now.getDate();
    const when = `${isTomorrow ? `${formatDayDate(end)} ` : ""}${formatTimeHHMM(end)}`;
    return {
      headline: `Until ${when}`,
      shortUntil: `until ${when}`,
    };
  }
  const lastActiveDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + count - 1);
  const dateStr = formatDayDate(lastActiveDay);
  return {
    headline: count === 1 ? `Until midnight tonight (${dateStr})` : `Until midnight ${dateStr}`,
    shortUntil: count === 1 ? "until midnight" : `until ${dateStr} 24:00`,
  };
}

class EvohomeModeCard extends HTMLElement {
  static getConfigElement() {
    const editor = document.createElement("evohome-plus-card-editor");
    editor.cardType = "mode";
    return editor;
  }

  static isModeEntity(hass, id) {
    const status = hass?.states?.[id]?.attributes?.status;
    if (!status || typeof status !== "object") return false;
    return (id.startsWith("climate.") && Object.prototype.hasOwnProperty.call(status, "system_id")) ||
      (id.startsWith("water_heater.") && Object.prototype.hasOwnProperty.call(status, "dhw_id"));
  }

  static getStubConfig(hass, entities = [], entitiesFallback = []) {
    const ids = [...entities, ...entitiesFallback, ...Object.keys(hass?.states || {}).sort()];
    const candidates = ids.filter((id) =>
      EvohomeModeCard.isModeEntity(hass, id) &&
      !["unknown", "unavailable"].includes(hass.states[id].state)
    );
    return { entity: candidates.find((id) => id.startsWith("climate.")) || candidates[0] || "" };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._config = null;
    this._optimistic = null;
    this._rollbackTimer = null;
    this._toast = "";
    this._pickerBtn = null;
    this._pickerCount = 1;
    this._holdTimer = null;
    this._holdTriggered = false;
    this._faultDetails = null;
  }

  setConfig(config) {
    if (!config.entity) {
      throw new Error("Please define an 'entity' for evohome-mode-card.");
    }
    const isDhw = config.entity.startsWith("water_heater.") || config.kind === "dhw";
    this._config = {
      entity: config.entity,
      title: config.title || (isDhw ? "Hot Water" : "System Mode"),
      icon: config.icon || (isDhw ? "mdi:water-boiler" : "mdi:thermostat-box"),
      kind: isDhw ? "dhw" : "system",
      systemServiceDomain: config.system_service_domain || "evohome",
      usePresetFallback: Boolean(config.use_preset_fallback),
    };
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._syncOptimisticWithState();
    this._render();
  }

  getCardSize() {
    return 3;
  }

  _getServerState() {
    const st = this._hass?.states?.[this._config.entity];
    if (this._config.kind === "dhw") {
      const mode = String(st?.state || "auto").toLowerCase();
      const curTemp = st?.attributes?.current_temperature;
      const until = st?.attributes?.status?.dhw_state_status?.until || null;
      return { mode, curTemp, until };
    }
    if (!st) return { mode: "auto", curTemp: null, until: null };
    const until = st?.attributes?.status?.system_mode_status?.time_until || null;
    if (st.state === "off") return { mode: "heatingoff", curTemp: null, until };
    const pm = String(st.attributes?.preset_mode || "none").toLowerCase();
    if (pm === "eco") return { mode: "autowitheco", curTemp: null, until };
    if (pm === "away") return { mode: "away", curTemp: null, until };
    if (pm === "home") return { mode: "dayoff", curTemp: null, until };
    if (pm === "custom") return { mode: "custom", curTemp: null, until };
    return { mode: "auto", curTemp: null, until: null };
  }

  _formatServerUntil(rawUntil) {
    if (!rawUntil) return "";
    const parsed = new Date(rawUntil);
    if (Number.isNaN(parsed.getTime())) return "";
    const now = new Date();
    const sameDay =
      parsed.getFullYear() === now.getFullYear() &&
      parsed.getMonth() === now.getMonth() &&
      parsed.getDate() === now.getDate();
    return sameDay
      ? ` · until ${formatTimeHHMM(parsed)}`
      : ` · until ${formatDayDate(parsed)} ${formatTimeHHMM(parsed)}`;
  }

  _syncOptimisticWithState() {
    if (!this._optimistic) return;
    const server = this._getServerState();
    if (server.mode === this._optimistic.mode) {
      clearTimeout(this._rollbackTimer);
      this._optimistic = null;
      this._toast = "";
    }
  }

  _applyOptimisticMode(nextMode, labelSuffix, actionFn) {
    const previous = this._optimistic
      ? { ...this._optimistic }
      : { mode: this._getServerState().mode, suffix: "" };

    this._optimistic = { mode: nextMode, suffix: labelSuffix, _snapshot: previous };
    this._toast = "";
    this._pickerBtn = null;
    this._render();

    clearTimeout(this._rollbackTimer);
    this._rollbackTimer = setTimeout(() => {
      if (this._optimistic) {
        this._optimistic = this._optimistic._snapshot;
        this._toast = "Honeywell delayed — restored";
        this._render();
      }
    }, 20000);

    Promise.resolve()
      .then(actionFn)
      .catch(() => {
        clearTimeout(this._rollbackTimer);
        this._optimistic = previous;
        this._toast = "Honeywell failed — restored";
        this._render();
        setTimeout(() => {
          this._toast = "";
          this._render();
        }, 4000);
      });
  }

  _triggerSystemMode(evoMode, optKey, count = null) {
    const isHours = evoMode === "AutoWithEco";
    let suffix = "";
    if (count && evoMode !== "Auto" && evoMode !== "HeatingOff") {
      const info = describeDuration(isHours ? "hours" : "days", count);
      suffix = ` · ${count}${isHours ? "h" : "d"} (${info.shortUntil})`;
    }

    this._applyOptimisticMode(optKey, suffix, async () => {
      if (this._config.usePresetFallback) {
        if (evoMode === "HeatingOff") {
          await this._hass.callService("climate", "set_hvac_mode", {
            entity_id: this._config.entity,
            hvac_mode: "off",
          });
          return;
        }
        await this._hass.callService("climate", "set_hvac_mode", {
          entity_id: this._config.entity,
          hvac_mode: "heat",
        });
        if (evoMode === "Auto") {
          return;
        }
        const presetMap = {
          AutoWithEco: "eco",
          DayOff: "home",
          Away: "away",
          Custom: "Custom",
        };
        await this._hass.callService("climate", "set_preset_mode", {
          entity_id: this._config.entity,
          preset_mode: presetMap[evoMode],
        });
        return;
      }

      const data = { mode: evoMode };
      if (count) {
        if (evoMode === "AutoWithEco") {
          data.duration = { hours: count };
        } else if (evoMode === "Away" || evoMode === "DayOff" || evoMode === "Custom") {
          data.period = { days: count };
        }
      }

      await this._hass.callService(
        this._config.systemServiceDomain,
        "set_system_mode",
        data,
        { entity_id: this._config.entity }
      );
    });
  }

  _triggerDhwMode(opMode, hours = null) {
    let suffix = "";
    if (hours && opMode === "on") {
      const info = describeDuration("hours", hours);
      suffix = ` · ${hours}h (${info.shortUntil})`;
    }

    this._applyOptimisticMode(opMode, suffix, async () => {
      if (opMode === "off") {
        await this._hass.callService("water_heater", "set_away_mode", {
          entity_id: this._config.entity,
          away_mode: true,
        });
        return;
      }
      if (hours && opMode === "on" && !this._config.usePresetFallback) {
        await this._hass.callService(
          this._config.systemServiceDomain,
          "set_dhw_override",
          { state: "on", duration: { hours } },
          { entity_id: this._config.entity }
        );
        return;
      }
      await this._hass.callService("water_heater", "set_operation_mode", {
        entity_id: this._config.entity,
        operation_mode: opMode,
      });
    });
  }

  _getSystemStatusLabel(mode, suffix) {
    switch (mode) {
      case "autowitheco":
        return `Eco Mode (-3°C)${suffix}`;
      case "away":
        return `Away Setback${suffix}`;
      case "dayoff":
        return `Day Off (Home Schedule)${suffix}`;
      case "custom":
        return `Custom Schedule${suffix}`;
      case "heatingoff":
        return "Heating Off (Frost Only)";
      default:
        return "Auto (Following Schedule)";
    }
  }

  _getDhwStatusLabel(mode, curTemp, suffix) {
    const tempPart = curTemp != null ? ` · ${Number(curTemp).toFixed(1)}°C` : "";
    if (mode === "on") return `Boost / On${suffix}${tempPart}`;
    if (mode === "off") return `Off${tempPart}`;
    return `Auto (Following Schedule)${tempPart}`;
  }

  _getButtons() {
    if (this._config.kind === "dhw") {
      return [
        {
          id: "auto",
          label: "Auto",
          icon: "mdi:calendar-sync",
          color: "#fb8c00",
          durationType: null,
          run: () => this._triggerDhwMode("auto", null),
        },
        {
          id: "on",
          label: "Boost",
          icon: "mdi:fire",
          color: "#e53935",
          durationType: this._config.usePresetFallback ? null : "hours",
          defaultCount: 1,
          maxCount: 24,
          run: (count) => this._triggerDhwMode("on", count),
        },
        {
          id: "off",
          label: "Off",
          icon: "mdi:power",
          color: "#1e88e5",
          durationType: null,
          run: () => this._triggerDhwMode("off", null),
        },
      ];
    }

    const allowTimed = !this._config.usePresetFallback;
    return [
      {
        id: "auto",
        label: "Auto",
        icon: "mdi:calendar-sync",
        color: "#43a047",
        durationType: null,
        run: () => this._triggerSystemMode("Auto", "auto", null),
      },
      {
        id: "autowitheco",
        label: "Eco",
        icon: "mdi:leaf",
        color: "#7cb342",
        durationType: allowTimed ? "hours" : null,
        defaultCount: 3,
        maxCount: 24,
        run: (count) => this._triggerSystemMode("AutoWithEco", "autowitheco", count),
      },
      {
        id: "dayoff",
        label: "Day Off",
        icon: "mdi:home-account",
        color: "#1e88e5",
        durationType: allowTimed ? "days" : null,
        defaultCount: 1,
        maxCount: 99,
        run: (count) => this._triggerSystemMode("DayOff", "dayoff", count),
      },
      {
        id: "away",
        label: "Away",
        icon: "mdi:bag-suitcase",
        color: "#ffb300",
        durationType: allowTimed ? "days" : null,
        defaultCount: 2,
        maxCount: 99,
        run: (count) => this._triggerSystemMode("Away", "away", count),
      },
      {
        id: "custom",
        label: "Custom",
        icon: "mdi:tune",
        color: "#8e24aa",
        durationType: allowTimed ? "days" : null,
        defaultCount: 1,
        maxCount: 99,
        run: (count) => this._triggerSystemMode("Custom", "custom", count),
      },
      {
        id: "heatingoff",
        label: "Off",
        icon: "mdi:radiator-off",
        color: "#e53935",
        durationType: null,
        run: () => this._triggerSystemMode("HeatingOff", "heatingoff", null),
      },
    ];
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;
    const state = this._hass?.states?.[this._config.entity];
    if (!state || ["unavailable", "unknown"].includes(state.state)) {
      this.shadowRoot.innerHTML = `<ha-card style="padding: 16px; color: var(--primary-text-color);">Evohome entity unavailable: ${this._config.entity}</ha-card>`;
      return;
    }
    const server = this._getServerState();
    const activeMode = this._optimistic?.mode ?? server.mode;
    const suffix = this._optimistic
      ? this._optimistic.suffix || ""
      : this._formatServerUntil(server.until);
    const isPending = Boolean(this._optimistic);
    const isDhw = this._config.kind === "dhw";
    const activeFaults = state.attributes?.status?.active_faults ??
      state.attributes?.status?.activeFaults;
    const faultTypes = isDhw && Array.isArray(activeFaults)
      ? activeFaults.map((fault) =>
        String(fault?.faultType ?? fault?.fault_type ?? "").replaceAll("_", "").toLowerCase())
      : [];
    const warnings = [
      { key: "battery", icon: "mdi:battery-alert", label: "Low battery in hot water" },
      { key: "communication", icon: "mdi:alert-circle", label: "Hot water communication fault" },
    ].filter((warning) => faultTypes.some((fault) =>
      fault.includes(warning.key === "battery" ? "lowbattery" : "communication")));
    if (!warnings.some((warning) => warning.key === this._faultDetails)) {
      this._faultDetails = null;
    }

    const statusText = isDhw
      ? this._getDhwStatusLabel(activeMode, server.curTemp, suffix)
      : this._getSystemStatusLabel(activeMode, suffix);

    const buttons = this._getButtons();
    const pickerInfo = this._pickerBtn
      ? describeDuration(this._pickerBtn.durationType, this._pickerCount)
      : null;
    const unitLabel =
      this._pickerBtn?.durationType === "hours"
        ? this._pickerCount === 1
          ? "hour"
          : "hours"
        : this._pickerCount === 1
        ? "day"
        : "days";

    this.shadowRoot.innerHTML = `
      <style>
        ha-card {
          position: relative;
          padding: 12px;
          display: flex;
          flex-direction: column;
          gap: 10px;
          color: var(--primary-text-color);
          user-select: none;
          -webkit-user-select: none;
        }
        .section-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding-bottom: 8px;
          border-bottom: 1px solid var(--divider-color, rgba(255,255,255,0.12));
        }
        .header-left {
          display: flex;
          align-items: center;
          gap: 9px;
          min-width: 0;
        }
        .header-icon {
          width: 32px;
          height: 32px;
          border-radius: 8px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(255, 111, 0, 0.14);
          color: #ff6f00;
          flex-shrink: 0;
        }
        .section-title {
          font-size: 0.98rem;
          font-weight: 700;
          line-height: 1.2;
        }
        .section-subtitle {
          font-size: 0.78rem;
          opacity: 0.78;
          margin-top: 2px;
          display: flex;
          align-items: center;
          gap: 5px;
        }
        .hold-hint {
          font-size: 0.68rem;
          opacity: 0.55;
          white-space: nowrap;
        }
        .header-right {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          flex-wrap: wrap;
          gap: 5px;
        }
        .fault-warning {
          border: 0;
          padding: 4px;
          background: transparent;
          color: #ef5350;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
        }
        .fault-detail {
          color: #ef5350;
          font-size: 0.78rem;
        }
        .pending-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: #ffa726;
          display: inline-block;
        }
        .btn-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 6px;
        }
        .mode-btn {
          position: relative;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 4px;
          padding: 8px 6px;
          border-radius: 9px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.14));
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          cursor: pointer;
          font-size: 0.78rem;
          font-weight: 600;
          touch-action: manipulation;
          transition: border-color 0.15s ease, background 0.15s ease, transform 0.1s ease;
          width: 100%;
        }
        .mode-btn:active {
          transform: scale(0.96);
        }
        .mode-btn.active {
          background: rgba(255, 255, 255, 0.08);
          border-width: 1.5px;
        }
        .mode-btn:not(.active) {
          opacity: 0.68;
        }
        .timer-dot {
          position: absolute;
          top: 5px;
          right: 6px;
          font-size: 0.65rem;
          opacity: 0.55;
        }
        .popover-backdrop {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.48);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 999;
          padding: 16px;
        }
        .popover-box {
          width: 100%;
          max-width: 290px;
          background: var(--card-background-color, #1e1e1e);
          border: 1px solid var(--divider-color, rgba(255,255,255,0.18));
          border-radius: 14px;
          padding: 16px;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        .popover-title {
          font-size: 0.96rem;
          font-weight: 700;
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .stepper-row {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
        }
        .step-btn {
          width: 38px;
          height: 38px;
          border-radius: 10px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.18));
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          font-size: 1.25rem;
          font-weight: 700;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .count-input {
          width: 68px;
          height: 38px;
          text-align: center;
          border-radius: 10px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.22));
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          font-size: 1.1rem;
          font-weight: 700;
        }
        .unit-text {
          font-size: 0.9rem;
          font-weight: 600;
          min-width: 44px;
        }
        .until-banner {
          text-align: center;
          padding: 8px 10px;
          border-radius: 9px;
          background: var(--secondary-background-color);
          font-size: 0.84rem;
          font-weight: 600;
        }
        .action-row {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 8px;
        }
        .btn-apply {
          padding: 9px 12px;
          border-radius: 9px;
          border: none;
          background: var(--primary-color, #03a9f4);
          color: #ffffff;
          font-size: 0.85rem;
          font-weight: 700;
          cursor: pointer;
        }
        .btn-perm {
          padding: 9px 12px;
          border-radius: 9px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.18));
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          font-size: 0.85rem;
          font-weight: 600;
          cursor: pointer;
        }
        .dur-cancel {
          padding: 6px;
          border: none;
          background: transparent;
          color: var(--secondary-text-color);
          font-size: 0.8rem;
          font-weight: 600;
          cursor: pointer;
        }
        .toast {
          font-size: 0.74rem;
          color: #ef5350;
          font-weight: 600;
        }
      </style>
      <ha-card>
        <div class="section-header">
          <div class="header-left">
            <div class="header-icon">
              <ha-icon icon="${this._config.icon}" style="--mdc-icon-size: 18px;"></ha-icon>
            </div>
            <div>
              <div class="section-title">${this._config.title}</div>
              <div class="section-subtitle">
                ${isPending ? '<span class="pending-dot"></span>' : ""}
                <span>${statusText}</span>
              </div>
            </div>
          </div>
          <div class="header-right">
            ${warnings.map((warning) => `
              <button type="button" class="fault-warning" data-fault="${warning.key}"
                title="${warning.label}" aria-label="${warning.label}"
                aria-expanded="${this._faultDetails === warning.key}">
                <ha-icon icon="${warning.icon}" style="--mdc-icon-size: 18px;"></ha-icon>
              </button>`).join("")}
            ${!this._config.usePresetFallback ? `<span class="hold-hint">Hold or select timer</span>` : ""}
          </div>
        </div>
        ${this._faultDetails ? `<div class="fault-detail">${warnings.find((warning) =>
          warning.key === this._faultDetails).label}</div>` : ""}
        <div class="btn-grid">
          ${buttons
            .map((b, idx) => {
              const active = activeMode === b.id;
              return `
                <div>
                <button
                  class="mode-btn ${active ? "active" : ""}"
                  data-idx="${idx}"
                  style="${active ? `border-color: ${b.color};` : ""}"
                  aria-pressed="${active}"
                >
                  ${b.durationType ? `<span class="timer-dot">◷</span>` : ""}
                  <ha-icon icon="${b.icon}" style="color: ${active ? b.color : "var(--secondary-text-color)"};"></ha-icon>
                  <span>${b.label}</span>
                </button>
                ${b.durationType ? `<button class="dur-cancel timer-open" data-idx="${idx}" aria-label="Set timer for ${b.label}">Set timer</button>` : ""}
                </div>`;
            })
            .join("")}
        </div>
        ${this._toast ? `<div class="toast">${this._toast}</div>` : ""}

        ${
          this._pickerBtn
            ? `
          <div class="popover-backdrop" id="dur-backdrop">
            <div class="popover-box" role="dialog" aria-modal="true" aria-label="Set ${this._pickerBtn.label} duration">
              <div class="popover-title">
                <span>Set ${this._pickerBtn.label}</span>
                <ha-icon icon="${this._pickerBtn.icon}" style="color: ${this._pickerBtn.color}; --mdc-icon-size: 18px;"></ha-icon>
              </div>
              <div class="stepper-row">
                <button class="step-btn" id="dur-minus" aria-label="Decrease duration">−</button>
                <input
                  class="count-input"
                  id="dur-input"
                  aria-label="Duration"
                  type="number"
                  min="1"
                  max="${this._pickerBtn.maxCount}"
                  step="1"
                  value="${this._pickerCount}"
                />
                <span class="unit-text">${unitLabel}</span>
                <button class="step-btn" id="dur-plus" aria-label="Increase duration">+</button>
              </div>
              <div class="until-banner">${pickerInfo.headline}</div>
              <div class="action-row">
                <button class="btn-perm" id="dur-perm">Permanent</button>
                <button class="btn-apply" id="dur-apply">Apply</button>
              </div>
              <button class="dur-cancel" id="dur-cancel">Cancel</button>
            </div>
          </div>
        `
            : ""
        }
      </ha-card>
    `;

    this._attachListeners(buttons);
  }

  _attachListeners(buttons) {
    this.shadowRoot.querySelectorAll(".fault-warning").forEach((el) => {
      el.addEventListener("click", () => {
        this._faultDetails = this._faultDetails === el.dataset.fault ? null : el.dataset.fault;
        this._render();
      });
    });
    this.shadowRoot.querySelectorAll(".mode-btn").forEach((el) => {
      const idx = Number(el.dataset.idx);
      const btnCfg = buttons[idx];
      if (!btnCfg) return;

      const openPicker = () => {
        this._holdTriggered = true;
        this._pickerBtn = btnCfg;
        this._pickerCount = btnCfg.defaultCount || 1;
        this._render();
      };

      const startHold = () => {
        this._holdTriggered = false;
        clearTimeout(this._holdTimer);
        if (!btnCfg.durationType) return;
        this._holdTimer = setTimeout(openPicker, 450);
      };

      const cancelHold = () => {
        clearTimeout(this._holdTimer);
      };

      el.addEventListener("pointerdown", (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        startHold();
      });
      el.addEventListener("pointerup", () => {
        cancelHold();
        if (!this._holdTriggered) {
          btnCfg.run(null);
        }
      });
      el.addEventListener("pointerleave", cancelHold);
      el.addEventListener("pointercancel", cancelHold);
      el.addEventListener("click", (e) => {
        if (e.detail === 0) btnCfg.run(null);
      });
      el.addEventListener("contextmenu", (e) => {
        if (btnCfg.durationType) {
          e.preventDefault();
          cancelHold();
          openPicker();
        }
      });
    });

    this.shadowRoot.querySelectorAll(".timer-open").forEach((el) => {
      el.addEventListener("click", () => {
        const btn = buttons[Number(el.dataset.idx)];
        this._pickerBtn = btn;
        this._pickerCount = btn.defaultCount || 1;
        this._render();
      });
    });

    if (this._pickerBtn) {
      const max = this._pickerBtn.maxCount || 99;
      const clampCount = (val) => Math.max(1, Math.min(max, Math.round(Number(val) || 1)));

      this.shadowRoot.querySelector("#dur-minus")?.addEventListener("click", () => {
        this._pickerCount = clampCount(this._pickerCount - 1);
        this._render();
      });
      this.shadowRoot.querySelector("#dur-plus")?.addEventListener("click", () => {
        this._pickerCount = clampCount(this._pickerCount + 1);
        this._render();
      });
      this.shadowRoot.querySelector("#dur-input")?.addEventListener("change", (e) => {
        this._pickerCount = clampCount(e.target.value);
        this._render();
      });
      this.shadowRoot.querySelector("#dur-apply")?.addEventListener("click", () => {
        const btnCfg = this._pickerBtn;
        const count = this._pickerCount;
        this._pickerBtn = null;
        btnCfg.run(count);
      });
      this.shadowRoot.querySelector("#dur-perm")?.addEventListener("click", () => {
        const btnCfg = this._pickerBtn;
        this._pickerBtn = null;
        btnCfg.run(null);
      });
      this.shadowRoot.querySelector("#dur-cancel")?.addEventListener("click", () => {
        this._pickerBtn = null;
        this._render();
      });
      this.shadowRoot.querySelector("#dur-backdrop")?.addEventListener("click", (e) => {
        if (e.target.id === "dur-backdrop") {
          this._pickerBtn = null;
          this._render();
        }
      });
      this.shadowRoot.querySelector("#dur-backdrop")?.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          this._pickerBtn = null;
          this._render();
        }
      });
    }
  }
}

customElements.define("evohome-mode-card", EvohomeModeCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "evohome-mode-card",
  name: "Evohome Mode Card",
  description: "Header-styled Evohome system mode and hot water control card with press-and-hold numeric duration popup and optimistic updates",
  preview: true,
});
}

// evohome-zone-card.js
{
class EvohomeZoneCard extends HTMLElement {
  static getConfigElement() {
    const editor = document.createElement("evohome-plus-card-editor");
    editor.cardType = "zone";
    return editor;
  }

  static getStubConfig(hass, entities = [], entitiesFallback = []) {
    const ids = [...entities, ...entitiesFallback, ...Object.keys(hass?.states || {}).sort()];
    const scheduleCard = customElements.get("evohome-schedule-card");
    const entity = ids.find((id) =>
      id.startsWith("climate.") && scheduleCard.isScheduleEntity(hass, id) &&
      !["unknown", "unavailable"].includes(hass.states[id].state)
    );
    return { entity: entity || "" };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._config = null;
    this._optimistic = null;
    this._optimisticAt = 0;
    this._lastEntityUpdated = null;
    this._rollbackTimer = null;
    this._setpointTimer = null;
    this._pendingSetpoint = null;
    this._actionQueue = Promise.resolve();
    this._actionVersion = 0;
    this._editingSetpoint = false;
    this._toast = "";
    this._expanded = false;
    this._rangeHours = 24;
    this._historyCache = {};
    this._loadingHistory = false;
    this._zoneChildren = new Map();
  }

  setConfig(config) {
    if (!config.entity && !Array.isArray(config.entities)) {
      throw new Error("Please define an 'entity' for evohome-zone-card.");
    }
    if (this._config && this._config.entity !== config.entity) {
      this._cancelPendingSetpoint();
      clearTimeout(this._rollbackTimer);
      this._actionVersion++;
      this._optimistic = null;
      this._editingSetpoint = false;
    }
    if (Array.isArray(config.entities)) {
      this._config = { ...config, entities: config.entities };
      this._renderZones();
      return;
    }
    this._config = {
      entity: config.entity,
      demandEntity: config.demand_entity || null,
      name: config.name || null,
      icon: config.icon || "mdi:radiator",
      step: config.step || 0.5,
      min: config.min ?? null,
      max: config.max ?? null,
    };
    this._render();
  }

  set hass(hass) {
    if (this._config?.entities) {
      this._hass = hass;
      for (const card of this._zoneChildren.values()) card.hass = hass;
      return;
    }
    const oldState = this._hass?.states?.[this._config?.entity];
    const newState = hass?.states?.[this._config?.entity];
    const oldDemand = this._config?.demandEntity
      ? this._hass?.states?.[this._config.demandEntity]
      : null;
    const newDemand = this._config?.demandEntity
      ? hass?.states?.[this._config.demandEntity]
      : null;
    const oldOffSetting = this._offSetting(this._hass);
    const newOffSetting = this._offSetting(hass);
    const oldBattery = this._batterySensor(this._hass);
    const newBattery = this._batterySensor(hass);

    const firstHass = !this._hass && Boolean(hass);
    this._hass = hass;

    if (!firstHass && oldState === newState && oldDemand === newDemand &&
        oldOffSetting === newOffSetting && oldBattery === newBattery && !this._optimistic) {
      return;
    }

    this._syncOptimisticWithState();
    this._lastEntityUpdated = newState?.last_updated || null;
    this._render();
  }

  getCardSize() {
    if (this._config?.entities) {
      return [...this._zoneChildren.values()].reduce((size, card) => size + card.getCardSize(), 0) || 1;
    }
    return this._expanded ? 5 : 2;
  }

  _renderZones() {
    const children = new Map();
    const cards = [];
    for (const [index, item] of this._config.entities.entries()) {
      const id = typeof item === "string" ? item : item?.entity;
      if (!id || children.has(id)) continue;
      const card = this._zoneChildren.get(id) || document.createElement("evohome-zone-card");
      const name = typeof item === "object" && item.name
        ? item.name
        : (id === this._config.entity || (!this._config.entity && index === 0)) ? this._config.name : null;
      card.setConfig({ ...this._config, entities: undefined, entity: id, name });
      if (this._hass) card.hass = this._hass;
      children.set(id, card);
      cards.push(card);
    }
    this._zoneChildren = children;
    const style = document.createElement("style");
    style.textContent = ":host { display: flex; flex-direction: column; gap: 8px; }";
    if (!cards.length) {
      const message = document.createElement("ha-card");
      message.textContent = "Select at least one Evohome zone.";
      message.style.padding = "16px";
      cards.push(message);
    }
    this.shadowRoot.replaceChildren(style, ...cards);
  }

  _offSetting(hass) {
    const setting = Object.values(hass?.states || {}).find(
      (state) => state.attributes?.evohome_plus_setting === "off_temperature"
    );
    if (setting) return setting;
    const registered = Object.entries(hass?.entities || {}).find(
      ([id, entity]) => id.startsWith("sensor.") && entity.platform === "evohome_plus"
    );
    return registered ? hass.states?.[registered[0]] || { state: "unavailable" } : null;
  }

  _batterySensor(hass) {
    return Object.values(hass?.states || {}).find(
      (state) => state.attributes?.evohome_plus_low_battery === true &&
        state.attributes?.source_entity_id === this._config.entity
    );
  }

  _getServerValues() {
    const st = this._hass?.states?.[this._config.entity];
    const currentTemp = st?.attributes?.current_temperature;
    const targetTemp = st?.attributes?.temperature;
    const minTemp =
      this._config.min != null
        ? Number(this._config.min)
        : st?.attributes?.min_temp != null
        ? Number(st.attributes.min_temp)
        : 5.0;
    const maxTemp =
      this._config.max != null
        ? Number(this._config.max)
        : st?.attributes?.max_temp != null
        ? Number(st.attributes.max_temp)
        : 35.0;
    const offSetting = this._offSetting(this._hass);
    const offTemp = this._config.min != null || !offSetting
      ? minTemp
      : Number(offSetting.attributes?.temperature_celsius ?? offSetting.state);
    const validOffTemp = Number.isFinite(offTemp) && Number.isInteger(offTemp * 2) &&
      offTemp >= minTemp && offTemp <= maxTemp &&
      (this._config.min != null || !offSetting || (offTemp >= 5 && offTemp <= 10)) &&
      (this._config.min != null || !["unknown", "unavailable"].includes(offSetting?.state));
    const hvacMode = String(st?.state || "heat").toLowerCase();
    const hvacAction = String(st?.attributes?.hvac_action || "").toLowerCase();
    const presetMode = String(st?.attributes?.preset_mode || "none").toLowerCase();
    const activeFaults = st?.attributes?.status?.active_faults ??
      st?.attributes?.status?.activeFaults ?? [];
    const batterySensor = this._batterySensor(this._hass);
    const lowBattery = batterySensor
      ? batterySensor.state === "on"
      : Array.isArray(activeFaults) && activeFaults.some((fault) =>
        String(fault?.faultType ?? fault?.fault_type ?? "")
          .replaceAll("_", "").toLowerCase().includes("lowbattery"));
    const setpoints = st?.attributes?.status?.setpoints || {};
    const thisSpTemp = setpoints.this_sp_temp ?? null;
    const nextSpTemp = setpoints.next_sp_temp ?? null;
    const name = this._config.name || st?.attributes?.friendly_name || this._config.entity;

    const demandState = this._config.demandEntity
      ? this._hass?.states?.[this._config.demandEntity]
      : null;
    const isCallingHeat = demandState
      ? ["on", "true", "heating"].includes(String(demandState.state).toLowerCase()) ||
        Number(demandState.state) > 0
      : hvacAction === "heating" ||
        (hvacMode !== "off" &&
          currentTemp != null &&
          targetTemp != null &&
          Number(currentTemp) < Number(targetTemp));

    return {
      currentTemp,
      targetTemp,
      minTemp,
      maxTemp,
      offTemp,
      validOffTemp,
      hvacMode,
      hvacAction,
      presetMode,
      activeFaults,
      lowBattery,
      thisSpTemp,
      nextSpTemp,
      isCallingHeat,
      name,
    };
  }

  async _ensureHistory(hours) {
    if (!this._hass || !this._config?.entity) return;
    const key = String(hours);
    const cached = this._historyCache[key];
    if (cached && Date.now() - cached.fetchedAt < 300000) {
      return;
    }
    if (this._loadingHistory) return;

    this._loadingHistory = true;
    const endTime = new Date();
    const startTime = new Date(endTime.getTime() - hours * 3600 * 1000);
    const entities = [this._config.entity];
    if (this._config.demandEntity) {
      entities.push(this._config.demandEntity);
    }

    try {
      const res = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: startTime.toISOString(),
        end_time: endTime.toISOString(),
        entity_ids: entities,
        minimal_response: false,
        no_attributes: false,
      });

      const rawStates = res?.[this._config.entity] || [];
      const demandStates = this._config.demandEntity
        ? res?.[this._config.demandEntity] || []
        : [];

      const points = [];
      for (const s of rawStates) {
        const ts = new Date(s.lu ? s.lu * 1000 : s.last_updated || s.last_changed).getTime();
        const attrs = s.a || s.attributes || {};
        const cur = attrs.current_temperature != null ? Number(attrs.current_temperature) : null;
        const tgt = attrs.temperature != null ? Number(attrs.temperature) : null;
        const st = String(s.s || s.state || "heat").toLowerCase();
        const act = String(attrs.hvac_action || "").toLowerCase();
        if (!Number.isNaN(ts) && (cur != null || tgt != null)) {
          const calling =
            act === "heating" ||
            (st !== "off" && cur != null && tgt != null && cur < tgt);
          points.push({ ts, cur, tgt, calling });
        }
      }

      if (demandStates.length > 0 && points.length > 0) {
        const dPts = demandStates
          .map((d) => ({
            ts: new Date(d.lu ? d.lu * 1000 : d.last_updated || d.last_changed).getTime(),
            on:
              ["on", "true", "heating"].includes(String(d.s || d.state).toLowerCase()) ||
              Number(d.s || d.state) > 0,
          }))
          .filter((d) => !Number.isNaN(d.ts));

        let dIdx = 0;
        for (const p of points) {
          while (dIdx + 1 < dPts.length && dPts[dIdx + 1].ts <= p.ts) {
            dIdx++;
          }
          if (dPts[dIdx] && dPts[dIdx].ts <= p.ts) {
            p.calling = dPts[dIdx].on;
          }
        }
      }

      this._historyCache[key] = {
        fetchedAt: Date.now(),
        startTs: startTime.getTime(),
        endTs: endTime.getTime(),
        points,
      };
    } catch (err) {
      this._historyCache[key] = {
        fetchedAt: Date.now(),
        startTs: startTime.getTime(),
        endTs: endTime.getTime(),
        error: String(err.message || err),
      };
    } finally {
      this._loadingHistory = false;
      this._render();
    }
  }

  _buildHistoryChartSvg() {
    const entry = this._historyCache[String(this._rangeHours)];
    if (!entry) {
      return `<div class="chart-empty">Loading ${this._rangeHours}h history…</div>`;
    }
    if (entry.error) {
      return `<div class="chart-empty">History could not be loaded. Check Home Assistant logs and permissions.</div>`;
    }
    const pts = entry.points || [];
    if (pts.length < 2) {
      return `<div class="chart-empty">No recorded history for the last ${this._rangeHours}h</div>`;
    }

    const w = 320;
    const h = 110;
    const padL = 28;
    const padR = 8;
    const padT = 8;
    const padB = 18;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const allTemps = [];
    for (const p of pts) {
      if (p.cur != null) allTemps.push(p.cur);
      if (p.tgt != null) allTemps.push(p.tgt);
    }
    const rawMin = Math.min(...allTemps);
    const rawMax = Math.max(...allTemps);
    const minT = Math.floor(rawMin - 0.5);
    const maxT = Math.ceil(rawMax + 0.5);
    const spanT = Math.max(1, maxT - minT);

    const startTs = entry.startTs;
    const endTs = entry.endTs;
    const spanTs = Math.max(1, endTs - startTs);

    const toX = (ts) => padL + ((ts - startTs) / spanTs) * plotW;
    const toY = (temp) => padT + plotH - ((temp - minT) / spanT) * plotH;

    let heatRects = "";
    for (let i = 0; i < pts.length; i++) {
      if (!pts[i].calling) continue;
      const x1 = toX(pts[i].ts);
      const nextTs = i + 1 < pts.length ? pts[i + 1].ts : endTs;
      const x2 = Math.max(x1 + 1.5, toX(nextTs));
      heatRects += `<rect x="${x1.toFixed(1)}" y="${padT}" width="${(x2 - x1).toFixed(1)}" height="${plotH}" fill="rgba(255, 111, 0, 0.14)" />`;
    }

    const tgtCoords = [];
    let lastTgt = null;
    for (const p of pts) {
      if (p.tgt == null) continue;
      const x = toX(p.ts);
      const y = toY(p.tgt);
      if (lastTgt != null) {
        tgtCoords.push(`${x.toFixed(1)},${toY(lastTgt).toFixed(1)}`);
      }
      tgtCoords.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      lastTgt = p.tgt;
    }
    if (lastTgt != null) {
      tgtCoords.push(`${(padL + plotW).toFixed(1)},${toY(lastTgt).toFixed(1)}`);
    }

    const curCoords = pts
      .filter((p) => p.cur != null)
      .map((p) => `${toX(p.ts).toFixed(1)},${toY(p.cur).toFixed(1)}`);

    const midT = ((minT + maxT) / 2).toFixed(0);
    const startDate = new Date(startTs);
    const startLabel =
      this._rangeHours <= 24
        ? startDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })
        : startDate.toLocaleDateString([], { weekday: "short", day: "numeric" });

    return `
      <div class="chart-tap-area" id="chart-close-area" title="Tap to collapse graph">
        <svg class="history-svg" viewBox="0 0 ${w} ${h}">
          ${heatRects}
          <line x1="${padL}" y1="${padT}" x2="${padL + plotW}" y2="${padT}" stroke="rgba(255,255,255,0.08)" stroke-width="1" />
          <line x1="${padL}" y1="${padT + plotH / 2}" x2="${padL + plotW}" y2="${padT + plotH / 2}" stroke="rgba(255,255,255,0.08)" stroke-width="1" />
          <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.14)" stroke-width="1" />

          <text x="${padL - 4}" y="${padT + 4}" text-anchor="end" class="axis-txt">${maxT}°</text>
          <text x="${padL - 4}" y="${padT + plotH / 2 + 3}" text-anchor="end" class="axis-txt">${midT}°</text>
          <text x="${padL - 4}" y="${padT + plotH}" text-anchor="end" class="axis-txt">${minT}°</text>

          <text x="${padL}" y="${h - 3}" text-anchor="start" class="axis-txt">${startLabel}</text>
          <text x="${padL + plotW}" y="${h - 3}" text-anchor="end" class="axis-txt">Now</text>

          ${
            tgtCoords.length >= 2
              ? `<polyline fill="none" stroke="#42a5f5" stroke-width="1.4" stroke-dasharray="3,2" points="${tgtCoords.join(" ")}" />`
              : ""
          }
          ${
            curCoords.length >= 2
              ? `<polyline fill="none" stroke="#ff8f00" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${curCoords.join(" ")}" />`
              : ""
          }
        </svg>
        <div class="chart-legend">
          <span><i class="leg-dot cur"></i>Actual</span>
          <span><i class="leg-dot tgt"></i>Target</span>
          <span><i class="leg-dot heat"></i>Heating (may be estimated)</span>
        </div>
      </div>
    `;
  }

  _getStatusOverlay(server, effectivePreset, isZoneOff) {
    const otherFault = Array.isArray(server.activeFaults) && server.activeFaults.find((fault) =>
      !String(fault?.faultType ?? fault?.fault_type ?? "")
        .replaceAll("_", "").toLowerCase().includes("lowbattery"));
    if (otherFault) {
      const faultType = otherFault.faultType || otherFault.fault_type || "Controller fault";
      return { icon: "mdi:alert-circle", bg: "#e53935", title: faultType };
    }
    if (server.lowBattery) {
      return { icon: "mdi:battery-alert", bg: "#e53935", title: "Low battery in this zone" };
    }
    if (server.hvacMode === "off" || isZoneOff) {
      return {
        icon: "mdi:snowflake",
        bg: "#1e88e5",
        title: "Off / Frost Protection",
      };
    }
    if (effectivePreset === "eco") {
      return { icon: "mdi:leaf", bg: "#5aa632", title: "Eco Mode (-3°C)" };
    }
    if (effectivePreset === "away") {
      return { icon: "mdi:bag-suitcase", bg: "#fb8c00", title: "Away Setback" };
    }
    if (effectivePreset === "temporary" || effectivePreset === "permanent") {
      return {
        icon: "mdi:hand-pointing-up",
        bg: "#039be5",
        title: effectivePreset === "permanent" ? "Permanent Hold" : "Temporary Override",
      };
    }
    if (
      effectivePreset === "none" &&
      server.targetTemp != null &&
      server.thisSpTemp != null &&
      server.nextSpTemp != null &&
      Number(server.targetTemp) === Number(server.nextSpTemp) &&
      Number.isFinite(Number(server.thisSpTemp)) &&
      Number.isFinite(Number(server.nextSpTemp)) &&
      Number(server.thisSpTemp) !== Number(server.nextSpTemp)
    ) {
      const isStart = Number(server.nextSpTemp) > Number(server.thisSpTemp);
      return {
        icon: isStart ? "mdi:trending-up" : "mdi:trending-down",
        bg: isStart ? "#ff6f00" : "#43a047",
        title: `Possible Optimum ${isStart ? "Start" : "Stop"} (target ${Number(server.nextSpTemp).toFixed(1)}°C)`,
      };
    }
    return null;
  }

  _syncOptimisticWithState() {
    if (!this._optimistic || this._pendingSetpoint != null) return;
    const st = this._hass?.states?.[this._config.entity];
    const server = this._getServerValues();
    const targetMatches =
      this._optimistic.targetTemp === undefined ||
      Number(server.targetTemp) === Number(this._optimistic.targetTemp);
    const presetMatches =
      this._optimistic.presetMode === undefined ||
      server.presetMode === String(this._optimistic.presetMode).toLowerCase();

    const updatedStr = st?.last_updated || null;
    const remoteSuperseded =
      updatedStr &&
      updatedStr !== this._lastEntityUpdated &&
      Date.now() - this._optimisticAt > 3000;

    if ((targetMatches && presetMatches) || remoteSuperseded) {
      clearTimeout(this._rollbackTimer);
      this._optimistic = null;
      this._toast = "";
    }
  }

  _applyOptimistic(patch, actionFn, delay = 0) {
    const server = this._getServerValues();
    const previous = this._optimistic
      ? { ...this._optimistic }
      : {
          targetTemp: server.targetTemp,
          presetMode: server.presetMode,
        };

    this._optimistic = {
      ...previous,
      ...patch,
      _snapshot: previous,
    };
    this._optimisticAt = Date.now();
    const version = ++this._actionVersion;
    this._toast = "";
    this._render();

    clearTimeout(this._rollbackTimer);
    const run = () => {
      this._setpointTimer = null;
      const execute = () => {
        if (delay && version !== this._actionVersion) return;
        if (delay) this._pendingSetpoint = null;
        if (version === this._actionVersion) {
          this._rollbackTimer = setTimeout(() => {
            if (this._optimistic) {
              this._optimistic = null;
              this._toast = "";
              this._render();
            }
          }, 15000);
        }
        return actionFn();
      };
      const action = this._actionQueue.then(execute, execute);
      this._actionQueue = action;
      action.catch(() => {
        if (version !== this._actionVersion) return;
        clearTimeout(this._rollbackTimer);
        this._optimistic = delay ? null : previous;
        this._toast = "Honeywell failed — restored";
        this._render();
        setTimeout(() => {
          this._toast = "";
          this._render();
        }, 4000);
      });
    };
    if (delay) this._setpointTimer = setTimeout(run, delay);
    else run();
  }

  _cancelPendingSetpoint() {
    clearTimeout(this._setpointTimer);
    this._setpointTimer = null;
    const pending = this._pendingSetpoint;
    this._pendingSetpoint = null;
    return pending;
  }

  _setSetpoint(newTemp) {
    const server = this._getServerValues();
    if (server.targetTemp == null) return;
    const hass = this._hass;
    const entity = this._config.entity;
    const clamped = Math.max(
      server.minTemp,
      Math.min(server.maxTemp, Math.round(Number(newTemp) * 2) / 2)
    );
    const currentPreset = this._optimistic?.presetMode ?? server.presetMode;
    const nextPreset = currentPreset === "none" ? "temporary" : currentPreset;

    this._cancelPendingSetpoint();
    this._pendingSetpoint = clamped;
    this._applyOptimistic({ targetTemp: clamped, presetMode: nextPreset }, () =>
      hass.callService("climate", "set_temperature", {
        entity_id: entity,
        temperature: clamped,
      }), 2000
    );
  }

  _setPreset(mode) {
    const normalized = String(mode).toLowerCase();
    const hass = this._hass;
    const entity = this._config.entity;
    const pending = this._cancelPendingSetpoint();
    if (pending != null && normalized === "none") this._optimistic = null;
    this._applyOptimistic({ presetMode: normalized }, async () => {
      if (pending != null && normalized !== "none") {
        await hass.callService("climate", "set_temperature", {
          entity_id: entity,
          temperature: pending,
        });
      }
      return hass.callService("climate", "set_preset_mode", {
        entity_id: entity,
        preset_mode: mode,
      });
    });
  }

  _setOff() {
    const server = this._getServerValues();
    if (!server.validOffTemp) {
      this._toast = "Off temperature is unavailable or outside this zone's limits. Check Evohome Plus settings.";
      this._render();
      return;
    }
    if (server.targetTemp == null) return;
    const hass = this._hass;
    const entity = this._config.entity;
    if (this._cancelPendingSetpoint() != null) this._optimistic = null;
    this._applyOptimistic({ targetTemp: server.offTemp, presetMode: "permanent" }, () =>
      hass.callService("evohome", "set_zone_override", {
        entity_id: entity,
        setpoint: server.offTemp,
      })
    );
  }

  _setExpandedState(nextExpanded) {
    this._expanded = nextExpanded;
    if (this._expanded) {
      this._ensureHistory(this._rangeHours);
    }
    this._render();
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;
    if (this._editingSetpoint) return;
    const state = this._hass?.states?.[this._config.entity];
    if (!state || ["unavailable", "unknown"].includes(state.state)) {
      this.shadowRoot.innerHTML = `<ha-card style="padding: 16px; color: var(--primary-text-color);">Evohome entity unavailable: ${this._config.entity}</ha-card>`;
      return;
    }
    const server = this._getServerValues();
    const targetTemp =
      this._optimistic?.targetTemp !== undefined
        ? this._optimistic.targetTemp
        : server.targetTemp;
    const presetMode =
      this._optimistic?.presetMode === "none"
        ? server.presetMode
        : this._optimistic?.presetMode !== undefined
        ? String(this._optimistic.presetMode).toLowerCase()
        : server.presetMode;

    const isZoneOff =
      server.hvacMode === "off" ||
      (presetMode === "permanent" &&
        targetTemp != null &&
        server.validOffTemp &&
        Number(targetTemp) === server.offTemp);

    const curText =
      server.currentTemp != null ? `${Number(server.currentTemp).toFixed(1)}°C` : "--°C";
    const tgtText = targetTemp != null
      ? `${Number(targetTemp).toFixed(1)}°C`
      : "--°C";
    const pillText = isZoneOff ? "OFF" : tgtText;

    const hasOverride = presetMode === "temporary" || presetMode === "permanent";
    const showPerm = presetMode === "temporary";
    const isPending = Boolean(this._optimistic);
    const overlay = this._getStatusOverlay(server, presetMode, isZoneOff);

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          container-type: inline-size;
        }
        ha-card {
          padding: 10px 12px;
          display: flex;
          flex-direction: column;
          gap: 0;
          color: var(--primary-text-color);
        }
        .top-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .zone-info {
          display: flex;
          align-items: center;
          gap: 9px;
          min-width: min-content;
          flex: 1;
          cursor: pointer;
        }
        .badge-wrap {
          position: relative;
          width: 30px;
          height: 30px;
          flex-shrink: 0;
        }
        .badge {
          width: 30px;
          height: 30px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          background: ${
            server.isCallingHeat && !isZoneOff
              ? "rgba(255, 111, 0, 0.28)"
              : "rgba(255, 111, 0, 0.14)"
          };
          color: #ff6f00;
        }
        .status-overlay {
          position: absolute;
          right: -3px;
          bottom: -3px;
          width: 15px;
          height: 15px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #ffffff;
          border: 1.5px solid var(--card-background-color, #1c1c1c);
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
        }
        .title-block {
          min-width: min-content;
          flex: 1;
        }
        .title-row {
          display: flex;
          align-items: center;
          gap: 5px;
          /* Let the name truncate without forcing the controls onto another row. */
          width: 0;
          min-width: 100%;
        }
        .title {
          font-size: 0.92rem;
          font-weight: 600;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .heat-flame {
          color: #ff6f00;
          flex-shrink: 0;
          display: inline-flex;
        }
        .temps {
          font-size: 0.78rem;
          opacity: 0.8;
          white-space: nowrap;
          margin-top: 1px;
        }
        .controls {
          display: flex;
          align-items: center;
          gap: 5px;
          flex-shrink: 0;
          margin-left: auto;
        }
        .step-btn {
          width: 28px;
          height: 28px;
          border-radius: 7px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.16));
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          font-size: 1rem;
          line-height: 1;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          padding: 0;
        }
        .step-btn:active {
          transform: scale(0.95);
        }
        .off-btn {
          height: 28px;
          padding: 0 8px;
          border-radius: 7px;
          border: 1px solid rgba(30, 136, 229, 0.45);
          background: var(--secondary-background-color);
          color: #64b5f6;
          font-size: 0.73rem;
          font-weight: 600;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .off-btn:active {
          transform: scale(0.95);
        }
        .target-pill {
          min-width: 44px;
          text-align: center;
          font-size: 0.85rem;
          font-weight: 600;
          color: var(--primary-text-color);
          background: none;
          border: 0;
          padding: 0;
          cursor: pointer;
        }
        .target-pill.is-off {
          color: #64b5f6;
          letter-spacing: 0.03em;
        }
        .target-input {
          width: 52px;
          box-sizing: border-box;
          color: var(--primary-text-color);
          background: var(--secondary-background-color);
          border: 1px solid var(--divider-color);
          border-radius: 4px;
          font: inherit;
          text-align: center;
        }
        .history-drawer {
          overflow: hidden;
          max-height: 0;
          opacity: 0;
          margin-top: 0;
          padding-top: 0;
          border-top: 1px solid transparent;
          transition:
            max-height 0.28s cubic-bezier(0.4, 0, 0.2, 1),
            opacity 0.22s ease,
            margin-top 0.28s ease,
            padding-top 0.28s ease,
            border-color 0.22s ease;
        }
        .history-drawer.open {
          max-height: 210px;
          opacity: 1;
          margin-top: 8px;
          padding-top: 8px;
          border-top-color: var(--divider-color, rgba(255,255,255,0.12));
        }
        .history-inner {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .history-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .history-label {
          font-size: 0.74rem;
          font-weight: 600;
          opacity: 0.78;
        }
        .range-pills {
          display: flex;
          gap: 4px;
        }
        .range-btn {
          padding: 2px 7px;
          border-radius: 6px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.16));
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          font-size: 0.7rem;
          font-weight: 600;
          cursor: pointer;
          opacity: 0.7;
        }
        .range-btn.active {
          opacity: 1;
          border-color: #ff8f00;
          color: #ff8f00;
        }
        .chart-tap-area {
          cursor: pointer;
        }
        .history-svg {
          width: 100%;
          height: 110px;
          display: block;
        }
        .axis-txt {
          font-size: 9px;
          fill: var(--secondary-text-color, #9e9e9e);
        }
        .chart-legend {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 12px;
          font-size: 0.7rem;
          opacity: 0.8;
          margin-top: 2px;
        }
        .leg-dot {
          display: inline-block;
          width: 8px;
          height: 8px;
          border-radius: 2px;
          margin-right: 4px;
          vertical-align: middle;
        }
        .leg-dot.cur {
          background: #ff8f00;
        }
        .leg-dot.tgt {
          background: #42a5f5;
        }
        .leg-dot.heat {
          background: rgba(255, 111, 0, 0.35);
          border: 1px solid rgba(255, 111, 0, 0.6);
        }
        .chart-empty {
          font-size: 0.76rem;
          opacity: 0.7;
          text-align: center;
          padding: 16px 0;
          cursor: pointer;
        }
        .override-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          margin-top: 8px;
          padding-top: 6px;
          border-top: 1px solid var(--divider-color, rgba(255,255,255,0.1));
          font-size: 0.75rem;
        }
        .override-tag {
          opacity: 0.75;
          font-weight: 500;
        }
        .override-actions {
          display: flex;
          gap: 5px;
        }
        .chip-btn {
          padding: 3px 8px;
          border-radius: 6px;
          border: 1px solid var(--divider-color, rgba(255,255,255,0.18));
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          font-size: 0.73rem;
          font-weight: 600;
          cursor: pointer;
        }
        .chip-btn.clear {
          border-color: rgba(255, 152, 0, 0.5);
          color: #ffa726;
        }
        .pending-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: #ffa726;
          display: inline-block;
        }
        .toast {
          margin-top: 6px;
          font-size: 0.72rem;
          color: #ef5350;
          font-weight: 600;
        }
        @container (max-width: 220px) {
          ha-card { padding: 8px; }
          .zone-info { gap: 6px; }
          .badge-wrap, .badge { width: 24px; height: 24px; }
          .temps { font-size: 0.7rem; }
        }
      </style>
      <ha-card>
        <div class="top-row">
          <div class="zone-info" id="zone-toggle" role="button" tabindex="0" aria-expanded="${this._expanded}" title="Tap to ${this._expanded ? "hide" : "show"} temperature & heat history">
            <div class="badge-wrap" role="img" aria-label="${overlay ? overlay.title : "Following Schedule"}" title="${overlay ? overlay.title : "Following Schedule"}">
              <div class="badge">
                <ha-icon icon="${this._config.icon}" style="--mdc-icon-size: 17px;"></ha-icon>
              </div>
              ${
                overlay
                  ? `<div class="status-overlay" style="background:${overlay.bg};">
                      <ha-icon icon="${overlay.icon}" style="--mdc-icon-size: 10px;"></ha-icon>
                    </div>`
                  : ""
              }
            </div>
            <div class="title-block">
              <div class="title-row">
                <span class="title">${server.name}</span>
                ${
                  server.lowBattery && overlay?.icon !== "mdi:battery-alert"
                    ? `<span role="img" aria-label="Low battery in this zone" title="Low battery in this zone"><ha-icon icon="mdi:battery-alert" style="--mdc-icon-size: 14px; color: #ef5350;"></ha-icon></span>`
                    : ""
                }
                ${
                  server.isCallingHeat && !isZoneOff
                    ? `<span class="heat-flame" title="Calling for heat"><ha-icon icon="mdi:fire" style="--mdc-icon-size: 14px;"></ha-icon></span>`
                    : ""
                }
              </div>
              <div class="temps" role="img" aria-label="Current ${curText}, target ${tgtText}">${curText} → ${tgtText}</div>
            </div>
          </div>
          <div class="controls">
            ${
              !isZoneOff
                ? `<button class="off-btn" id="btn-off" ${targetTemp == null ? "disabled" : ""} title="Set zone off permanently">Off</button>`
                : ""
            }
            <button class="step-btn" id="btn-down" aria-label="Decrease setpoint" ${targetTemp == null ? "disabled" : ""} title="Decrease setpoint">−</button>
            <button class="target-pill ${isZoneOff ? "is-off" : ""}" id="btn-target" ${targetTemp == null ? "disabled" : ""} aria-label="Edit target temperature" title="Edit target temperature">${pillText}</button>
            <button class="step-btn" id="btn-up" aria-label="Increase setpoint" ${targetTemp == null ? "disabled" : ""} title="Increase setpoint">+</button>
          </div>
        </div>
        <div class="history-drawer ${this._expanded ? "open" : ""}">
          <div class="history-inner">
            <div class="history-header">
              <span class="history-label">Temperature & Heat History</span>
              <div class="range-pills">
                ${[6, 24, 72]
                  .map(
                    (hrs) => `
                  <button class="range-btn ${this._rangeHours === hrs ? "active" : ""}" data-hrs="${hrs}">
                    ${hrs === 72 ? "3d" : `${hrs}h`}
                  </button>`
                  )
                  .join("")}
              </div>
            </div>
            ${this._expanded ? this._buildHistoryChartSvg() : ""}
          </div>
        </div>
        ${
          hasOverride
            ? `
          <div class="override-bar">
            <span class="override-tag">
              ${isPending ? '<span class="pending-dot"></span> ' : ""}${
                isZoneOff
                  ? "Off (Permanent Hold)"
                  : presetMode === "permanent"
                  ? "Permanent Hold"
                  : "Temporary Override"
              }
            </span>
            <div class="override-actions">
              ${
                showPerm
                  ? `<button class="chip-btn" id="btn-perm">Perm Hold</button>`
                  : ""
              }
              <button class="chip-btn clear" id="btn-clear">Clear</button>
            </div>
          </div>
        `
            : ""
        }
        ${this._toast ? `<div class="toast">${this._toast}</div>` : ""}
      </ha-card>
    `;

    this._attachListeners(targetTemp);
  }

  _attachListeners(targetTemp) {
    const root = this.shadowRoot;
    const base = targetTemp != null ? Number(targetTemp) : 18.0;

    root.querySelector("#zone-toggle")?.addEventListener("click", () =>
      this._setExpandedState(!this._expanded)
    );
    root.querySelector("#zone-toggle")?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this._setExpandedState(!this._expanded);
      }
    });
    root.querySelector("#chart-close-area")?.addEventListener("click", () =>
      this._setExpandedState(false)
    );
    root.querySelector(".chart-empty")?.addEventListener("click", () =>
      this._setExpandedState(false)
    );
    root.querySelectorAll(".range-btn").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const hrs = Number(el.dataset.hrs);
        this._rangeHours = hrs;
        this._ensureHistory(hrs);
        this._render();
      });
    });

    root.querySelector("#btn-down")?.addEventListener("click", () =>
      this._adjustSetpoint(base, -this._config.step)
    );
    root.querySelector("#btn-up")?.addEventListener("click", () =>
      this._adjustSetpoint(base, this._config.step)
    );
    root.querySelector("#btn-target")?.addEventListener("click", (event) => {
      const input = document.createElement("input");
      input.className = "target-input";
      input.type = "number";
      input.inputMode = "decimal";
      input.setAttribute("aria-label", "Target temperature in degrees Celsius");
      input.value = String(targetTemp);
      this._editingSetpoint = input;
      event.currentTarget.replaceWith(input);
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          this._finishSetpointEdit(input);
        } else if (e.key === "Escape") {
          e.preventDefault();
          this._editingSetpoint = false;
          this._render();
        }
      });
      input.addEventListener("blur", () => {
        setTimeout(() => {
          if (this._editingSetpoint === input) this._finishSetpointEdit(input);
        }, 0);
      });
      input.focus();
      input.select();
    });
    root.querySelector("#btn-off")?.addEventListener("click", () => {
      this._editingSetpoint = false;
      this._setOff();
    });
    root.querySelector("#btn-clear")?.addEventListener("click", () => {
      this._editingSetpoint = false;
      this._setPreset("none");
    });
    root.querySelector("#btn-perm")?.addEventListener("click", () => {
      this._editingSetpoint = false;
      this._setPreset("permanent");
    });
  }

  _finishSetpointEdit(input) {
    this._editingSetpoint = false;
    const value = input.value.trim() === "" ? NaN : Number(input.value);
    const server = this._getServerValues();
    if (!Number.isFinite(value) || value < server.minTemp || value > server.maxTemp ||
        !Number.isInteger(value * 2)) {
      this._toast = `Enter a temperature from ${server.minTemp} to ${server.maxTemp} in 0.5°C steps.`;
      this._render();
      return null;
    }
    this._toast = "";
    if (value !== Number(this._optimistic?.targetTemp ?? server.targetTemp)) {
      this._setSetpoint(value);
    } else {
      this._render();
    }
    return value;
  }

  _adjustSetpoint(base, adjustment) {
    if (this._editingSetpoint) {
      const input = this.shadowRoot.querySelector(".target-input");
      const value = this._finishSetpointEdit(input);
      if (value == null) return;
      base = value;
    }
    this._setSetpoint(base + adjustment);
  }
}

customElements.define("evohome-zone-card", EvohomeZoneCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "evohome-zone-card",
  name: "Evohome Zone Card",
  description: "Compact Evohome zone card with smooth slide-down temperature/heat history drawer, status overlays, and live remote sync",
  preview: true,
});
}

// evohome-schedule-card.js
{
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SHORT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function tempToColor(val, isDhw) {
  if (isDhw) return val === "On" ? "#d92720" : "#1e88e5";
  const t = parseFloat(val);
  if (t < 16.0) return "#1e88e5";
  if (t < 19.0) return "#5aa632";
  if (t < 22.0) return "#f2b705";
  if (t < 25.0) return "#ee7616";
  return "#d92720";
}

function tempToTextColor(val, isDhw) {
  if (isDhw) return "#ffffff";
  const t = parseFloat(val);
  return t >= 19.0 && t < 22.0 ? "#1b1b1b" : "#ffffff";
}

function timeToMinutes(t) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}

function snapTime10m(t) {
  if (!/^\d{1,2}:\d{2}$/.test(t)) return null;
  let [h, m] = t.split(":").map(Number);
  if (h > 23 || m > 59) return null;
  m = Math.min(50, Math.round(m / 10) * 10);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function scheduleSignature(days, isDhw) {
  if (!days || DAYS.some((day) => !Array.isArray(days[day]) || !days[day].length)) {
    throw new Error("The controller returned an incomplete schedule.");
  }
  return JSON.stringify(DAYS.map((day) => days[day]
    .map((slot) => [slot.time, isDhw ? slot.state : Number(slot.temp)])
    .sort((a, b) => a[0].localeCompare(b[0]))));
}

function getNowPercent() {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  return Math.max(0, Math.min(100, (mins / 1440) * 100));
}

function getNowLabel() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

class EvohomeScheduleCard extends HTMLElement {
  static getConfigElement() {
    const editor = document.createElement("evohome-plus-card-editor");
    editor.cardType = "schedule";
    return editor;
  }

  static isScheduleEntity(hass, id) {
    const status = hass?.states?.[id]?.attributes?.status;
    if (!status || typeof status !== "object") return false;
    return (id.startsWith("climate.") && Object.prototype.hasOwnProperty.call(status, "zone_id")) ||
      (id.startsWith("water_heater.") && Object.prototype.hasOwnProperty.call(status, "dhw_id"));
  }

  static getStubConfig(hass) {
    return {
      entities: Object.keys(hass?.states || {})
        .filter((id) => EvohomeScheduleCard.isScheduleEntity(hass, id))
        .sort(),
    };
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._hass = null;
    this._config = null;
    this._selectedEntity = null;
    this._selectedDay = DAYS[(new Date().getDay() + 6) % 7];
    this._schedule = null;
    this._isDhw = false;
    this._loading = false;
    this._saving = false;
    this._dirty = false;
    this._statusMsg = "";
    this._statusType = "info";
    this._clockTimer = null;
    this._fetchGeneration = 0;
    this._viewMode = "day";
    this._editorOpen = false;
    this._others = {};
    this._othersGeneration = 0;
  }

  _renderBar(days, isDhw, dayIndex, nowPct, nowLabel) {
    return `<div class="bar-track">
      ${this._buildTimelineSegments(dayIndex, days, isDhw)
        .map((s) => `
      <div class="bar-seg" style="width:${s.widthPct}%; background:${s.color}; color:${s.textColor};" title="${s.label}">
        ${s.widthPct >= 9 ? s.label : ""}
      </div>`)
        .join("")}
      <div class="now-marker" style="left:${nowPct};" title="Now (${nowLabel})"></div>
    </div>`;
  }

  _renderBars(nowPct, nowLabel) {
    if (this._viewMode === "day") {
      const dayIndex = DAYS.indexOf(this._selectedDay);
      return `
        <div class="day-picker">
          ${DAYS.map((day, idx) => `<button class="day-chip ${day === this._selectedDay ? "active" : ""}" data-pick-day="${day}" aria-pressed="${day === this._selectedDay}">${SHORT_DAYS[idx]}</button>`).join("")}
        </div>
        <div class="week-grid">
          ${this._config.entities.map((item) => {
            const sched = this._entitySchedule(item.entity);
            const selected = item.entity === this._selectedEntity;
            const bar = !sched
              ? `<div class="bar-track bar-note">Loading...</div>`
              : sched.error
                ? `<div class="bar-track bar-note" title="${sched.error}">Unavailable</div>`
                : this._renderBar(sched.days, sched.isDhw, dayIndex, nowPct, nowLabel);
            return `
              <div class="day-row zone-row ${selected ? "selected" : ""}" data-entity="${item.entity}" role="button" tabindex="0" aria-label="Select ${this._getEntityLabel(item)}" aria-pressed="${selected}">
                <div class="day-label">${this._getEntityLabel(item)}</div>
                ${bar}
              </div>`;
          }).join("")}
        </div>`;
    }
    return `
      <div class="week-grid">
        ${DAYS.map((day, idx) => `
          <div class="day-row ${day === this._selectedDay ? "selected" : ""}" data-day="${day}" role="button" tabindex="0" aria-label="Edit ${day}" aria-pressed="${day === this._selectedDay}">
            <div class="day-label">${SHORT_DAYS[idx]}</div>
            ${this._renderBar(this._schedule, this._isDhw, idx, nowPct, nowLabel)}
          </div>`).join("")}
      </div>`;
  }

  _selectEntity(entity) {
    if (entity === this._selectedEntity) return true;
    if (this._dirty && !confirm("Discard unsaved schedule edits for this zone?")) return false;
    this._selectedEntity = entity;
    const cached = this._others[entity];
    this._schedule = cached?.days ? JSON.parse(JSON.stringify(cached.days)) : null;
    this._isDhw = cached?.days ? cached.isDhw : false;
    this._dirty = false;
    this._fetchSchedule();
    return true;
  }

  connectedCallback() {
    this._startClock();
  }

  disconnectedCallback() {
    this._stopClock();
  }

  _startClock() {
    this._stopClock();
    this._clockTimer = setInterval(() => this._updateNowMarkers(), 60000);
  }

  _stopClock() {
    if (this._clockTimer) {
      clearInterval(this._clockTimer);
      this._clockTimer = null;
    }
  }

  _updateNowMarkers() {
    if (!this.shadowRoot) return;
    const pct = `${getNowPercent().toFixed(2)}%`;
    const label = getNowLabel();
    this.shadowRoot.querySelectorAll(".now-marker").forEach((el) => {
      el.style.left = pct;
      el.title = `Now (${label})`;
    });
  }

  setConfig(config) {
    if (!config.entities || !Array.isArray(config.entities) || config.entities.length === 0) {
      throw new Error("Please define an 'entities' list in evohome-schedule-card.");
    }
    this._config = {
      title: config.title || "Evohome Controller Schedules",
      entities: config.entities.map((e) =>
        typeof e === "string" ? { entity: e, name: null } : e
      ),
    };
    if (!this._config.entities.some((item) => item.entity === this._selectedEntity)) {
      this._selectedEntity = this._config.entities[0].entity;
      this._schedule = null;
      this._dirty = false;
      if (this._hass) this._fetchSchedule();
    }
    this._render();
  }

  set hass(hass) {
    const firstLoad = !this._hass;
    const wasAvailable = this._entityAvailable();
    this._hass = hass;
    if (firstLoad && this._selectedEntity) {
      this._fetchSchedule();
    } else if (wasAvailable !== this._entityAvailable()) {
      this._render();
    }
  }

  getCardSize() {
    return 7;
  }

  _getEntityLabel(item) {
    if (item.name) return item.name;
    const st = this._hass?.states?.[item.entity];
    return st?.attributes?.friendly_name || item.entity;
  }

  _entityAvailable() {
    const state = this._hass?.states?.[this._selectedEntity];
    return Boolean(state && !["unavailable", "unknown"].includes(state.state));
  }

  async _fetchSchedule() {
    if (!this._hass || !this._selectedEntity) return;
    const entity = this._selectedEntity;
    const generation = ++this._fetchGeneration;
    this._loading = true;
    this._statusMsg = "Reading schedule from Evohome controller...";
    this._statusType = "info";
    this._render();

    try {
      const res = await this._hass.callWS({
        type: "call_service",
        domain: "evohome_plus",
        service: "get_schedule",
        service_data: { entity_id: entity },
        return_response: true,
      });
      const data = res?.response;
      scheduleSignature(data?.days, Boolean(data?.is_dhw));
      if (generation !== this._fetchGeneration || entity !== this._selectedEntity) return;
      this._schedule = JSON.parse(JSON.stringify(data.days));
      this._isDhw = Boolean(data.is_dhw);
      this._others[entity] = { days: JSON.parse(JSON.stringify(data.days)), isDhw: this._isDhw };
      this._dirty = false;
      this._statusMsg = "Loaded live schedule from Evohome controller.";
      this._statusType = "ok";
    } catch (err) {
      if (generation !== this._fetchGeneration || entity !== this._selectedEntity) return;
      this._statusMsg = `Failed to read schedule: ${err.message || err}`;
      this._statusType = "error";
    } finally {
      if (generation === this._fetchGeneration && entity === this._selectedEntity) {
        this._loading = false;
        this._render();
        if (this._viewMode === "day") this._fetchOthers();
      }
    }
  }

  async _saveSchedule() {
    if (!this._hass || !this._selectedEntity || !this._schedule) return;
    if (!this._entityAvailable()) {
      this._statusMsg = "Cannot save while the entity is unavailable.";
      this._statusType = "error";
      this._render();
      return;
    }
    const entity = this._selectedEntity;
    const isDhw = this._isDhw;
    const draft = JSON.parse(JSON.stringify(this._schedule));
    let expected;
    try {
      expected = scheduleSignature(draft, isDhw);
      for (const day of DAYS) {
        const times = draft[day].map((slot) => snapTime10m(slot.time));
        if (times.includes(null) || new Set(times).size !== times.length) {
          throw new Error(`${day} has an invalid or duplicate switchpoint time.`);
        }
      }
    } catch (err) {
      this._statusMsg = `Cannot save: ${err.message || err}`;
      this._statusType = "error";
      this._render();
      return;
    }
    this._saving = true;
    this._statusMsg = "Writing schedule to Evohome controller...";
    this._statusType = "info";
    this._render();

    try {
      await this._hass.callWS({
        type: "call_service",
        domain: "evohome_plus",
        service: "set_schedule",
        service_data: {
          entity_id: entity,
          days: draft,
        },
      });
    } catch (err) {
      if (entity === this._selectedEntity) {
        this._statusMsg = `Save failed: ${err.message || err}. The write may have been applied; reload and check before retrying.`;
        this._statusType = "error";
      }
      this._saving = false;
      this._render();
      return;
    }

    try {
      const res = await this._hass.callWS({
        type: "call_service",
        domain: "evohome_plus",
        service: "get_schedule",
        service_data: { entity_id: entity },
        return_response: true,
      });
      if (Boolean(res?.response?.is_dhw) !== isDhw ||
          scheduleSignature(res?.response?.days, isDhw) !== expected) {
        throw new Error("The returned schedule does not match your changes.");
      }
      if (entity !== this._selectedEntity) return;
      this._schedule = JSON.parse(JSON.stringify(res.response.days));
      this._others[entity] = { days: JSON.parse(JSON.stringify(res.response.days)), isDhw };
      this._dirty = false;
      this._statusMsg = "Saved and verified with Evohome.";
      this._statusType = "ok";
    } catch (err) {
      if (entity !== this._selectedEntity) return;
      this._dirty = true;
      this._statusMsg = `Write submitted, but verification failed: ${err.message || err}. Reload and check before retrying.`;
      this._statusType = "error";
    } finally {
      this._saving = false;
      this._render();
    }
  }

  _sortDay(day) {
    if (!this._schedule?.[day]) return;
    this._schedule[day].sort((a, b) => timeToMinutes(a.time) - timeToMinutes(b.time));
  }

  _addSlot() {
    const slots = this._schedule?.[this._selectedDay];
    if (!slots || slots.length >= 6) return;
    const usedTimes = new Set(slots.map((s) => s.time));
    const candidates = ["06:30", "08:30", "12:00", "16:30", "21:00", "22:30", "23:30"];
    const nextTime = candidates.find((c) => !usedTimes.has(c)) || "18:00";
    if (this._isDhw) {
      slots.push({ time: nextTime, state: "On" });
    } else {
      slots.push({ time: nextTime, temp: 20.0 });
    }
    this._sortDay(this._selectedDay);
    this._dirty = true;
    this._render();
  }

  _removeSlot(idx) {
    const slots = this._schedule?.[this._selectedDay];
    if (!slots || slots.length <= 1) return;
    slots.splice(idx, 1);
    this._dirty = true;
    this._render();
  }

  _copyDayTo(targetDays) {
    if (!this._schedule?.[this._selectedDay]) return;
    const src = JSON.stringify(this._schedule[this._selectedDay]);
    targetDays.forEach((d) => {
      if (d !== this._selectedDay) {
        this._schedule[d] = JSON.parse(src);
      }
    });
    this._dirty = true;
    this._statusMsg = `Copied ${this._selectedDay} to ${targetDays.length} day(s). Click 'Save to Evohome' to apply.`;
    this._statusType = "info";
    this._render();
  }

  _entitySchedule(entity) {
    if (entity === this._selectedEntity && this._schedule) return { days: this._schedule, isDhw: this._isDhw };
    return this._others[entity] || null;
  }

  async _fetchOthers() {
    if (!this._hass || !this._config) return;
    const generation = ++this._othersGeneration;
    const pending = this._config.entities
      .map((item) => item.entity)
      .filter((entity) => entity !== this._selectedEntity && !this._others[entity]);
    if (!pending.length) return;
    await Promise.all(pending.map(async (entity) => {
      let result;
      try {
        const res = await this._hass.callWS({
          type: "call_service",
          domain: "evohome_plus",
          service: "get_schedule",
          service_data: { entity_id: entity },
          return_response: true,
        });
        const data = res?.response;
        scheduleSignature(data?.days, Boolean(data?.is_dhw));
        result = { days: data.days, isDhw: Boolean(data.is_dhw) };
      } catch (err) {
        result = { error: err.message || String(err) };
      }
      if (generation === this._othersGeneration) this._others[entity] = result;
    }));
    if (generation === this._othersGeneration) this._render();
  }

  _buildTimelineSegments(dayIndex, days = this._schedule, isDhw = this._isDhw) {
    const dayName = DAYS[dayIndex];
    const slots = days?.[dayName] || [];
    if (!slots.length) return [];

    const prevDayName = DAYS[(dayIndex + 6) % 7];
    const prevSlots = days?.[prevDayName] || slots;
    const carryVal = isDhw
      ? (prevSlots[prevSlots.length - 1]?.state || "Off")
      : (prevSlots[prevSlots.length - 1]?.temp ?? 15.0);

    const points = [];
    if (timeToMinutes(slots[0].time) > 0) {
      points.push({ min: 0, val: carryVal });
    }
    slots.forEach((s) => {
      points.push({
        min: timeToMinutes(s.time),
        val: isDhw ? s.state : s.temp,
        time: s.time,
      });
    });

    return points.map((pt, i) => {
      const nextMin = i + 1 < points.length ? points[i + 1].min : 1440;
      const widthPct = ((nextMin - pt.min) / 1440) * 100;
      return {
        widthPct,
        val: pt.val,
        color: tempToColor(pt.val, isDhw),
        textColor: tempToTextColor(pt.val, isDhw),
        label: isDhw ? pt.val : `${pt.val}°`,
      };
    });
  }

  _render() {
    if (!this.shadowRoot || !this._config) return;

    const daySlots = this._schedule?.[this._selectedDay] || [];
    const busy = this._loading || this._saving;
    const nowPct = `${getNowPercent().toFixed(2)}%`;
    const nowLabel = getNowLabel();

    this.shadowRoot.innerHTML = `
      <style>
        ha-card {
          padding: 16px;
          color: var(--primary-text-color);
        }
        .header {
          margin-bottom: 12px;
        }
        .title {
          font-size: 1.15rem;
          font-weight: 600;
        }
        .toolbar {
          display: flex;
          gap: 8px;
          margin-bottom: 14px;
          flex-wrap: wrap;
        }
        select {
          flex: 1;
          min-width: 180px;
          padding: 8px 10px;
          border-radius: 8px;
          border: 1px solid var(--divider-color, #444);
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          font-size: 0.95rem;
        }
        button {
          padding: 8px 12px;
          border-radius: 8px;
          border: 1px solid var(--divider-color, #444);
          background: var(--secondary-background-color);
          color: var(--primary-text-color);
          cursor: pointer;
          font-size: 0.85rem;
          font-weight: 500;
        }
        button:hover:not(:disabled) {
          filter: brightness(1.12);
        }
        button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        button.primary {
          background: var(--primary-color, #03a9f4);
          color: #fff;
          border: none;
          font-weight: 600;
        }
        button.dirty-pulse {
          background: #ef6c00;
          color: #fff;
          border: none;
        }
        :host {
          --label-w: ${this._viewMode === "day" ? "96px" : "46px"};
        }
        .week-grid {
          display: flex;
          flex-direction: column;
          gap: 5px;
          margin-bottom: 16px;
        }
        .day-row {
          display: grid;
          grid-template-columns: var(--label-w) 1fr;
          align-items: center;
          gap: 8px;
          padding: 3px 6px;
          border-radius: 6px;
          cursor: pointer;
          border: 1px solid transparent;
        }
        .day-row.selected {
          border-color: var(--primary-color, #03a9f4);
          background: var(--secondary-background-color);
        }
        .day-label {
          font-size: 0.82rem;
          font-weight: 600;
        }
        .bar-track {
          position: relative;
          display: flex;
          height: 22px;
          border-radius: 5px;
          overflow: hidden;
          width: 100%;
          background: #263238;
        }
        .bar-seg {
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 0.7rem;
          font-weight: 600;
          color: #fff;
          overflow: hidden;
          white-space: nowrap;
          border-right: 1px solid rgba(0,0,0,0.25);
        }
        .now-marker {
          position: absolute;
          top: 0;
          bottom: 0;
          width: 3px;
          background: #ff1744;
          box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.85), 0 0 6px rgba(255, 23, 68, 0.7);
          transform: translateX(-1.5px);
          pointer-events: none;
          z-index: 2;
        }
        .now-marker::before {
          content: "";
          position: absolute;
          top: 0;
          left: 50%;
          transform: translateX(-50%);
          border-left: 5px solid transparent;
          border-right: 5px solid transparent;
          border-top: 6px solid #ff1744;
          filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.9));
        }
        .time-scale {
          display: flex;
          justify-content: space-between;
          padding-left: calc(var(--label-w) + 14px);
          font-size: 0.7rem;
          opacity: 0.65;
          margin-top: -2px;
          margin-bottom: 10px;
        }
        .day-label {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .bar-note {
          align-items: center;
          justify-content: center;
          font-size: 0.7rem;
          opacity: 0.7;
        }
        .day-picker, .view-toggle {
          display: flex;
          gap: 6px;
          margin-bottom: 10px;
          flex-wrap: wrap;
        }
        .day-chip { padding: 5px 9px; }
        button.active {
          background: var(--primary-color, #03a9f4);
          color: #fff;
          border: none;
        }
        .editor-toggle {
          flex: 1;
          text-align: left;
          background: transparent;
          border: none;
          padding: 4px 0;
        }
        .editor-box {
          background: var(--secondary-background-color);
          border-radius: 10px;
          padding: 12px;
          margin-bottom: 12px;
        }
        .editor-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 10px;
          flex-wrap: wrap;
          gap: 6px;
        }
        .slots-list {
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .slot-row {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        input[type="time"], input[type="number"] {
          padding: 6px 8px;
          border-radius: 6px;
          border: 1px solid var(--divider-color, #444);
          background: var(--card-background-color, #1c1c1c);
          color: var(--primary-text-color);
          font-size: 0.9rem;
        }
        input[type="number"] {
          width: 72px;
        }
        .copy-bar {
          display: flex;
          gap: 6px;
          flex-wrap: wrap;
          margin-top: 12px;
          padding-top: 10px;
          border-top: 1px solid var(--divider-color, #444);
        }
        .footer {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          flex-wrap: wrap;
        }
        .status {
          font-size: 0.82rem;
          opacity: 0.9;
        }
        .status.error { color: #ef5350; font-weight: 600; }
        .status.ok { color: #66bb6a; }
      </style>

      <ha-card>
        <div class="header">
          <div class="title">${this._config.title}</div>
        </div>

        <div class="toolbar">
          <select id="zone-select" ${busy ? "disabled" : ""}>
            ${this._config.entities
              .map(
                (item) => `
              <option value="${item.entity}" ${item.entity === this._selectedEntity ? "selected" : ""}>
                ${this._getEntityLabel(item)}
              </option>`
              )
              .join("")}
          </select>
          <button id="btn-reload" ${busy ? "disabled" : ""}>↻ Reload</button>
        </div>
        <div class="toolbar view-toggle" role="group" aria-label="Schedule view">
          <button id="view-day" class="${this._viewMode === "day" ? "active" : ""}" aria-pressed="${this._viewMode === "day"}">Day across zones</button>
          <button id="view-zone" class="${this._viewMode === "zone" ? "active" : ""}" aria-pressed="${this._viewMode === "zone"}">Week by zone</button>
        </div>

        ${
          this._schedule
            ? `
          ${this._renderBars(nowPct, nowLabel)}
          <div class="time-scale">
            <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
          </div>

          <div class="editor-box">
            <div class="editor-header">
              <button id="btn-toggle-editor" class="editor-toggle" aria-expanded="${this._editorOpen}">
                ${this._editorOpen ? "▾" : "▸"} Edit setpoints: ${this._getEntityLabel(this._config.entities.find((i) => i.entity === this._selectedEntity) || { entity: this._selectedEntity })} · ${this._selectedDay} (${daySlots.length}/6)
              </button>
              ${this._editorOpen ? `<button id="btn-add-slot" ${daySlots.length >= 6 || busy ? "disabled" : ""}>+ Add Switchpoint</button>` : ""}
            </div>

            ${this._editorOpen ? `<div class="slots-list">
              ${daySlots
                .map(
                  (slot, i) => `
                <div class="slot-row">
                  <input type="time" step="600" class="slot-time" data-idx="${i}" value="${slot.time}" aria-label="Switchpoint ${i + 1} time" ${busy ? "disabled" : ""} />
                  ${
                    this._isDhw
                      ? `<select class="slot-dhw" data-idx="${i}" aria-label="Switchpoint ${i + 1} hot water state" ${busy ? "disabled" : ""}>
                          <option value="On" ${slot.state === "On" ? "selected" : ""}>Hot Water ON</option>
                          <option value="Off" ${slot.state === "Off" ? "selected" : ""}>Hot Water OFF</option>
                        </select>`
                      : `<input type="number" min="5" max="35" step="0.5" class="slot-temp" data-idx="${i}" value="${slot.temp}" aria-label="Switchpoint ${i + 1} temperature in Celsius" ${busy ? "disabled" : ""} /> <span>°C</span>`
                  }
                  <button class="btn-del-slot" data-idx="${i}" ${daySlots.length <= 1 || busy ? "disabled" : ""} aria-label="Remove switchpoint ${i + 1}" title="Remove switchpoint">✕</button>
                </div>`
                )
                .join("")}
            </div>

            <div class="copy-bar">
              <button id="copy-weekdays" ${busy ? "disabled" : ""}>Copy to Mon–Fri</button>
              <button id="copy-weekend" ${busy ? "disabled" : ""}>Copy to Sat–Sun</button>
              <button id="copy-all" ${busy ? "disabled" : ""}>Copy to All 7 Days</button>
            </div>` : ""}
          </div>
        `
            : `<div style="padding:16px 0; opacity:0.75;">${this._loading ? "Loading controller schedule..." : "No schedule loaded."}</div>`
        }

        <div class="footer">
          <div class="status ${this._statusType}" role="status" aria-live="polite">${this._statusMsg}</div>
          <button id="btn-save" class="${this._dirty ? "dirty-pulse" : "primary"}" ${busy || !this._schedule || !this._dirty || !this._entityAvailable() ? "disabled" : ""}>
            ${this._saving ? "Saving..." : this._dirty ? "Save Changes to Evohome *" : "Save to Evohome"}
          </button>
        </div>
      </ha-card>
    `;

    this._attachListeners();
  }

  _attachListeners() {
    const root = this.shadowRoot;

    root.querySelector("#zone-select")?.addEventListener("change", (e) => {
      if (!this._selectEntity(e.target.value)) e.target.value = this._selectedEntity;
    });

    root.querySelector("#view-zone")?.addEventListener("click", () => {
      this._viewMode = "zone";
      this._render();
    });
    root.querySelector("#view-day")?.addEventListener("click", () => {
      this._viewMode = "day";
      this._render();
      this._fetchOthers();
    });
    root.querySelector("#btn-toggle-editor")?.addEventListener("click", () => {
      this._editorOpen = !this._editorOpen;
      this._render();
    });
    root.querySelectorAll("[data-pick-day]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._selectedDay = btn.dataset.pickDay;
        this._render();
      });
    });
    root.querySelectorAll(".zone-row").forEach((row) => {
      const select = () => {
        if (this._selectEntity(row.dataset.entity)) this._render();
      };
      row.addEventListener("click", select);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          select();
        }
      });
    });

    root.querySelector("#btn-reload")?.addEventListener("click", () => {
      if (!this._dirty || confirm("Discard unsaved schedule edits and reload?")) {
        this._others = {};
        this._fetchSchedule();
      }
    });
    root.querySelector("#btn-save")?.addEventListener("click", () => this._saveSchedule());
    root.querySelector("#btn-add-slot")?.addEventListener("click", () => this._addSlot());

    root.querySelectorAll(".day-row[data-day]").forEach((row) => {
      const selectDay = () => {
        this._selectedDay = row.dataset.day;
        this._render();
      };
      row.addEventListener("click", selectDay);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          selectDay();
        }
      });
    });

    root.querySelectorAll(".slot-time").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const idx = Number(e.target.dataset.idx);
        const snapped = snapTime10m(e.target.value);
        if (!snapped || this._schedule[this._selectedDay].some(
          (slot, index) => index !== idx && snapTime10m(slot.time) === snapped
        )) {
          this._statusMsg = "Choose a valid time that does not duplicate another switchpoint.";
          this._statusType = "error";
          this._render();
          return;
        }
        this._schedule[this._selectedDay][idx].time = snapped;
        this._sortDay(this._selectedDay);
        this._dirty = true;
        this._render();
      });
    });

    root.querySelectorAll(".slot-temp").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const idx = Number(e.target.dataset.idx);
        let val = parseFloat(e.target.value);
        if (!Number.isFinite(val) || val < 5 || val > 35 || !Number.isInteger(val * 2)) {
          this._statusMsg = "Enter a temperature between 5°C and 35°C in 0.5°C steps.";
          this._statusType = "error";
          this._render();
          return;
        }
        this._schedule[this._selectedDay][idx].temp = val;
        this._dirty = true;
        this._render();
      });
    });

    root.querySelectorAll(".slot-dhw").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const idx = Number(e.target.dataset.idx);
        this._schedule[this._selectedDay][idx].state = e.target.value;
        this._dirty = true;
        this._render();
      });
    });

    root.querySelectorAll(".btn-del-slot").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        const idx = Number(e.currentTarget.dataset.idx);
        this._removeSlot(idx);
      });
    });

    root.querySelector("#copy-weekdays")?.addEventListener("click", () =>
      this._copyDayTo(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"])
    );
    root.querySelector("#copy-weekend")?.addEventListener("click", () =>
      this._copyDayTo(["Saturday", "Sunday"])
    );
    root.querySelector("#copy-all")?.addEventListener("click", () =>
      this._copyDayTo(DAYS)
    );
  }
}

customElements.define("evohome-schedule-card", EvohomeScheduleCard);

window.customCards = window.customCards || [];
window.customCards.push({
  type: "evohome-schedule-card",
  name: "Evohome Native Schedule Card",
  description: "Read and write native 7-day schedules stored on Honeywell Evohome controllers",
  preview: false,
});
}
