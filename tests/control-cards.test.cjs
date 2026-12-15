const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function cardClass(name, globals = {}) {
  const cards = new Map();
  const context = {
    HTMLElement: class { attachShadow() { this.shadowRoot = {}; } },
    customElements: { define: (tag, card) => cards.set(tag, card) },
    window: {},
    setTimeout,
    clearTimeout,
    ...globals,
  };
  const file = path.join(__dirname, "..", "dist", "evohome-plus-cards.js");
  vm.runInNewContext(fs.readFileSync(file, "utf8"), context);
  return cards.get(name);
}

function fakeTimers() {
  let now = 0;
  let nextId = 0;
  const timers = new Map();
  return {
    setTimeout(callback, delay) {
      const id = ++nextId;
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      const end = now + ms;
      while (true) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        now = next[1].at;
        timers.delete(next[0]);
        next[1].callback();
      }
      now = end;
    },
  };
}

function zoneForSetpoint(timers, callService) {
  const Zone = cardClass("evohome-zone-card", timers);
  const card = new Zone();
  card._config = { entity: "climate.living", min: null, max: null, step: 0.5 };
  card._hass = { states: { "climate.living": { state: "heat", attributes: {
    temperature: 20, min_temp: 5, max_temp: 30, preset_mode: "none",
  } } }, callService };
  card._render = () => {};
  return card;
}

test("zone battery indicators follow their own sensor and preserve other faults", () => {
  const card = zoneForSetpoint(fakeTimers(), async () => {});
  const zone = card._hass.states["climate.living"];
  zone.attributes.status = { active_faults: [
    { faultType: "OtherFault" },
    { faultType: "TempZoneActuatorLowBattery" },
  ] };
  let server = card._getServerValues();
  assert.equal(server.lowBattery, true);
  assert.equal(card._getStatusOverlay(server, "none", false).title, "OtherFault");
  card._hass.states["binary_sensor.other"] = {
    state: "off", attributes: {
      evohome_plus_low_battery: true, source_entity_id: "climate.other",
    },
  };
  assert.equal(card._getServerValues().lowBattery, true);
  card._hass.states["binary_sensor.living"] = {
    state: "unknown", attributes: {
      evohome_plus_low_battery: true, source_entity_id: "climate.living",
    },
  };
  assert.equal(card._getServerValues().lowBattery, false);
  card._hass.states["binary_sensor.living"].state = "on";
  server = card._getServerValues();
  assert.equal(server.lowBattery, true);
  zone.attributes.status = { activeFaults: [{ fault_type: "TempZoneSensorLowBattery" }] };
  assert.equal(card._getStatusOverlay(card._getServerValues(), "none", false).icon, "mdi:battery-alert");
  delete card._hass.states["binary_sensor.living"];
  assert.equal(card._getServerValues().lowBattery, true);
});

test("zone card rerenders when only its battery sensor changes", () => {
  const card = zoneForSetpoint(fakeTimers(), async () => {});
  const attrs = { evohome_plus_low_battery: true, source_entity_id: "climate.living" };
  card._hass.states["binary_sensor.living"] = { state: "off", attributes: attrs };
  let renders = 0;
  card._render = () => { renders++; };
  card.hass = { ...card._hass, states: {
    ...card._hass.states, "binary_sensor.living": { state: "on", attributes: attrs },
  } };
  assert.equal(renders, 1);
  assert.equal(card._getServerValues().lowBattery, true);
});

test("zone card distinguishes possible optimum start and stop by scheduled temperatures", () => {
  const card = zoneForSetpoint(fakeTimers(), async () => {});
  const zone = card._hass.states["climate.living"];
  zone.attributes.status = { setpoints: { this_sp_temp: 18, next_sp_temp: 20 } };
  let server = card._getServerValues();
  let overlay = card._getStatusOverlay(server, "none", false);
  assert.equal(overlay.icon, "mdi:trending-up");
  assert.equal(overlay.bg, "#ff6f00");
  assert.match(overlay.title, /Possible Optimum Start/);

  zone.attributes.temperature = 16;
  zone.attributes.status.setpoints = { this_sp_temp: 20, next_sp_temp: 16 };
  server = card._getServerValues();
  overlay = card._getStatusOverlay(server, "none", false);
  assert.equal(overlay.icon, "mdi:trending-down");
  assert.equal(overlay.bg, "#43a047");
  assert.match(overlay.title, /Possible Optimum Stop/);

  zone.attributes.temperature = 20;
  assert.equal(card._getStatusOverlay(card._getServerValues(), "none", false), null);
  zone.attributes.temperature = 16;
  zone.attributes.status.setpoints.this_sp_temp = 16;
  assert.equal(card._getStatusOverlay(card._getServerValues(), "none", false), null);
  zone.attributes.status.setpoints.this_sp_temp = "invalid";
  assert.equal(card._getStatusOverlay(card._getServerValues(), "none", false), null);
  zone.attributes.status.setpoints.this_sp_temp = 20;
  assert.equal(card._getStatusOverlay(card._getServerValues(), "temporary", false).icon, "mdi:hand-pointing-up");
});

