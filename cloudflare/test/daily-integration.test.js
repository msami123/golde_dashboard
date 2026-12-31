import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import config from "../wrangler.json" with { type: "json" };

test("Streamlit and cron share a single upstream request in the configured Worker runtime", async t => {
  const apiKey = crypto.randomUUID();
  const requests = [];
  const bundle = await build({
    entryPoints:[config.main], bundle:true, write:false, format:"esm",
    platform:"browser", conditions:["workerd","worker"], external:["node:*"],
  });
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules:true, script:bundle.outputFiles[0].text, cf:false,
    compatibilityFlags:config.compatibility_flags, compatibilityDate:config.compatibility_date,
    d1Databases:{ DB:"test-daily" }, bindings:{ GOLD_API_KEY:apiKey },
    outboundService: async req => {
      requests.push(req);
      return Response.json({price:12000,price_gram_24k:385.8});
    },
  }));
  t.after(()=>runtime.dispose());
  const db=await runtime.getD1Database("DB");
  const sql=await readFile("migrations/0002_worker.sql", "utf8");
  await db.batch(unstable_splitSqlQuery(sql).map(stmt=>db.prepare(stmt)));
  const stamp=Math.floor(Date.now()/1000);
  const signed=when=>({
    "X-Gold-Timestamp":String(when),
    "X-Gold-Signature":createHmac("sha256",apiKey).update("gold-price:v1:"+when).digest("hex"),
  });
  const get=(path,headers)=>runtime.dispatchFetch("https://test.invalid/api/"+path,{headers});
  assert.equal((await get("price",signed(stamp-900))).status,401);
  assert.equal((await get("bars",signed(stamp))).status,401);
  assert.equal(requests.length,0);
  const first=await (await get("price",signed(stamp))).json();
  assert.equal(first.source,"api",JSON.stringify(first));
  assert.equal(first.current_gram_price,385.8);
  const worker=await runtime.getWorker();
  assert.equal((await worker.scheduled({cron:config.triggers.crons[0]})).outcome,"ok");
  const second=await (await get("price",signed(stamp))).json();
  assert.equal(second.source,"cache");
  assert.equal(second.usage.all_time,1);
  assert.equal(first.fetched_at,second.fetched_at);
  assert.equal(requests.length,1);
  assert.equal(requests[0].url,"https://www.goldapi.io/api/XAU/SAR");
  assert.equal(requests[0].headers.get("x-access-token"),apiKey);
});
