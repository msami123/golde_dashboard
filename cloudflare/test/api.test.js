import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { hash } from "bcryptjs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import config from "../wrangler.json" with { type: "json" };

test("Worker authentication, authorization and portfolio API use isolated D1", async t => {
  const bundle = await build({
    entryPoints: [config.main], bundle: true, write: false, format: "esm",
    platform: "browser", conditions: ["workerd", "worker"], external: ["node:*"],
  });
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text,
    compatibilityFlags: config.compatibility_flags,
    compatibilityDate: config.compatibility_date,
    d1Databases: { DB: "api-test" }, cf: false,
    bindings: { SESSION_SECRET: crypto.randomUUID() },
  }));
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database("DB");
  const dir = config.d1_databases[0].migrations_dir;
  for (const file of (await readdir(dir)).filter(name => name.endsWith(".sql")).sort()) {
    const sql = await readFile(dir + "/" + file, "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map(stmt => db.prepare(stmt)));
  }
  const password = crypto.randomUUID();
  await db.prepare("INSERT INTO users(username, password_hash, is_admin) VALUES (?, ?, 1)")
    .bind("manager", await hash(password, 4)).run();

  const base = "https://localhost";
  async function api(method, path, expected, cookie = "", data, origin = base) {
    const response = await runtime.dispatchFetch(base + "/api/" + path, {
      method, headers: { cookie, origin, "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    const body = await response.json();
    assert.equal(response.status, expected, method + " " + path + " " + JSON.stringify(body));
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.ok(!JSON.stringify(body).includes("password_hash"));
    const header = response.headers.get("Set-Cookie");
    return { ...body, header, cookie: header?.split(";")[0] };
  }

  assert.equal((await api("GET", "session", 200)).user, null);
  await api("GET", "bars", 401);
  await api("GET", "price", 401);
  const credentials = { username: " Manager ", password };
  await api("POST", "login", 403, "", credentials, "https://example.org");
  await api("POST", "login", 401, "", { username: "manager", password: "incorrect" });
  const admin = await api("POST", "login", 200, "", credentials);
  assert.deepEqual(admin.user, { id: 1, username: "manager", is_admin: true });
  assert.match(admin.header, /Secure/);
  assert.match(admin.header, /HttpOnly/);
  assert.match(admin.header, /SameSite=Strict/);
  const a = admin.cookie;
  const forged = a.replace(/\.(.)/, (_, first) => first === "a" ? ".b" : ".a");
  assert.equal((await api("GET", "session", 200, forged)).user, null);
  await api("DELETE", "users/1", 409, a);
  await api("POST", "users", 400, a, { username: "new", password: "123" });
  await api("POST", "users", 400, a, { username: "new", password: "ع".repeat(37) });
  const member = { username: " Member  ", password: crypto.randomUUID() };
  const account = await api("POST", "users", 201, a, member);
  assert.deepEqual(account.user, { id: 2, username: "member", is_admin: false });
  await api("POST", "users", 409, a, member);
  assert.equal((await api("GET", "users", 200, a)).users.length, 2);
  const b = (await api("POST", "login", 200, "", { ...member, is_admin: true })).cookie;
  await api("GET", "users", 403, b);
  await api("POST", "users", 403, b, credentials);
  await api("DELETE", "users/1", 403, b);
  assert.equal((await api("GET", "price", 200, b)).error, "missing_key");
  assert.equal((await api("POST", "price", 200, b)).error, "missing_key");

  const bar = {
    purchase_date: "2024-02-29", grams: 5, purchase_price: 1750, ownership_percentage: 60,
    bar_type: "سبيكة", notes: "ملاحظات", participants: [
      { participant_name: "أنا", ownership_percentage: 60 },
      { participant_name: "شريك", ownership_percentage: 40 },
    ],
  };
  for (const invalid of [
    { purchase_date: "2025-02-29" }, { grams: "3" }, { purchase_price: 0 }, { bar_type: " " },
    { ownership_percentage: 101 }, { participants: [bar.participants[0]] }, { participants: [null] },
  ]) await api("POST", "bars", 400, b, { ...bar, ...invalid });

  const created = (await api("POST", "bars", 201, b, { ...bar, owner_id: 1 })).bar;
  assert.deepEqual(created, { ...bar, id: created.id });
  assert.deepEqual((await api("GET", "bars", 200, b)).bars, [created]);
  assert.deepEqual((await api("GET", "bars", 200, a)).bars, []);
  const path = "bars/" + created.id;
  await api("PUT", path, 404, a, bar);
  await api("DELETE", path, 404, a);
  await api("DELETE", path, 403, b, undefined, "https://example.org");
  assert.deepEqual((await api("GET", "bars", 200, b)).bars, [created]);
  await api("PUT", path, 200, b, { ...bar, ownership_percentage: 100, participants: [] });
  assert.deepEqual((await api("GET", "bars", 200, b)).bars[0].participants, []);
  await api("DELETE", path, 200, b);
  assert.deepEqual((await api("GET", "bars", 200, b)).bars, []);

  const next = crypto.randomUUID();
  await api("POST", "password", 400, b, { current_password: "incorrect", new_password: next });
  const changed = await api("POST", "password", 200, b, { current_password: member.password, new_password: next });
  await api("GET", "bars", 401, b);
  await api("GET", "bars", 200, changed.cookie);
  await api("POST", "login", 401, "", member);
  const fresh = await api("POST", "login", 200, "", { ...member, password: next });
  await api("POST", "logout", 200, fresh.cookie);
  await api("GET", "bars", 401, fresh.cookie);
  await api("DELETE", "users/2", 200, a);
  await api("GET", "bars", 401, changed.cookie);
  await db.prepare("UPDATE auth_sessions SET expires_at = 0").run();
  await api("GET", "bars", 401, a);
  for (let i = 0; i < 7; ++i) {
    await api("POST", "login", i < 6 ? 401 : 429, "", { username: "manager", password: "incorrect" });
  }
});
