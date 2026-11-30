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
});

function editorClass() {
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; }
    attachShadow() { this.shadowRoot = new Element("shadow"); }
    append(...children) { this.children.push(...children); }
    replaceChildren() { this.children = []; }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    dispatchEvent(event) { this.event = event; }
  }
  const elements = new Map();
  const context = {
    HTMLElement: Element,
    document: { createElement: (tag) => new Element(tag) },
    customElements: { define: (name, element) => elements.set(name, element) },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    window: {},
  };
  const bundle = path.join(__dirname, "..", "dist", "evohome-plus-cards.js");
  vm.runInNewContext(fs.readFileSync(bundle, "utf8"), context);
  return elements.get("evohome-plus-card-editor");
}

test("the mode editor hides preset fallback and preserves existing settings", () => {
  const Editor = editorClass();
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

test("the mode editor only offers recognised controllers and hot water, retaining existing selections", () => {
  const Editor = editorClass();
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
