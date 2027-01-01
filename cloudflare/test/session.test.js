import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { hash } from "bcryptjs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import worker from "../src/worker.js";
import { sessionClock } from "../public/session.js";
import config from "../wrangler.json" with { type: "json" };

test("the 30-minute session deadline survives reads and password rotation", async t => {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: "export default { fetch() { return new Response(null) } }",
    compatibilityDate: config.compatibility_date, cf: false, d1Databases: { DB: "test-session" },
  }));
  t.after(() => runtime.dispose());
  const DB = await runtime.getD1Database("DB");
  const dir = config.d1_databases[0].migrations_dir;
  for (const file of (await readdir(dir)).filter(name => name.endsWith(".sql")).sort()) {
    const sql = await readFile(dir + "/" + file, "utf8");
    await DB.batch(unstable_splitSqlQuery(sql).map(stmt => DB.prepare(stmt)));
  }
  const username = "test-admin";
  const password = crypto.randomUUID();
  await DB.prepare("INSERT INTO users(username, password_hash, is_admin) VALUES (?, ?, 1)")
    .bind(username, await hash(password, 4)).run();

  const env = { DB, SESSION_SECRET: crypto.randomUUID() };
  const origin = "https://test.invalid";
  const start = Date.UTC(2027, 0, 1, 23, 50);
  const expires = start / 1000 + 1800;
  let elapsed = 0;
  t.mock.method(Date, "now", () => start + 1000 * elapsed);

  async function request(path, status, cookie = "", method = "GET", body) {
    const response = await worker.fetch(new Request(origin + path, {
      method, headers: { cookie, origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }), env);
    assert.equal(response.status, status, method + " " + path + " at " + elapsed + "s");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    return response;
  }

  async function session(cookie, authenticated) {
    const response = await request("/api/session", 200, cookie);
    assert.equal(response.headers.get("Set-Cookie"), null);
    assert.deepEqual(await response.json(), {
      user: authenticated ? { id: 1, username, is_admin: true } : null,
      expires_at: authenticated ? expires : null,
      server_time: Date.now(),
    });
  }

  await session("", false);
  for (const path of ["/account", "/users"]) {
    const response = await request(path, 302);
    assert.equal(response.headers.get("Location"), "/#login");
    assert.equal(await response.text(), "");
  }

  const login = await request("/api/login", 200, "", "POST", { username, password });
  const header = login.headers.get("Set-Cookie");
  assert.match(header, /;\s*Max-Age=1800(?:;|$)/);
  const original = header.split(";")[0];
  assert.equal((await login.json()).expires_at, expires);

  elapsed = 900;
  await session(original, true);
  assert.equal((await request("/api/bars", 200, original)).headers.get("Set-Cookie"), null);
  elapsed = 1200;
  const rotated = await request("/api/password", 200, original, "POST", {
    current_password: password, new_password: crypto.randomUUID(),
  });
  const newHeader = rotated.headers.get("Set-Cookie");
  assert.match(newHeader, /;\s*Max-Age=600(?:;|$)/);
  const active = newHeader.split(";")[0];
  assert.notEqual(active, original);
  await session(original, false);
  await session(active, true);

  elapsed = 1799;
  await session(active, true);
  const privateReads = ["/api/bars", "/api/users", "/api/price"];
  for (const path of privateReads) await request(path, 200, active);
  assert.equal(await DB.prepare("SELECT expires_at FROM auth_sessions").first("expires_at"), expires);

  // Replay the exact cookie even though a browser would already have discarded it.
  elapsed = 1800;
  await session(active, false);
  for (const path of privateReads) {
    for (const method of ["GET", "POST"]) {
      const response = await request(path, 401, active, method);
      assert.deepEqual(await response.json(), { error: "unauthorized" });
    }
  }
  await request("/api/password", 401, active, "POST");
  await request("/api/bars/1", 401, active, "PUT");
  await request("/api/bars/1", 401, active, "DELETE");
  await request("/api/users/1", 401, active, "DELETE");
});

test("the page timer expires once at the original deadline despite stale responses and clock skew", t => {
  const server = Date.UTC(2027, 0, 1);
  let elapsed = 0;
  let wall = server + 3600_000;
  t.mock.method(Date, "now", () => wall + elapsed);
  t.mock.method(performance, "now", () => elapsed);
  const schedule = t.mock.method(globalThis, "setTimeout", () => 1);
  t.mock.method(globalThis, "clearTimeout", () => {});
  const onExpire = t.mock.fn();
  const clock = sessionClock(onExpire);
  const session = { expires_at: server / 1000 + 1800, server_time: server };
  assert.equal(clock.accept(session, performance.now()), true);
  elapsed = 900_000;
  assert.equal(clock.accept({ ...session, expires_at: session.expires_at + 900, server_time: server + elapsed }, elapsed), false);
  assert.equal(clock.accept(session, elapsed), true);
  const [tick, delay] = schedule.mock.calls.at(-1).arguments;
  assert.equal(delay, 900_000);
  wall -= 3600_000;
  elapsed = 1799_999;
  assert.equal(clock.check(), true);
  assert.equal(onExpire.mock.callCount(), 0);
  elapsed = 1800_000;
  tick();
  clock.check();
  assert.equal(onExpire.mock.callCount(), 1);
});