test("zone setpoint clicks debounce and retain optimistic values during state updates", async () => {
  const timers = fakeTimers();
  const calls = [];
  const card = zoneForSetpoint(timers, async (_domain, _service, data) => calls.push(data.temperature));
  card._setSetpoint(20.5);
  timers.advance(1500);
  card._setSetpoint(21);
  card._syncOptimisticWithState();
  assert.equal(card._optimistic.targetTemp, 21);
  timers.advance(1999);
  await Promise.resolve();
  assert.deepEqual(calls, []);
  timers.advance(1);
  await card._actionQueue;
  assert.deepEqual(calls, [21]);
});

test("zone override actions cancel or apply pending setpoints in order", async () => {
  const timers = fakeTimers();
  const calls = [];
  const card = zoneForSetpoint(timers, async (domain, service, data) =>
    calls.push([domain, service, data.temperature ?? data.setpoint ?? data.preset_mode]));
  card._setSetpoint(21);
  card._setPreset("none");
  await card._actionQueue;
  timers.advance(2000);
  assert.deepEqual(calls, [["climate", "set_preset_mode", "none"]]);
  assert.equal(card._optimistic.targetTemp, 20);

  card._setSetpoint(22);
  card._setOff();
  await card._actionQueue;
  timers.advance(2000);
  assert.deepEqual(calls[1], ["evohome", "set_zone_override", 5]);
  assert.equal(calls.length, 2);

  card._setSetpoint(23);
  card._setPreset("permanent");
  await card._actionQueue;
  assert.deepEqual(calls.slice(2), [
    ["climate", "set_temperature", 23], ["climate", "set_preset_mode", "permanent"],
  ]);
});

test("setpoint requests are ordered and failures restore reported state", async () => {
  const timers = fakeTimers();
  const calls = [];
  let release;
  const card = zoneForSetpoint(timers, (_domain, _service, data) => {
    calls.push(data.temperature);
    if (calls.length === 1) return new Promise((resolve) => { release = resolve; });
    throw new Error("offline");
  });
  card._setSetpoint(21);
  timers.advance(2000);
  await Promise.resolve();
  card._setSetpoint(22);
  timers.advance(2000);
  assert.deepEqual(calls, [21]);
  release();
  await assert.rejects(card._actionQueue, /offline/);
  await Promise.resolve();
  assert.deepEqual(calls, [21, 22]);
  assert.equal(card._optimistic, null);
  assert.match(card._toast, /failed/);
});

test("clearing an override skips a setpoint still queued behind an earlier request", async () => {
  const timers = fakeTimers();
  const calls = [];
  let release;
  const card = zoneForSetpoint(timers, (_domain, service, data) => {
    calls.push([service, data.temperature ?? data.preset_mode]);
    if (calls.length === 1) return new Promise((resolve) => { release = resolve; });
  });
  card._setSetpoint(21);
  timers.advance(2000);
  await Promise.resolve();
  card._setSetpoint(22);
  timers.advance(2000);
  timers.advance(16000);
  card._syncOptimisticWithState();
  assert.equal(card._optimistic.targetTemp, 22);
  card._setPreset("none");
  release();
  await card._actionQueue;
  assert.deepEqual(calls, [["set_temperature", 21], ["set_preset_mode", "none"]]);
});

