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

test("zone heating indication respects an explicit idle HVAC action", () => {
  const Zone = cardClass("evohome-zone-card");
  const card = new Zone();
  card._config = { entity: "climate.living", demandEntity: null };
  card._hass = { states: { "climate.living": {
    state: "heat",
    attributes: { current_temperature: 19, temperature: 20, hvac_action: "idle" },
  } } };
  assert.equal(card._getServerValues().isCallingHeat, false);
  delete card._hass.states["climate.living"].attributes.hvac_action;
  assert.equal(card._getServerValues().estimatedHeat, true);
  assert.equal(card._getServerValues().isCallingHeat, true);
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
  assert.match(card.shadowRoot.innerHTML, /Now 15\.0°C · Target 10\.0°C/);
  assert.match(card.shadowRoot.innerHTML, /target-pill is-off">OFF/);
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
  card._setSetpoint = (...args) => calls.push(args);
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
