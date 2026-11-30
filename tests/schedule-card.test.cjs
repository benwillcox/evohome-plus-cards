const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const schedule = () => Object.fromEntries(DAYS.map((day) => [day, [{ time: "07:00", temp: 20 }]]));

function createCard() {
  const cards = new Map();
  const context = {
    HTMLElement: class { attachShadow() { this.shadowRoot = {}; } },
    customElements: { define: (name, card) => cards.set(name, card) },
    window: {},
  };
  const file = path.join(__dirname, "..", "dist", "evohome-plus-cards.js");
  vm.runInNewContext(fs.readFileSync(file, "utf8"), context);
  const card = new (cards.get("evohome-schedule-card"))();
  card._render = () => {};
  card._selectedEntity = "climate.living";
  card._hass = { states: { "climate.living": { state: "heat" } } };
  return card;
}

test("schedule starts compact and expands without losing unsaved changes", () => {
  const card = createCard();
  card._render = Object.getPrototypeOf(card)._render;
  const buttons = {};
  card.shadowRoot = {
    querySelector: (selector) => selector === "#btn-expand"
      ? { addEventListener: (event, callback) => { buttons[event] = callback; } }
      : null,
    querySelectorAll: () => [],
  };
  card._config = { title: "Schedule", entities: [{ entity: "climate.living" }] };
  card._schedule = schedule();
  card._dirty = true;
  card._render();
  assert.match(card.shadowRoot.innerHTML, /class="compact-mode"/);
  assert.match(card.shadowRoot.innerHTML, /Unsaved changes/);
  assert.equal(card.getCardSize(), 2);
  buttons.click();
  assert.equal(card._expanded, true);
  assert.equal(card._dirty, true);
  assert.equal(card.getCardSize(), 7);
  buttons.click();
  assert.equal(card._expanded, false);
  assert.equal(card._dirty, true);
});

test("schedule card writes and verifies the returned schedule", async () => {
  const card = createCard();
  const calls = [];
  card._hass.callWS = async (request) => {
    calls.push(request);
    return { response: { days: schedule(), is_dhw: false } };
  };
  await card._fetchSchedule();
  card._dirty = true;
  await card._saveSchedule();
  assert.deepEqual(calls.map((call) => [call.domain, call.service]), [
    ["evohome_plus", "get_schedule"],
    ["evohome_plus", "set_schedule"],
    ["evohome_plus", "get_schedule"],
  ]);
  assert.equal(card._dirty, false);
  assert.match(card._statusMsg, /verified/);
});

test("failed read-back warns that the write was submitted and keeps the draft", async () => {
  const card = createCard();
  card._schedule = schedule();
  card._dirty = true;
  card._hass.callWS = async (request) => {
    if (request.service === "get_schedule") throw new Error("offline");
  };
  await card._saveSchedule();
  assert.equal(card._dirty, true);
  assert.match(card._statusMsg, /Write submitted.*verification failed/);
});

test("duplicate times prevent a write", async () => {
  const card = createCard();
  card._schedule = schedule();
  card._schedule.Monday.push({ time: "07:04", temp: 21 });
  let called = false;
  card._hass.callWS = async () => { called = true; };
  await card._saveSchedule();
  assert.equal(called, false);
  assert.match(card._statusMsg, /duplicate/);
});

test("incomplete schedule reads do not replace the draft", async () => {
  const card = createCard();
  const old = schedule();
  card._schedule = old;
  card._hass.callWS = async () => ({ response: { days: {}, is_dhw: false } });
  await card._fetchSchedule();
  assert.equal(card._schedule, old);
  assert.match(card._statusMsg, /incomplete schedule/);
});

test("a stale read does not overwrite a newly selected zone", async () => {
  const card = createCard();
  let resolveFirst;
  const first = new Promise((resolve) => { resolveFirst = resolve; });
  let count = 0;
  const other = schedule();
  other.Monday[0].temp = 22;
  card._hass.callWS = async () => {
    count++;
    return count === 1 ? first : { response: { days: other, is_dhw: false } };
  };
  const pending = card._fetchSchedule();
  card._selectedEntity = "climate.other";
  await card._fetchSchedule();
  resolveFirst({ response: { days: schedule(), is_dhw: false } });
  await pending;
  assert.equal(card._schedule.Monday[0].temp, 22);
});

test("a write is blocked when the entity is unavailable", async () => {
  const card = createCard();
  card._schedule = schedule();
  card._hass.states["climate.living"].state = "unavailable";
  let called = false;
  card._hass.callWS = async () => { called = true; };
  await card._saveSchedule();
  assert.equal(called, false);
  assert.match(card._statusMsg, /unavailable/);
});
