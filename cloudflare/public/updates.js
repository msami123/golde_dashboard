const interval = 60_000;
const releaseId = /^[0-9a-f]{16}$/;

// update() may resolve before install and activate finish. On WebKit a reload
// during that handover can abort the new page's module requests.
function waitForController(registration, workers, signal) {
  return new Promise((resolve, reject) => {
    let target;
    function finish(error) {
      target?.removeEventListener("statechange", verify);
      workers.removeEventListener("controllerchange", verify);
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve();
    }
    function abort() { finish(signal.reason); }
    function verify() {
      if (target.state === "redundant") finish(new Error("Install failed"));
      else if (target.state === "activated" && workers.controller === target) finish();
    }
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    registration.then(async reg => {
      if (signal.aborted) return;
      if (!reg) return finish(workers.controller ? new Error("Registration failed") : undefined);
      if (!reg.installing && !reg.waiting) await reg.update();
      if (signal.aborted) return;
      target = reg.installing || reg.waiting || reg.active;
      if (!target) return finish(new Error("No active service worker"));
      target.addEventListener("statechange", verify);
      workers.addEventListener("controllerchange", verify);
      verify();
    }).catch(finish);
  });
}

// The foreground page owns the reload decision. Another tab might be editing.
export function watchForUpdates({ blocked, masked }, win = window) {
  const { document, navigator } = win;
  const current = document.querySelector('meta[name="app-version"]')?.content;
  const workers = navigator.serviceWorker;
  let registration, checking = false, pending = false, reloading = false;

  function register() {
    if (!workers || registration) return;
    registration = workers.register("/sw.js", { updateViaCache: "none" })
      .catch(() => { registration = undefined; });
  }

  function visible() {
    return !reloading && !document.hidden && navigator.onLine !== false;
  }

  async function check() {
    if (!visible() || checking || !releaseId.test(current)) return;
    checking = true;
    register();
    const controller = new AbortController();
    const timeout = win.setTimeout(() => controller.abort(), 12_000);
    const options = { cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal };
    try {
      const marker = await win.fetch("/version.json", options);
      if (!marker.ok) return;
      const { version } = await marker.json();
      pending = typeof version === "string" && releaseId.test(version) && current !== version;
      if (!pending || !visible()) return;
      if (blocked()) return;

      // During rollout, wait until the same release is available at the edge.
      const html = await win.fetch("/", options);
      if (!html.ok || !(await html.text()).includes(`name="app-version" content="${version}"`)) return;
      if (!registration && workers?.controller) return;
      if (registration) await waitForController(registration, workers, controller.signal);
      if (!visible() || blocked()) return;

      // History state stays in this tab, outside the URL and shared login link.
      const last = win.history.state?.goldUpdate;
      if (last?.from === current && last.to === version && Date.now() - last.at < 5 * interval) return;
      const goldUpdate = { from: current, to: version, at: Date.now(), masked: masked() };
      win.history.replaceState({ ...win.history.state, goldUpdate }, "");
      reloading = true;
      win.location.reload();
    } catch {
      // Offline, a timed-out request, or a partial deploy: retry when reachable.
    } finally {
      win.clearTimeout(timeout);
      checking = false;
    }
  }

  function retry() {
    if (pending && !blocked()) void check();
  }

  // An installed app may be suspended on iOS for several releases.
  document.addEventListener("visibilitychange", check);
  win.addEventListener("pageshow", check);
  win.addEventListener("online", check);
  workers?.addEventListener("controllerchange", check);
  win.setInterval(check, interval);
  void check();
  return { retry };
}
