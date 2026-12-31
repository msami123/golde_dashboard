import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { neonConfig } from "@neondatabase/serverless";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import { createStore } from "../src/store.js";

async function localStore(t) {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: "export default { fetch() { return new Response(); } };",
    d1Databases: ["DB"], cf: false,
  }));
  t.after(() => runtime.dispose());
  const DB = await runtime.getD1Database("DB");
  const sql = await readFile(new URL("../migrations/0001_portfolio.sql", import.meta.url), "utf8");
  await DB.batch(unstable_splitSqlQuery(sql).map(stmt => DB.prepare(stmt)));
  return createStore({ DB });
}

const bar = {
  purchase_date: "2026-01-01", purchase_price: 200, grams: 4, bar_type: "سبيكة",
  ownership_percentage: 60, notes: "it's shared",
  participants: [
    { participant_name: "الأول", ownership_percentage: 60 },
    { participant_name: "الثاني", ownership_percentage: 40 },
  ],
};

test("D1 accounts normalize usernames, enforce uniqueness and expose no hash to user lists", async t => {
  const db = await localStore(t);
  assert.equal(await db.health(), true);
  const account = await db.addUser({ username: " Admin ", password_hash: "test1", is_admin: true });
  assert.deepEqual(account, { id: 1, username: "admin", is_admin: true });
  await assert.rejects(db.addUser({ username: "admin", password_hash: "test2" }), /username_taken/);
  assert.deepEqual(await db.listUsers(), [account]);
  assert.equal((await db.getUserByName(" ADMIN")).password_hash, "test1");
  assert.equal(await db.changePassword(account.id, "test3"), true);
  assert.equal((await db.getUserById(account.id)).password_hash, "test3");
  assert.equal(await db.changePassword(999, "ignored"), false);
});

test("a stale password update cannot overwrite a newer password", async t => {
  const db = await localStore(t);
  const { id } = await db.addUser({ username: "test", password_hash: "original" });
  assert.equal(await db.changePassword(id, "updated", "original"), true);
  assert.equal(await db.changePassword(id, "stale", "original"), false);
  assert.equal((await db.getUserById(id)).password_hash, "updated");
});

test("D1 scopes bar and participant changes to the owner and rolls back invalid writes", async t => {
  const db = await localStore(t);
  const a = await db.addUser({ username: "a", password_hash: "test1" });
  const b = await db.addUser({ username: "b", password_hash: "test2" });
  const first = await db.createBar(a.id, bar);
  const other = await db.createBar(b.id, bar);
  assert.deepEqual(await db.getBar(a.id, first.id), first);
  assert.deepEqual(await db.getBar(b.id, other.id), other);
  assert.equal(await db.getBar(b.id, first.id), null);
  assert.equal(await db.updateBar(b.id, first.id, { ...bar, grams: 9 }), null);
  assert.equal(await db.deleteBar(b.id, first.id), false);
  const invalid = { ...bar, grams: 2, participants: [{ participant_name: "x", ownership_percentage: 105 }] };
  await assert.rejects(db.updateBar(a.id, first.id, invalid));
  await assert.rejects(db.createBar(a.id, invalid));
  assert.deepEqual(await db.listBars(a.id), [first]);
  const replacement = { ...bar, grams: 7, participants: [...bar.participants].reverse() };
  await db.updateBar(a.id, first.id, replacement);
  assert.deepEqual(await db.getBar(a.id, first.id), { id: first.id, ...replacement });
  const changed = await db.updateBar(a.id, first.id, { ...bar, grams: 8, participants: [] });
  assert.equal(changed.grams, 8);
  assert.deepEqual(await db.listBars(a.id), [changed]);
  assert.equal(await db.deleteUser(b.id), true);
  assert.deepEqual(await db.listBars(b.id), []);
  assert.deepEqual(await db.listBars(a.id), [changed]);
  assert.equal(await db.deleteBar(a.id, first.id), true);
  assert.deepEqual(await db.listBars(a.id), []);
});

test("bcrypt works locally with compatible prefixes, no external connection or DB changes", async () => {
  const db = createStore({});
  const encoded = await db.hashPassword("محفظة-اختبار");
  assert.match(encoded, /^\$2b\$12\$/);
  assert.equal(await db.verifyPassword("محفظة-اختبار", encoded), true);
  assert.equal(await db.verifyPassword("other", encoded), false);
  assert.equal(await db.verifyPassword("محفظة-اختبار", encoded.replace("$2b$", "$2a$")), true);
  assert.equal(await db.verifyPassword("other", ""), false);
  await assert.rejects(db.hashPassword("ق".repeat(37)), /invalid_password/);
});

test("Neon sends parent and participants as bound parameters in one transaction (mock HTTP)", async t => {
  const original = neonConfig.fetchFunction;
  t.after(() => { neonConfig.fetchFunction = original; });
  const requests = [];
  neonConfig.fetchFunction = async (_, request) => {
    const { queries } = JSON.parse(request.body);
    requests.push(queries);
    return Response.json({ results: [
      { fields: [{ name: "id", dataTypeID: 23 }], rows: [["42"]], rowCount: 1, command: "INSERT" },
      { fields: [], rows: [], rowCount: 2, command: "INSERT" },
    ] });
  };
  const db = createStore({ DATABASE_URL: "postgresql+psycopg://test:local@db.invalid/test" });
  assert.deepEqual(await db.createBar(3, bar), { ...bar, id: 42 });
  assert.equal(requests.length, 1);
  const [insert, children] = requests[0];
  assert.equal(insert.params[0], "3");
  assert.equal(insert.params[6], bar.notes);
  assert.equal(insert.query.includes(bar.notes), false);
  assert.equal(children.params[0], "3");
  assert.deepEqual(JSON.parse(children.params[1]), bar.participants);
  assert.match(children.query, /jsonb_to_recordset\(\$2::jsonb\)/);
});
