import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import sharp from "sharp";
import { buildRelease } from "../scripts/release.mjs";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "gold-release-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "public");
  await cp(new URL("../public/", import.meta.url), source, { recursive: true });
  return { source, target: join(root, "build") };
}

test("each build stamps one new release ID into its version document, page and service worker", async t => {
  const { source, target } = await fixture(t);
  async function release(directory) {
    const version = await buildRelease(source, directory);
    assert.match(version, /^[0-9a-f]{16}$/);
    const read = name => readFile(join(directory, name), "utf8");
    assert.deepEqual(JSON.parse(await read("version.json")), { version });
    assert.ok((await read("index.html")).includes('<meta name="app-version" content="' + version + '">'));
    assert.ok((await read("sw.js")).includes("gold-app-" + version));
    assert.equal(await read("app.css"), await readFile(join(source, "app.css"), "utf8"));
    return version;
  }
  const first = await release(target);
  assert.notEqual(await release(target + "-next"), first);
  for (const name of ["index.html", "sw.js"]) {
    assert.match(await readFile(join(source, name), "utf8"), /__RELEASE__/);
  }
});

function workerHarness(script, current, populate) {
  const location = new URL("https://test.invalid/sw.js");
  const handlers = new Map();
  const names = new Set([current, "gold-app-v8", "gold-preview-v2", "another-site"]);
  const events = [];
  const paths = [];
  const cache = {
    async addAll(requests) {
      for (const request of requests) {
        const url = new URL(request.url);
        assert.equal(request.cache, "no-store");
        assert.equal(url.origin, location.origin);
        paths.push(url.pathname);
      }
      await populate();
      events.push("cached");
    },
    async match(path) { return new Response("cached " + path); },
  };
  const scope = {
    location, URL, Response,
    Request: class extends Request {
      constructor(path, options) { super(new URL(path, location), options); }
    },
    addEventListener: (type, handler) => handlers.set(type, handler),
    async skipWaiting() { events.push("skipWaiting"); },
    clients: { async claim() { events.push("claim"); } },
    caches: {
      async open(name) { assert.equal(name, current); return cache; },
      async keys() { return [...names]; },
      async delete(name) { return names.delete(name); },
    },
    async fetch() { throw new Error("offline"); },
  };
  scope.self = scope;
  runInNewContext(script, scope, { filename: "sw.js", timeout: 1000 });
  async function lifecycle(type) {
    const promises = [];
    handlers.get(type)({ waitUntil: promise => promises.push(promise) });
    assert.ok(promises.length, type + " must keep the worker alive");
    await Promise.all(promises);
  }
  function intercept(path, options) {
    let response;
    handlers.get("fetch")({
      request: new Request(new URL(path, location), options),
      respondWith(value) { response = value; },
    });
    return response;
  }
  return { lifecycle, intercept, events, names, paths };
}

test("install, browser and share icons use the chart green and are available offline", async t => {
  const { source, target } = await fixture(t);
  const current = "gold-app-" + await buildRelease(source, target);
  const read = name => readFile(join(target, name), "utf8");
  const sw = workerHarness(await read("sw.js"), current, async () => {});
  await sw.lifecycle("install");
  const html = await read("index.html");
  const { icons } = JSON.parse(await read("manifest.webmanifest"));
  const green = (await read("app.css")).match(/--gain:\s*#([0-9a-f]{6})/i)[1];
  const image = html.match(/property="og:image" content="([^"]+)"/)[1];
  assert.equal(new URL(image).protocol, "https:");
  assert.ok(icons.some(icon => icon.purpose === "maskable"));
  for (const [src, sizes] of [
    ...icons.map(icon => [icon.src, icon.sizes]),
    [html.match(/rel="apple-touch-icon"[^>]*href="([^"]+)"/)[1], "180x180"],
    [html.match(/rel="icon"[^>]*href="([^"]+)"/)[1], "32x32"],
    [image, "512x512"],
  ]) {
    const path = new URL(src, "https://test.invalid/").pathname;
    assert.ok(sw.paths.includes(path), path);
    const png = sharp(join(target, path));
    const { width, height, format, hasAlpha } = await png.metadata();
    assert.deepEqual([format, `${width}x${height}`, hasAlpha], ["png", sizes, false]);
    const pixel = await png.extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
    assert.equal(pixel.toString("hex"), green, path);
  }
});

test("the service worker takes over only after caching public files and leaves private requests alone", async t => {
  const { source, target } = await fixture(t);
  const current = "gold-app-" + await buildRelease(source, target);
  const script = await readFile(join(target, "sw.js"), "utf8");
  const broken = workerHarness(script, current, async () => { throw new Error("asset unavailable"); });
  await assert.rejects(broken.lifecycle("install"), /asset unavailable/);
  assert.deepEqual(broken.events, []);

  const ready = Promise.withResolvers();
  const sw = workerHarness(script, current, () => ready.promise);
  const installing = sw.lifecycle("install");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sw.events, []);
  ready.resolve();
  await installing;
  assert.deepEqual(sw.events, ["cached", "skipWaiting"]);
  for (const path of ["/", "/app.js", "/updates.js", "/session.js"]) assert.ok(sw.paths.includes(path));
  assert.ok(!sw.paths.some(path => path.startsWith("/api/") || path === "/version.json"));
  for (const path of sw.paths) {
    const asset = join(target, path === "/" ? "index.html" : path.slice(1));
    assert.ok((await stat(asset)).isFile(), path);
  }

  await sw.lifecycle("activate");
  assert.deepEqual(sw.names, new Set([current, "another-site"]));
  assert.deepEqual(sw.events, ["cached", "skipWaiting", "claim"]);
  for (const path of ["/api/session", "/api/price", "/api/bars", "/api/users", "/version.json?v=1", "https://other.invalid/app.js"]) {
    assert.equal(sw.intercept(path), undefined, path);
  }
  assert.equal(sw.intercept("/api/login", { method: "POST" }), undefined);
  assert.equal(sw.intercept("/app.js", { cache: "no-store" }), undefined);
  const fallback = await sw.intercept("/app.js");
  assert.equal(await fallback.text(), "cached /app.js");
});
