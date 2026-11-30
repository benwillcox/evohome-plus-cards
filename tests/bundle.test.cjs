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