test("typed setpoints validate limits and half-degree increments", () => {
  const timers = fakeTimers();
  const card = zoneForSetpoint(timers, async () => {});
  for (const value of ["", "abc", "4.5", "30.5", "20.1"]) {
    card._editingSetpoint = true;
    assert.equal(card._finishSetpointEdit({ value }), null);
    assert.match(card._toast, /Enter a temperature/);
    assert.equal(card._pendingSetpoint, null);
  }
  card._finishSetpointEdit({ value: "20" });
  assert.equal(card._pendingSetpoint, null);
  card._finishSetpointEdit({ value: "21.5" });
  assert.equal(card._pendingSetpoint, 21.5);
});

test("target editing supports Enter, Escape and blur without committing a stale field", () => {
  const timers = fakeTimers();
  const makeElement = () => ({
    listeners: {},
    addEventListener(name, fn) { this.listeners[name] = fn; },
    setAttribute() {},
    focus() {},
    select() {},
    replaceWith(input) { this.input = input; },
  });
  const Zone = cardClass("evohome-zone-card", {
    ...timers,
    document: { createElement: makeElement },
  });
  const card = new Zone();
  card._config = { entity: "climate.living", min: null, max: null, step: 0.5 };
  card._hass = { states: { "climate.living": { state: "heat", attributes: {
    temperature: 20, min_temp: 5, max_temp: 30,
  } } }, callService: async () => {} };
  card._render = () => {};
  const button = makeElement();
  card.shadowRoot = {
    querySelector: (selector) => selector === "#btn-target" ? button : null,
    querySelectorAll: () => [],
  };
  card._attachListeners(20);
  const open = () => {
    button.listeners.click({ currentTarget: button });
    return button.input;
  };
  const first = open();
  first.value = "21";
  first.listeners.blur();
  first.listeners.keydown({ key: "Escape", preventDefault() {} });
  const second = open();
  second.value = "22";
  timers.advance(0);
  assert.equal(card._editingSetpoint, second);
  assert.equal(card._pendingSetpoint, null);
  second.listeners.keydown({ key: "Enter", preventDefault() {} });
  assert.equal(card._pendingSetpoint, 22);
  const third = open();
  third.value = "23";
  third.listeners.blur();
  timers.advance(0);
  assert.equal(card._pendingSetpoint, 23);
});

test("zone heat icon follows the original temperature comparison and demand override", () => {
  const Zone = cardClass("evohome-zone-card");
  const card = new Zone();
  card._config = { entity: "climate.living", demandEntity: null, icon: "mdi:radiator" };
  card._hass = { states: { "climate.living": {
    state: "heat",
    attributes: { current_temperature: 19, temperature: 20, hvac_action: "idle" },
  } } };
  assert.equal(card._getServerValues().isCallingHeat, true);
  card.shadowRoot = { querySelector: () => null, querySelectorAll: () => [] };
  card._render();
  assert.match(card.shadowRoot.innerHTML, /title="Calling for heat"><ha-icon icon="mdi:fire"/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /Heating demand estimated/);

  const zone = card._hass.states["climate.living"];
  zone.attributes.current_temperature = 20;
  assert.equal(card._getServerValues().isCallingHeat, false);
  zone.attributes.hvac_action = "heating";
  assert.equal(card._getServerValues().isCallingHeat, true);
  zone.attributes.hvac_action = "idle";
  zone.attributes.current_temperature = 19;
  zone.state = "off";
  assert.equal(card._getServerValues().isCallingHeat, false);
  zone.state = "heat";
  card._config.demandEntity = "sensor.demand";
  card._hass.states["sensor.demand"] = { state: "off" };
  assert.equal(card._getServerValues().isCallingHeat, false);
  card._hass.states["sensor.demand"].state = "on";
  assert.equal(card._getServerValues().isCallingHeat, true);
});

test("zone heat history uses the same temperature comparison", async () => {
  const Zone = cardClass("evohome-zone-card");
  const card = new Zone();
  card._config = { entity: "climate.living", demandEntity: null };
  card._render = () => {};
  card._hass = { callWS: async () => ({ "climate.living": [
    { lu: 1, s: "heat", a: { current_temperature: 19, temperature: 20, hvac_action: "idle" } },
    { lu: 2, s: "heat", a: { current_temperature: 20, temperature: 20, hvac_action: "idle" } },
    { lu: 3, s: "off", a: { current_temperature: 19, temperature: 20 } },
  ] }) };
  await card._ensureHistory(24);
  assert.deepEqual(Array.from(card._historyCache["24"].points, (point) => point.calling), [true, false, false]);
});

