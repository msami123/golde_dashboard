import { build } from "esbuild";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import config from "../wrangler.json" with { type: "json" };

test("the Worker verifies the empty portfolio schema in a temporary D1 database", async (t) => {
  const [db] = config.d1_databases;
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: (await build({entryPoints: [config.main], bundle: true, write:false, format:"esm", platform:"browser", conditions:["workerd","worker"], external:["node:*"]})).outputFiles[0].text,
    compatibilityFlags: config.compatibility_flags,
    compatibilityDate: config.compatibility_date,
    d1Databases: { [db.binding]: "test-gold" },
    cf: false,
  }));
  t.after(() => runtime.dispose());
  const url = "http://localhost/api/health";
  const health = () => runtime.dispatchFetch(url);
  const pending = await health();
  assert.equal(pending.status, 503);
  assert.deepEqual(await pending.json(), { service: config.name, ready: false });

  const database = await runtime.getD1Database(db.binding);
  const migrations = await readdir(db.migrations_dir);
  for (const file of migrations.filter(name => name.endsWith(".sql")).sort()) {
    const sql = await readFile(db.migrations_dir + "/" + file, "utf8");
    await database.batch(unstable_splitSqlQuery(sql).map(stmt => database.prepare(stmt)));
  }

  const ready = await health();
  assert.equal(ready.status, 200);
  assert.equal(ready.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await ready.json(), { service: config.name, ready: true });
  for (const table of ["users", "gold_bars", "ownership_participants"]) {
    assert.equal(await database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first("n"), 0);
  }
  assert.equal((await runtime.dispatchFetch(url, { method: "POST" })).status, 405);
  assert.equal((await runtime.dispatchFetch("http://localhost/.env")).status, 404);

  await database.prepare("DROP TABLE ownership_participants").run();
  assert.equal((await health()).status, 503);
});
