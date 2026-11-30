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