test("an off zone shows its actual target while retaining the Off indicator", () => {
  const Zone = cardClass("evohome-zone-card");
  const card = new Zone();
  card._config = { entity: "climate.living", min: null, demandEntity: null, icon: "mdi:radiator" };
  card._hass = { states: {
    "climate.living": { state: "heat", attributes: {
      temperature: 10, current_temperature: 15, min_temp: 5, max_temp: 35, preset_mode: "permanent",
    } },
    "sensor.setting": { state: "10", attributes: { evohome_plus_setting: "off_temperature" } },
  } };
  card.shadowRoot = { querySelector: () => null, querySelectorAll: () => [] };
  card._render();
  assert.match(card.shadowRoot.innerHTML, /aria-label="Current 15\.0°C, target 10\.0°C">15\.0°C → 10\.0°C/);
  assert.match(card.shadowRoot.innerHTML, /target-pill is-off"[^>]*>OFF/);
});

test("zone temperatures use an arrow for current and optimistic target values", () => {
  const Zone = cardClass("evohome-zone-card");
  const card = new Zone();
  card._config = { entity: "climate.living", min: null, demandEntity: null, icon: "mdi:radiator" };
  const zone = { state: "heat", attributes: { current_temperature: 19, temperature: 20 } };
  card._hass = { states: { "climate.living": zone } };
  card.shadowRoot = { querySelector: () => null, querySelectorAll: () => [] };
  card._render();
  assert.match(card.shadowRoot.innerHTML, /aria-label="Current 19\.0°C, target 20\.0°C">19\.0°C → 20\.0°C/);

  card._optimistic = { targetTemp: 21 };
  card._render();
  assert.match(card.shadowRoot.innerHTML, /aria-label="Current 19\.0°C, target 21\.0°C">19\.0°C → 21\.0°C/);

  card._optimistic = null;
  zone.attributes.current_temperature = null;
  zone.attributes.temperature = null;
  card._render();
  assert.match(card.shadowRoot.innerHTML, /aria-label="Current --°C, target --°C">--°C → --°C/);
});

test("clear remains available until Home Assistant reports the override is cleared", () => {
  const Zone = cardClass("evohome-zone-card");
  const card = new Zone();
  card._config = { entity: "climate.living", min: null, demandEntity: null, icon: "mdi:radiator" };
  const zone = { state: "heat", attributes: {
    temperature: 10, current_temperature: 15, min_temp: 5, max_temp: 35, preset_mode: "permanent",
  } };
  card._hass = { states: { "climate.living": zone } };
  card.shadowRoot = { querySelector: () => null, querySelectorAll: () => [] };
  card._optimistic = { targetTemp: 10, presetMode: "none" };
  for (const [mode, label] of [["permanent", "Permanent Hold"], ["temporary", "Temporary Override"]]) {
    zone.attributes.preset_mode = mode;
    card._render();
    assert.match(card.shadowRoot.innerHTML, /id="btn-clear"/);
    assert.match(card.shadowRoot.innerHTML, new RegExp(label));
  }

  zone.attributes.preset_mode = "none";
  card._render();
  assert.doesNotMatch(card.shadowRoot.innerHTML, /id="btn-clear"/);
});

test("zone Off uses the shared setting, retaining legacy min and rejecting invalid temperatures", () => {
  const Zone = cardClass("evohome-zone-card");
  const card = new Zone();
  card._config = { entity: "climate.living", min: null, demandEntity: null };
  card._hass = { states: {
    "climate.living": { state: "heat", attributes: { temperature: 18, min_temp: 5, max_temp: 30 } },
    "sensor.renamed": { state: "10", attributes: { evohome_plus_setting: "off_temperature" } },
  } };
  const calls = [];
  card._applyOptimistic = (patch) => calls.push([patch.targetTemp, patch.presetMode]);
  card._render = () => {};
  card._setOff();
  assert.deepEqual(calls, [[10, "permanent"]]);
  card._config.min = 7;
  card._setOff();
  assert.deepEqual(calls[1], [7, "permanent"]);
  card._config.min = null;
  card._hass.states["sensor.renamed"].state = "unavailable";
  card._setOff();
  assert.equal(calls.length, 2);
  assert.match(card._toast, /unavailable/);
  card._hass.states["sensor.renamed"].state = "32";
  card._setOff();
  assert.equal(calls.length, 2);
  card._hass.states["sensor.renamed"].state = "10.1";
  card._setOff();
  assert.equal(calls.length, 2);
  card._hass.states["sensor.renamed"].state = "10.5";
  card._setOff();
  assert.equal(calls.length, 2);
  delete card._hass.states["sensor.renamed"];
  card._hass.entities = { "sensor.renamed": { platform: "evohome_plus" } };
  card._setOff();
  assert.equal(calls.length, 2);
  delete card._hass.entities;
  card._setOff();
  assert.deepEqual(calls[2], [5, "permanent"]);
});

test("zone Off sends its setpoint and permanent override in one action", async () => {
  const Zone = cardClass("evohome-zone-card");
  const card = new Zone();
  card._config = { entity: "climate.living", min: null, demandEntity: null };
  card._hass = { states: {
    "climate.living": { state: "heat", attributes: {
      temperature: 19, min_temp: 5, max_temp: 35, preset_mode: "temporary",
    } },
    "sensor.setting": { state: "10", attributes: { evohome_plus_setting: "off_temperature" } },
  } };
  const calls = [];
  card._hass.callService = async (domain, service, data) => {
    calls.push({ domain, service, data: { ...data } });
  };
  let action;
  card._applyOptimistic = (_patch, run) => { action = run(); };
  card._setOff();
  await action;
  assert.deepEqual(calls, [{
    domain: "evohome",
    service: "set_zone_override",
    data: { entity_id: "climate.living", setpoint: 10 },
  }]);
});

test("multi-zone cards retain separate child instances, settings and updates", () => {
  const cards = new Map();
  const context = {
    HTMLElement: class {
      attachShadow() { this.shadowRoot = { replaceChildren: (...items) => { this.items = items; } }; }
    },
    customElements: { define: (tag, card) => cards.set(tag, card) },
    document: { createElement: (tag) => {
      if (tag === "evohome-zone-card") {
        return {
          setConfig(config) { this.config = config; },
          getCardSize() { return 2; },
        };
      }
      return { style: {} };
    } },
    window: {},
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "dist", "evohome-plus-cards.js"), "utf8"), context);
  const card = new (cards.get("evohome-zone-card"))();
  const config = { entity: "climate.one", name: "One", min: 8, entities: ["climate.one", "climate.two"] };
  card.setConfig(config);
  const first = card._zoneChildren.get("climate.one");
  const second = card._zoneChildren.get("climate.two");
  assert.equal(first.config.name, "One");
  assert.equal(second.config.name, null);
  assert.equal(second.config.min, 8);
  card.hass = { states: {} };
  assert.equal(first.hass, second.hass);
  card.setConfig({ ...config, entities: ["climate.two", "climate.one"] });
  assert.equal(card._zoneChildren.get("climate.one"), first);
  assert.equal(card._zoneChildren.get("climate.two"), second);
  assert.equal(card.getCardSize(), 4);
});

