const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function cardClass(name) {
  const cards = new Map();
  const context = {
    HTMLElement: class { attachShadow() { this.shadowRoot = {}; } },
    customElements: { define: (tag, card) => cards.set(tag, card) },
    window: {},
  };
  const file = path.join(__dirname, "..", "dist", "evohome-plus-cards.js");
  vm.runInNewContext(fs.readFileSync(file, "utf8"), context);
  return cards.get(name);
}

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
  assert.match(card.shadowRoot.innerHTML, /target-pill is-off">OFF/);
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
