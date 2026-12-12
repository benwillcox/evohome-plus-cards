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

test("week view shows week bars with a collapsed setpoint editor by default", () => {
  const card = createCard();
  card._viewMode = "zone";
  card._render = Object.getPrototypeOf(card)._render;
  card.shadowRoot = {
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  card._config = { title: "Schedule", entities: [{ entity: "climate.living" }] };
  card._schedule = schedule();
  card._render();
  assert.equal((card.shadowRoot.innerHTML.match(/data-day="/g) || []).length, 7);
  assert.match(card.shadowRoot.innerHTML, /id="btn-save"/);
  assert.match(card.shadowRoot.innerHTML, /id="btn-toggle-editor"/);
  assert.doesNotMatch(card.shadowRoot.innerHTML, /id="btn-add-slot"|class="slot-time"/);
  card._editorOpen = true;
  card._render();
  assert.match(card.shadowRoot.innerHTML, /id="btn-add-slot"/);
});

test("selecting a zone in day view keeps cached bars instead of blanking", () => {
  const card = createCard();
  card._config = { entities: [{ entity: "climate.living" }, { entity: "climate.other" }] };
  card._others = { "climate.other": { days: schedule(), isDhw: false } };
  card._fetchSchedule = () => {};
  assert.equal(card._selectEntity("climate.other"), true);
  assert.ok(card._schedule.Monday);
  assert.deepEqual(card._entitySchedule("climate.other").days, card._schedule);
  card._selectedEntity = "climate.third";
  card._schedule = null;
  assert.equal(card._entitySchedule("climate.third"), null);
});


test("day view is the default and shows one bar per zone for the selected day", () => {
  const card = createCard();
  card._render = Object.getPrototypeOf(card)._render;
  card.shadowRoot = {
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  card._config = { title: "Schedule", entities: [{ entity: "climate.living" }, { entity: "climate.other" }] };
  card._hass.states["climate.living"].attributes = { current_temperature: 19.2, temperature: 23.4 };
  card._schedule = schedule();
  card._others = { "climate.other": { days: schedule(), isDhw: false } };
  card._selectedDay = "Wednesday";
  card._render();
  const html = card.shadowRoot.innerHTML;
  assert.doesNotMatch(html, /live-badge|19\.2°C → 23\.4°C/);
  assert.match(html, /id="view-day" class="active" aria-pressed="true"/);
  assert.ok(html.indexOf('id="view-day"') < html.indexOf('id="view-zone"'));
  assert.equal((html.match(/data-entity="/g) || []).length, 2);
  assert.equal((html.match(/class="bar-track"/g) || []).length, 2);
  assert.doesNotMatch(html, /data-day="/);
});

test("default day view loads schedules for the other zones", async () => {
  const card = createCard();
  card._config = { entities: [{ entity: "climate.living" }, { entity: "climate.other" }] };
  const calls = [];
  card._hass.callWS = async (request) => {
    calls.push(request.service_data.entity_id);
    return { response: { days: schedule(), is_dhw: false } };
  };
  await card._fetchSchedule();
  await Promise.resolve();
  assert.deepEqual(calls, ["climate.living", "climate.other"]);
  assert.ok(card._others["climate.other"].days);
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