test("hot-water mode card shows independently selectable battery and communication warnings", () => {
  const Mode = cardClass("evohome-mode-card");
  const card = new Mode();
  const buttons = Object.fromEntries(["battery", "communication"].map((fault) => [fault, {
    dataset: { fault },
    addEventListener(_name, listener) { this.click = listener; },
  }]));
  card.shadowRoot = {
    innerHTML: "",
    querySelectorAll(selector) {
      if (selector !== ".fault-warning") return [];
      return Object.values(buttons).filter((button) =>
        this.innerHTML.includes(`data-fault="${button.dataset.fault}"`));
    },
    querySelector: () => null,
  };
  card.setConfig({ entity: "water_heater.hot" });
  const hot = { state: "auto", attributes: { status: {
    dhw_id: "1",
    active_faults: [{ fault_type: "dhw_sensor_low_battery" }],
  } } };
  card.hass = { states: { "water_heater.hot": hot } };
  assert.match(card.shadowRoot.innerHTML, /data-fault="battery"/);
  assert.match(card.shadowRoot.innerHTML, /mdi:battery-alert/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /data-fault="communication"/);
  buttons.battery.click();
  assert.match(card.shadowRoot.innerHTML, /class="fault-detail">Low battery in hot water/);

  hot.attributes.status = { dhw_id: "1", activeFaults: [
    { faultType: "DhwSensorLowBattery" },
    { faultType: "DhwSensorCommunicationLost" },
    { faultType: "SomeOtherFault" },
  ] };
  card.hass = { states: { "water_heater.hot": hot } };
  assert.match(card.shadowRoot.innerHTML, /data-fault="battery"/);
  assert.match(card.shadowRoot.innerHTML, /data-fault="communication"/);
  buttons.communication.click();
  assert.match(card.shadowRoot.innerHTML, /class="fault-detail">Hot water communication fault/);
  hot.attributes.status.activeFaults = [{ faultType: "DhwSensorLowBattery" }];
  card.hass = { states: { "water_heater.hot": hot } };
  assert.doesNotMatch(card.shadowRoot.innerHTML, /data-fault="communication"/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /class="fault-detail">/);
  hot.attributes.status.activeFaults = [];
  card.hass = { states: { "water_heater.hot": hot } };
  assert.doesNotMatch(card.shadowRoot.innerHTML, /data-fault="battery"/);

  hot.attributes.status.activeFaults = [{ faultType: "DhwSensorCommunicationLost" }];
  hot.state = "unavailable";
  card.hass = { states: { "water_heater.hot": hot } };
  assert.match(card.shadowRoot.innerHTML, /Evohome entity unavailable/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /data-fault="communication"/);
});

