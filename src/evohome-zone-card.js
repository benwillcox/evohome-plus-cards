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