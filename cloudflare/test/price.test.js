import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import config from "../wrangler.json" with { type: "json" };
import { getPrice } from "../src/price.js";

async function fixture(t, instant = "2026-12-01T00:00:00Z") {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: "export default { fetch() { return new Response(null) } }",
    compatibilityDate: config.compatibility_date,
    d1Databases: { DB: "test-price" },
    cf: false,
  }));
  t.after(() => runtime.dispose());
  const DB = await runtime.getD1Database("DB");
  const dir = config.d1_databases[0].migrations_dir;
  for (const file of (await readdir(dir)).filter(name => name.endsWith(".sql")).sort()) {
    const sql = await readFile(dir + "/" + file, "utf8");
    await DB.batch(unstable_splitSqlQuery(sql).map(stmt => DB.prepare(stmt)));
  }

  const env = { DB, GOLD_API_KEY: "fake-api-key" };
  let time = Date.parse(instant);
  t.mock.method(Date, "now", () => time);
  const fetchMock = t.mock.fn(() => Response.json({ price: 12000 }));
  return {
    env, fetchMock,
    clock: date => { time = Date.parse(date); },
    nextDay: () => { time += 86400_000; },
    price: (refresh = false) => getPrice(env, refresh, fetchMock),
  };
}

test("GET, POST and scheduled calls share one durable XAU/SAR quote per Riyadh day", async t => {
  const { env, fetchMock, price, clock } = await fixture(t, "2026-12-31T20:59:59.999Z");
  fetchMock.mock.mockImplementation(() => Response.json({
    price: 12000, price_gram_24k: "385.81", ch: -62.25, chp: 0, debug: env.GOLD_API_KEY,
  }));
  assert.equal((await getPrice({ DB: env.DB }, true, fetchMock)).error, "missing_key");
  assert.equal(fetchMock.mock.callCount(), 0);

  const batch = () => Promise.all(Array.from({ length: 10 }, (_, i) => price(i % 2 === 0)));
  const simultaneous = await batch();
  const initial = simultaneous.find(p => p.source === "api");
  assert.equal(initial.current_gram_price, 385.81);
  assert.equal(initial.ounce_change, -62.2);
  assert.equal(initial.gram_change, -2);
  assert.equal(initial.change_pct, -0.5);
  assert.equal(initial.usage.month_success, 1);
  assert.ok(!JSON.stringify(initial).includes(env.GOLD_API_KEY));
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, "https://www.goldapi.io/api/XAU/SAR");
  assert.equal(options.headers["x-access-token"], env.GOLD_API_KEY);
  assert.equal(options.redirect, "manual");
  assert.equal((await price(true)).source, "cache");
  assert.equal(fetchMock.mock.callCount(), 1);

  // Riyadh midnight is 21:00 UTC, even if the prior call was one millisecond ago.
  clock("2026-12-31T21:00:00.000Z");
  fetchMock.mock.mockImplementation(() => Response.json({ price: 12441.39072, ch: 3, chp: 1.5 }));
  await batch();
  assert.equal(fetchMock.mock.callCount(), 2);
  const fresh = await price();
  assert.ok(Math.abs(fresh.current_gram_price - 400) < 1e-8);
  assert.equal(fresh.change_pct, 1.5);
  assert.equal(fresh.usage.month_total, 1);
  assert.equal(fresh.usage.month_success, 1);
  assert.equal(fresh.usage.month_failed, 0);
  assert.equal(fresh.usage.all_time, 2);

  clock("2027-01-01T20:59:59Z");
  assert.equal((await price(true)).fetched_at, fresh.fetched_at);
  assert.equal(fetchMock.mock.callCount(), 2);
  clock("2027-01-01T21:00:00Z");
  const next = await price();
  assert.equal(next.usage.month_total, 2);
  assert.equal(fetchMock.mock.callCount(), 3);
});

test("failures retain the last good price and consume even a forced refresh for that day", async t => {
  const { env, fetchMock, price, nextDay } = await fixture(t);
  const fresh = await price();
  for (const [expected, mock] of [
    ["invalid_key", () => new Response(null, { status: 401 })],
    ["quota_exceeded", () => new Response(null, { status: 403 })],
    ["quota_exceeded", () => new Response(null, { status: 429 })],
    ["invalid_response", () => Response.json({ price: -100 })],
    ["invalid_response", () => Response.json({ price: 1, currency: "USD" })],
    ["network_error", () => { throw new Error(env.GOLD_API_KEY); }],
  ]) {
    nextDay();
    fetchMock.mock.mockImplementation(mock);
    const count = fetchMock.mock.callCount();
    const failed = await price(true);
    assert.equal(failed.error, expected);
    assert.equal(failed.stale, true);
    assert.equal(failed.current_gram_price, fresh.current_gram_price);
    assert.equal(failed.fetched_at, fresh.fetched_at);
    assert.ok(!JSON.stringify(failed).includes(env.GOLD_API_KEY));
    assert.equal((await price()).error, expected);
    assert.equal((await price(true)).error, expected);
    assert.equal(fetchMock.mock.callCount(), count + 1);
  }
  const state = await env.DB.prepare("SELECT * FROM gold_price").first();
  assert.ok(!JSON.stringify(state).includes(env.GOLD_API_KEY));
  assert.equal((await price()).usage.month_failed, 6);
  nextDay();
  fetchMock.mock.mockImplementation(() => Response.json({ price: 15000 }));
  const recovered = await price();
  assert.equal(recovered.stale, false);
  assert.equal(recovered.current_ounce_price, 15000);
  assert.equal(recovered.usage.month_success, 2);
});

test("an interrupted or delayed call cannot trigger retries or replace a newer day's price", async t => {
  const { fetchMock, price, clock } = await fixture(t);
  const started = Promise.withResolvers();
  const provider = Promise.withResolvers();
  fetchMock.mock.mockImplementationOnce(() => {
    started.resolve();
    return provider.promise;
  });
  const inFlight = price(true);
  await started.promise;
  const pending = await price();
  assert.equal(pending.error, "refresh_pending");
  assert.equal(pending.usage.month_failed, 0);
  clock("2026-12-01T20:00:00Z");
  const timedOut = await price(true);
  assert.equal(timedOut.error, "network_error");
  assert.equal(timedOut.usage.month_failed, 1);
  assert.equal(fetchMock.mock.callCount(), 1);
  clock("2026-12-01T21:00:00Z");
  const next = await price();
  assert.equal(next.current_ounce_price, 12000);
  provider.resolve(Response.json({ price: 9000 }));
  assert.equal((await inFlight).current_ounce_price, 12000);
  assert.equal((await price()).current_ounce_price, 12000);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("pre-existing monthly quotas still apply and reset at Riyadh month boundaries", async t => {
  const { env, fetchMock, price, nextDay, clock } = await fixture(t);
  await price();
  await env.DB.prepare("UPDATE gold_price SET month_total = 99").run();
  nextDay();
  await Promise.all([price(true), price()]);
  nextDay();
  const limited = await price(true);
  assert.equal(limited.error, "quota_exceeded");
  assert.equal(limited.usage.month_total, 100);
  assert.equal(fetchMock.mock.callCount(), 2);
  clock("2026-12-31T21:00:00Z");
  const reset = await price();
  assert.equal(reset.usage.month_total, 1);
  assert.equal(reset.usage.month_success, 1);
  assert.equal(reset.usage.all_time, 3);
});