test("controller mode card does not display hot-water warnings", () => {
  const Mode = cardClass("evohome-mode-card");
  const card = new Mode();
  card.shadowRoot = { querySelectorAll: () => [], querySelector: () => null };
  card.setConfig({ entity: "climate.controller" });
  card.hass = { states: { "climate.controller": { state: "heat", attributes: { status: {
    activeFaults: [{ faultType: "SensorLowBattery" }, { faultType: "CommunicationLost" }],
  } } } } };
  assert.doesNotMatch(card.shadowRoot.innerHTML, /data-fault="battery"/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /data-fault="communication"/);
});

test("timed hot-water failure does not fall back to an untimed override", async () => {
  const Mode = cardClass("evohome-mode-card");
  const card = new Mode();
  const calls = [];
  card._config = { entity: "water_heater.hot", systemServiceDomain: "evohome", usePresetFallback: false };
  card._hass = { callService: async (...args) => { calls.push(args); throw new Error("offline"); } };
  let action;
  card._applyOptimisticMode = (_mode, _suffix, run) => { action = run(); };
  card._triggerDhwMode("on", 2);
  await assert.rejects(action, /offline/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], "set_dhw_override");
});

test("hot-water Off requests a permanent override with or without preset fallback", async () => {
  const Mode = cardClass("evohome-mode-card");
  for (const usePresetFallback of [false, true]) {
    const card = new Mode();
    const calls = [];
    card._config = { entity: "water_heater.hot", systemServiceDomain: "evohome", usePresetFallback };
    card._hass = { callService: async (domain, service, data) => {
      calls.push({ domain, service, data: { ...data } });
    } };
    let action;
    card._applyOptimisticMode = (_mode, _suffix, run) => { action = run(); };
    card._triggerDhwMode("off");
    await action;
    assert.deepEqual(calls, [{
      domain: "water_heater",
      service: "set_away_mode",
      data: { entity_id: "water_heater.hot", away_mode: true },
    }]);
  }
});

test("hot-water Auto and Boost retain their existing actions", async () => {
  const Mode = cardClass("evohome-mode-card");
  const card = new Mode();
  const calls = [];
  card._config = { entity: "water_heater.hot", systemServiceDomain: "evohome", usePresetFallback: false };
  card._hass = { callService: async (domain, service, data, target) => {
    calls.push({ domain, service, data: JSON.parse(JSON.stringify(data)), target: target ? { ...target } : null });
  } };
  let action;
  card._applyOptimisticMode = (_mode, _suffix, run) => { action = run(); };
  card._triggerDhwMode("auto");
  await action;
  card._triggerDhwMode("on", 2);
  await action;
  assert.deepEqual(calls, [
    { domain: "water_heater", service: "set_operation_mode", data: {
      entity_id: "water_heater.hot", operation_mode: "auto",
    }, target: null },
    { domain: "evohome", service: "set_dhw_override", data: {
      state: "on", duration: { hours: 2 },
    }, target: { entity_id: "water_heater.hot" } },
  ]);
});
