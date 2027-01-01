import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { hash } from "bcryptjs";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import config from "../wrangler.json" with { type: "json" };

test("authenticated price reads, refreshes and cron share one daily provider call", async t => {
  const apiKey = crypto.randomUUID();
  const requests = [];
  const bundle = await build({
    entryPoints: [config.main], bundle: true, write: false, format: "esm",
    platform: "browser", conditions: ["workerd", "worker"], external: ["node:*"],
  });
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, cf: false,
    compatibilityFlags: config.compatibility_flags, compatibilityDate: config.compatibility_date,
    d1Databases: { DB: "test-daily" },
    bindings: { GOLD_API_KEY: apiKey, SESSION_SECRET: crypto.randomUUID() },
    outboundService: async request => {
      requests.push(request);
      return Response.json({ price: 12000, price_gram_24k: 385.8 });
    },
  }));
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database("DB");
  const dir = config.d1_databases[0].migrations_dir;
  for (const file of (await readdir(dir)).filter(name => name.endsWith(".sql")).sort()) {
    const sql = await readFile(dir + "/" + file, "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map(stmt => db.prepare(stmt)));
  }
  const username = "viewer";
  const password = crypto.randomUUID();
  await db.prepare("INSERT INTO users(username, password_hash, is_admin) VALUES (?, ?, 0)")
    .bind(username, await hash(password, 4)).run();

  const origin = "https://test.invalid";
  const price = (method, headers = {}) => runtime.dispatchFetch(origin + "/api/price", {
    method, headers: { origin, ...headers },
  });
  // The old signed service headers must never grant access without a user session.
  const stamp = String(Math.floor(Date.now() / 1000));
  const legacy = {
    "X-Gold-Timestamp": stamp,
    "X-Gold-Signature": createHmac("sha256", apiKey).update("gold-price:v1:" + stamp).digest("hex"),
  };
  for (const method of ["GET", "POST"]) {
    for (const headers of [{}, legacy]) {
      const denied = await price(method, headers);
      assert.equal(denied.status, 401);
      assert.deepEqual(await denied.json(), { error: "unauthorized" });
    }
  }
  assert.equal(requests.length, 0);

  const login = await runtime.dispatchFetch(origin + "/api/login", {
    method: "POST", headers: { origin, "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).user.is_admin, false);
  const cookie = login.headers.get("Set-Cookie").split(";")[0];
  const first = await price("GET", { cookie });
  assert.equal(first.status, 200);
  const quote = await first.json();
  assert.equal(quote.source, "api");
  assert.equal(quote.current_gram_price, 385.8);

  const worker = await runtime.getWorker();
  const [scheduled, refreshed] = await Promise.all([
    worker.scheduled({ cron: config.triggers.crons[0] }),
    price("POST", { cookie }),
  ]);
  assert.equal(scheduled.outcome, "ok");
  for (const response of [refreshed, await price("GET", { cookie })]) {
    assert.equal(response.status, 200);
    const cached = await response.json();
    assert.equal(cached.source, "cache");
    assert.equal(cached.usage.all_time, 1);
    assert.equal(cached.fetched_at, quote.fetched_at);
  }
  assert.equal((await price("GET", legacy)).status, 401);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://www.goldapi.io/api/XAU/SAR");
  assert.equal(requests[0].headers.get("x-access-token"), apiKey);
});
