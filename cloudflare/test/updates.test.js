import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import test from "node:test";
import { watchForUpdates } from "../public/updates.js";

const initial = "1234567890abcdef", next = "b234567890abcdef";

function fixture(t, { workers = true } = {}) {
  const win = new EventTarget();
  const state = { version: initial, html: initial, blocked: false, masked: false };
  const serviceWorker = new EventTarget();
  const update = t.mock.fn(async () => {});
  serviceWorker.controller = Object.assign(new EventTarget(), { state: "activated" });
  const registration = { update, active: serviceWorker.controller };
  serviceWorker.register = t.mock.fn(async () => registration);
  win.navigator = { onLine: true, serviceWorker: workers ? serviceWorker : undefined };
  win.document = Object.assign(new EventTarget(), {
    hidden: false, querySelector: () => ({ content: initial }),
  });
  win.history = { state: null, replaceState(value) { this.state = value; } };
  win.location = { reload: t.mock.fn() };
  win.setInterval = t.mock.fn();
  win.setTimeout = setTimeout;
  win.clearTimeout = clearTimeout;
  win.fetch = t.mock.fn(async path => {
    if (state.error) throw new Error("offline");
    if (path === "/version.json") return Response.json({ version: state.version });
    if (path === "/") {
      if (state.delay) await state.delay;
      return new Response(`<meta name="app-version" content="${state.html}">`);
    }
    throw new Error("unexpected path");
  });
  const watcher = watchForUpdates({ blocked: () => state.blocked, masked: () => state.masked }, win);
  const [tick, delay] = win.setInterval.mock.calls[0].arguments;
  assert.equal(delay, 60_000);
  return { win, state, tick, update, serviceWorker, registration, watcher, reloads: () => win.location.reload.mock.callCount() };
}

test("initial installation does not reload; a new deploy reloads once without credentials", async t => {
  const { win, state, tick, update, serviceWorker, reloads } = fixture(t);
  await flush();
  assert.deepEqual(serviceWorker.register.mock.calls[0].arguments, ["/sw.js", { updateViaCache: "none" }]);
  serviceWorker.dispatchEvent(new Event("controllerchange"));
  await flush();
  assert.equal(reloads(), 0);
  state.version = state.html = next;
  state.masked = true;
  await tick();
  assert.equal(update.mock.callCount(), 1);
  assert.equal(reloads(), 1);
  assert.equal(win.history.state.goldUpdate.masked, true);
  assert.equal(win.history.state.goldUpdate.to, next);
  for (const { arguments: [url, options] } of win.fetch.mock.calls) {
    assert.ok(["/version.json", "/"].includes(url));
    assert.equal(options.cache, "no-store");
    assert.equal(options.credentials, "omit");
  }
  win.dispatchEvent(new Event("pageshow"));
  await tick();
  assert.equal(reloads(), 1);
});

test("a draft or in-flight operation defers an update even if editing starts during preflight", async t => {
  const { win, state, tick, watcher, reloads } = fixture(t);
  await flush();
  state.version = state.html = next;
  const delay = Promise.withResolvers();
  state.delay = delay.promise;
  const check = tick();
  await flush();
  state.blocked = true;
  win.dispatchEvent(new Event("online"));
  delay.resolve();
  await check;
  await tick();
  watcher.retry();
  assert.equal(reloads(), 0);
  state.blocked = false;
  watcher.retry();
  await flush();
  assert.equal(reloads(), 1);
});

test("background and offline checks wait for a visible connected page, even without a service worker", async t => {
  const { win, state, tick, reloads } = fixture(t, { workers: false });
  await flush();
  state.version = state.html = next;
  win.document.hidden = true;
  await tick();
  win.navigator.onLine = false;
  win.document.hidden = false;
  win.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(win.fetch.mock.callCount(), 1);
  assert.equal(reloads(), 0);
  win.navigator.onLine = true;
  win.dispatchEvent(new Event("online"));
  await flush();
  assert.equal(reloads(), 1);
});

test("malformed markers, stale edges, network errors and a recent failed reload never loop", async t => {
  const { win, state, tick, reloads } = fixture(t);
  await flush();
  state.version = "invalid";
  await tick();
  state.version = next;
  await tick();
  state.html = next;
  state.error = true;
  await tick();
  state.error = false;
  win.history.state = { goldUpdate: { from: initial, to: next, at: Date.now() } };
  await tick();
  assert.equal(reloads(), 0);
  win.history.state.goldUpdate.at -= 301_000;
  win.document.dispatchEvent(new Event("visibilitychange"));
  await flush();
  assert.equal(reloads(), 1);
});

test("module loading waits for both worker activation and control of this window", async t => {
  const { state, tick, serviceWorker, registration, reloads } = fixture(t);
  await flush();
  state.html = state.version = next;
  const target = Object.assign(new EventTarget(), { state: "installing" });
  registration.update = async () => { registration.installing = target; };
  const checking = tick();
  await flush();
  assert.equal(reloads(), 0);
  registration.installing = null;
  registration.active = target;
  serviceWorker.controller = target;
  target.state = "activating";
  serviceWorker.dispatchEvent(new Event("controllerchange"));
  await flush();
  assert.equal(reloads(), 0);
  target.state = "activated";
  target.dispatchEvent(new Event("statechange"));
  await checking;
  assert.equal(reloads(), 1);
});

test("a stuck service worker times out without reloading or blocking the next poll", async t => {
  const { win, state, tick, registration, reloads } = fixture(t);
  await flush();
  state.html = state.version = next;
  registration.installing = Object.assign(new EventTarget(), { state: "installing" });
  let expire;
  win.setTimeout = callback => { expire = callback; };
  const checking = tick();
  await flush();
  expire();
  await checking;
  assert.equal(reloads(), 0);
  registration.installing = null;
  await tick();
  assert.equal(reloads(), 1);
});
