const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("the distributed module registers all cards and their editor", () => {
  const elements = new Map();
  const context = {
    HTMLElement: class {},
    customElements: { define: (name, element) => {
      assert.equal(elements.has(name), false, `duplicate registration: ${name}`);
      elements.set(name, element);
    } },
    window: {},
  };
  const bundle = path.join(__dirname, "..", "dist", "evohome-plus-cards.js");
  vm.runInNewContext(fs.readFileSync(bundle, "utf8"), context);
  for (const name of ["evohome-plus-card-editor", "evohome-mode-card", "evohome-zone-card", "evohome-schedule-card"]) {
    assert.ok(elements.has(name), `${name} was not registered`);
  }
  assert.equal(context.window.customCards.length, 3);
  assert.equal(context.window.customCards.find((card) => card.type === "evohome-mode-card").preview, true);
  assert.equal(context.window.customCards.find((card) => card.type === "evohome-zone-card").preview, true);
  assert.equal(context.window.customCards.find((card) => card.type === "evohome-schedule-card").preview, false);
});

function editorClass() {
  class Element {
    constructor(tag) {
      this.tag = tag; this.children = []; this.listeners = {}; this.style = {};
      this.classList = { add() {}, remove() {} };
    }
    attachShadow() { this.shadowRoot = new Element("shadow"); }
    append(...children) { this.children.push(...children); }
    replaceChildren() { this.children = []; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    setAttribute(name, value) { this[name] = value; }
    setPointerCapture() {}
    getBoundingClientRect() { return this.rect; }
    dispatchEvent(event) { this.event = event; }
  }
  const elements = new Map();
  const context = {
    HTMLElement: Element,
    document: { createElement: (tag) => new Element(tag) },
    customElements: {
      define: (name, element) => elements.set(name, element),
      get: (name) => elements.get(name),
    },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    window: {},
  };
  const bundle = path.join(__dirname, "..", "dist", "evohome-plus-cards.js");
  vm.runInNewContext(fs.readFileSync(bundle, "utf8"), context);
  return elements;
}

test("the mode editor hides preset fallback and preserves existing settings", () => {
  const Editor = editorClass().get("evohome-plus-card-editor");
  const editor = new Editor();
  editor.cardType = "mode";
  editor.setConfig({ entity: "climate.home", use_preset_fallback: true });

  const labels = editor.shadowRoot.children.filter((child) => child.tag === "label");
  assert.equal(labels.some((label) => label.children[0].textContent === "Use climate preset fallback"), false);
  const displayName = labels.find((label) => label.children[0].textContent === "Display name").children[1];
  displayName.value = "Heating";
  displayName.listeners.change();
  assert.equal(editor.event.detail.config.use_preset_fallback, true);
  assert.equal(editor.event.detail.config.title, "Heating");
});

test("the mode editor hides the icon field and preserves existing icons", () => {
  const Editor = editorClass().get("evohome-plus-card-editor");
  const editor = new Editor();
  editor.cardType = "mode";
  editor.setConfig({ entity: "climate.home", icon: "mdi:home" });
  const labels = editor.shadowRoot.children.filter((child) => child.tag === "label");
  assert.equal(labels.some((label) => label.children[0].textContent.startsWith("Icon")), false);
  const displayName = labels.find((label) => label.children[0].textContent === "Display name").children[1];
  displayName.value = "Heating";
  displayName.listeners.change();
  assert.equal(editor.event.detail.config.icon, "mdi:home");
});

test("the mode editor only offers recognised controllers and hot water, retaining existing selections", () => {
  const Editor = editorClass().get("evohome-plus-card-editor");
  const editor = new Editor();
  editor.cardType = "mode";
  editor.setConfig({ entity: "climate.saved" });
  const states = {
    "climate.house": { attributes: { status: { system_id: "1" } } },
    "climate.barn": { attributes: { status: { system_id: "2" } } },
    "climate.zone": { attributes: { status: { zone_id: "3" } } },
    "climate.other": { attributes: { preset_modes: ["eco", "away"] } },
    "water_heater.evo": { attributes: { status: { dhw_id: "4" } } },
    "water_heater.other": { attributes: {} },
  };
  editor.hass = { states };
  const options = () => editor.shadowRoot.children.find((child) =>
    child.tag === "label" && child.children[0].textContent === "System or hot water entity"
  ).children[1].children.map((option) => option.value);
  assert.deepEqual(options(), ["", "climate.saved", "climate.barn", "climate.house", "water_heater.evo"]);

  states["climate.house"] = { attributes: {} };
  editor.hass = { states };
  assert.deepEqual(options(), ["", "climate.saved", "climate.barn", "water_heater.evo"]);
});

test("mode and zone previews choose available Evohome entities", () => {
  const classes = editorClass();
  const Mode = classes.get("evohome-mode-card");
  const Zone = classes.get("evohome-zone-card");
  const hass = { states: {
    "climate.offline": { state: "unavailable", attributes: { status: { system_id: "1" } } },
    "climate.controller": { state: "heat", attributes: { status: { system_id: "2" } } },
    "climate.zone": { state: "heat", attributes: { status: { zone_id: "3" } } },
    "climate.other": { state: "heat", attributes: {} },
    "water_heater.hot": { state: "auto", attributes: { status: { dhw_id: "4" } } },
  } };
  assert.equal(Mode.getStubConfig(hass, ["climate.offline", "climate.zone"], ["climate.controller"]).entity, "climate.controller");
  assert.equal(Zone.getStubConfig(hass, ["climate.offline", "climate.controller"], ["climate.zone"]).entity, "climate.zone");
  assert.equal(Mode.getStubConfig({ states: { "water_heater.hot": hass.states["water_heater.hot"] } }).entity, "water_heater.hot");
  assert.equal(Mode.getStubConfig().entity, "");
  assert.equal(Zone.getStubConfig().entity, "");
});

test("new schedule cards select recognised zones and hot water across systems", () => {
  const Schedule = editorClass().get("evohome-schedule-card");
  const hass = { states: {
    "climate.house": { attributes: { status: { system_id: "1" } } },
    "climate.zone": { attributes: { status: { zone_id: "2" } } },
    "climate.barn_zone": { attributes: { status: { zone_id: "3" } } },
    "water_heater.hot": { attributes: { status: { dhw_id: "4" } } },
    "climate.other": { attributes: {} },
    "water_heater.other": { attributes: {} },
  } };
  assert.deepEqual(Array.from(Schedule.getStubConfig(hass).entities), [
    "climate.barn_zone", "climate.zone", "water_heater.hot",
  ]);
  assert.deepEqual(Array.from(Schedule.getStubConfig().entities), []);
});

test("schedule editor filters entities and permits removal of old unrecognised selections", () => {
  const Editor = editorClass().get("evohome-plus-card-editor");
  const editor = new Editor();
  editor.cardType = "schedule";
  editor.setConfig({ entities: ["climate.house", { entity: "climate.zone", name: "Kitchen" }] });
  const states = {
    "climate.house": { attributes: { status: { system_id: "1" } } },
    "climate.other_controller": { attributes: { status: { system_id: "2" } } },
    "climate.zone": { attributes: { status: { zone_id: "3" } } },
    "water_heater.hot": { attributes: { status: { dhw_id: "4" } } },
    "climate.other": { attributes: {} },
  };
  editor.hass = { states };
  const labels = () => editor.shadowRoot.children.find((child) => child.tag === "fieldset")
    .children.filter((child) => child.tag === "label");
  assert.deepEqual(labels().map((label) => label.children[1].textContent), [
    "climate.house (not recognised; uncheck to remove)", "climate.zone", "water_heater.hot",
  ]);
  assert.deepEqual(labels().map((label) => label.children[0].checked), [true, true, false]);
  labels()[0].children[0].checked = false;
  labels()[0].children[0].listeners.change();
  assert.equal(editor.event.detail.config.entities[0].name, "Kitchen");
  assert.deepEqual(labels().map((label) => label.children[1].textContent), ["climate.zone", "water_heater.hot"]);

  states["climate.other"] = { attributes: { status: { zone_id: "5" } } };
  editor.hass = { states };
  assert.deepEqual(labels().map((label) => label.children[1].textContent), [
    "climate.other", "climate.zone", "water_heater.hot",
  ]);
});

test("zone editor selects only zones and preserves legacy settings when adding and removing", () => {
  const Editor = editorClass().get("evohome-plus-card-editor");
  const editor = new Editor();
  editor.cardType = "zone";
  editor.setConfig({ entity: "climate.saved", name: "Saved", icon: "mdi:home", min: 8, demand_entity: "sensor.demand", step: 1, max: 30 });
  editor.hass = { states: {
    "climate.house": { attributes: { status: { system_id: "1" } } },
    "climate.zone": { attributes: { status: { zone_id: "2" } } },
    "water_heater.hot": { attributes: { status: { dhw_id: "3" } } },
  } };
  const fieldset = () => editor.shadowRoot.children.find((child) => child.tag === "fieldset");
  const rows = () => fieldset().children[1].children;
  assert.equal(rows()[0].children[1].textContent, "climate.saved (not recognised)");
  assert.deepEqual(fieldset().children[2].children.map((option) => option.value), ["", "climate.zone"]);
  assert.deepEqual(editor.shadowRoot.children.filter((child) => child.tag === "label")
    .map((label) => label.children[0].textContent), []);
  fieldset().children[2].value = "climate.zone";
  fieldset().children[2].listeners.change();
  assert.deepEqual(Array.from(editor.event.detail.config.entities), ["climate.saved", "climate.zone"]);
  assert.equal(editor.event.detail.config.min, 8);
  assert.equal(editor.event.detail.config.demand_entity, "sensor.demand");
  assert.equal(editor.event.detail.config.name, "Saved");
  assert.equal(editor.event.detail.config.icon, "mdi:home");
  rows()[0].children[4].listeners.click();
  assert.deepEqual(Array.from(editor.event.detail.config.entities), ["climate.zone"]);
});

test("zone editor drag and keyboard buttons preserve entity objects and order", () => {
  const Editor = editorClass().get("evohome-plus-card-editor");
  const editor = new Editor();
  editor.cardType = "zone";
  editor.setConfig({ entities: ["climate.a", { entity: "climate.b", name: "B" }, "climate.c"] });
  editor.hass = { states: Object.fromEntries(["a", "b", "c"].map((id) =>
    [`climate.${id}`, { attributes: { status: { zone_id: id } } }]
  )) };
  const rows = () => editor.shadowRoot.children.find((child) => child.tag === "fieldset").children[1].children;
  rows().forEach((row, i) => { row.rect = { top: i * 40, height: 40 }; });
  const handle = rows()[0].children[0];
  handle.listeners.pointerdown({ button: 0, clientY: 10, pointerId: 1 });
  handle.listeners.pointermove({ clientY: 120 });
  handle.listeners.pointerup({ clientY: 120 });
  assert.deepEqual(Array.from(editor.event.detail.config.entities, (item) => typeof item === "string" ? item : item.entity),
    ["climate.b", "climate.c", "climate.a"]);
  assert.equal(editor.event.detail.config.entities[0].name, "B");
  rows()[2].children[2].listeners.click();
  assert.deepEqual(Array.from(editor.event.detail.config.entities, (item) => typeof item === "string" ? item : item.entity),
    ["climate.b", "climate.a", "climate.c"]);
});
