import { createStore } from "./store.js";
import { getPrice } from "./price.js";
import {
  ApiError, currentSession, endSession, login, newUser, publicUser, updatePassword,
} from "./auth.js";

function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
}

async function health(request, env) {
  if (!["GET", "HEAD"].includes(request.method)) {
    return json({ error: "method_not_allowed" }, 405, { Allow: "GET, HEAD" });
  }
  let ready = false;
  try {
    const [schema, daily] = await Promise.all([
      createStore(env).health(),
      env.DB.prepare(`SELECT id FROM gold_price WHERE id = 1
        AND NOT EXISTS (SELECT token FROM auth_sessions WHERE 0)
        AND NOT EXISTS (SELECT bucket FROM auth_limits WHERE 0)`).first(),
    ]);
    ready = Boolean(schema && daily);
  } catch {
    // Avoid leaking database errors or connection details.
  }
  const response = json({ service: "gold-project", ready }, ready ? 200 : 503);
  return request.method === "HEAD" ? new Response(null, response) : response;
}

async function readBody(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(415, "invalid_request");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, "invalid_request");
  const decoder = new TextDecoder();
  let text = "", size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 32768) {
      await reader.cancel();
      throw new ApiError(413, "invalid_request");
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const data = JSON.parse(text + decoder.decode());
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    // Malformed input gets the same response as an unexpected JSON shape.
  }
  throw new ApiError(400, "invalid_request");
}

function validateBar(data) {
  const { purchase_date, purchase_price, grams, ownership_percentage, participants = [] } = data;
  const validText = (v, max) => typeof v === "string" && !v.includes("\0") && v.trim().length <= max;
  const validNumber = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
  const date = typeof purchase_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(purchase_date)
    ? new Date(purchase_date) : null;
  if (!date || !Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1 ||
      date.toISOString().slice(0, 10) !== purchase_date ||
      !validNumber(purchase_price, 0.01, Number.MAX_SAFE_INTEGER) ||
      !validNumber(grams, 0.1, Number.MAX_SAFE_INTEGER) ||
      !validNumber(ownership_percentage, 1, 100) ||
      !validText(data.bar_type, 100) || !data.bar_type.trim() ||
      !validText(data.notes ?? "", 500) || !Array.isArray(participants)) {
    throw new ApiError(400, "invalid_bar");
  }
  const members = participants.map(person => {
    if (!validText(person?.participant_name, 100) || !person.participant_name.trim() ||
        !validNumber(person.ownership_percentage, 0, 100)) {
      throw new ApiError(400, "invalid_bar");
    }
    return { participant_name: person.participant_name.trim(), ownership_percentage: person.ownership_percentage };
  });
  const total = members.reduce((n, person) => n + person.ownership_percentage, 0);
  if (members.length && Math.abs(total - 100) > 0.010000001) {
    throw new ApiError(400, "participants_sum_error");
  }
  // Owner, IDs and roles never come from the submitted form.
  return { purchase_date, purchase_price, grams, ownership_percentage,
    bar_type: data.bar_type.trim(), notes: data.notes?.trim() || null, participants: members };
}

const allowed = {
  session: ["GET"], login: ["POST"], logout: ["POST"], password: ["POST"],
  users: ["GET", "POST"], bars: ["GET", "POST"], price: ["GET", "POST"],
  "users/:id": ["DELETE"], "bars/:id": ["PUT", "DELETE"],
};

function sessionResponse(session) {
  const body = {
    user: publicUser(session?.user),
    expires_at: session?.expires ?? null,
    server_time: Date.now(),
  };
  return json(body, 200, session?.cookie ? { "Set-Cookie": session.cookie } : {});
}

async function handle(request, env) {
  const { pathname, origin, hostname } = new URL(request.url);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(hostname);
  if (env.GOLD_ORIGIN && !local && (!env.DATABASE_URL || !env.GOLD_API_KEY?.trim() ||
      !env.SESSION_SECRET || env.SESSION_SECRET.trim().length < 32 || env.USE_PGCRYPTO !== "true")) {
    throw new ApiError(503, "unavailable");
  }
  if (pathname === "/api/health") return health(request, env);
  // The app uses fragment routing. Direct paths never carry identity or data.
  if (["GET", "HEAD"].includes(request.method) &&
      /^\/(?:account|admin|bars|home|detail|users|shared|edit|login|password|newUser|invite|analysis|forecast)(?:\/|$)/i.test(pathname)) {
    return new Response(null, { status: 302, headers: {
      Location: "/#login", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    } });
  }
  const match = /^\/api\/(session|login|logout|password|price|users|bars)(?:\/([1-9]\d*))?$/.exec(pathname);
  if (!match) throw new ApiError(404, "not_found");
  const id = match[2] && Number(match[2]);
  const route = match[1] + (id ? "/:id" : "");
  const methods = allowed[route];
  if (!methods || (id && !Number.isSafeInteger(id))) throw new ApiError(404, "not_found");
  const method = request.method;
  if (!methods.includes(method)) {
    return json({ error: "method_not_allowed" }, 405, { Allow: methods.join(", ") });
  }
  // Browser form posts and requests from sibling origins must never mutate state.
  if (method !== "GET" && request.headers.get("Origin") !== origin) throw new ApiError(403, "forbidden");

  const store = createStore(env);
  if (route === "login") {
    return sessionResponse(await login(request, env, store, await readBody(request)));
  }
  if (route === "logout") {
    const cookie = await endSession(request, env);
    return json({ ok: true }, 200, { "Set-Cookie": cookie });
  }
  const session = await currentSession(request, env, store);
  if (route === "session") return sessionResponse(session);
  if (!session) throw new ApiError(401, "unauthorized");
  const { user } = session;
  switch (route) {
    case "password": {
      const { cookie } = await updatePassword(request, env, store, session, await readBody(request));
      return json({ ok: true }, 200, { "Set-Cookie": cookie });
    }
    case "price":
      // A development D1 must never spend production's provider quota.
      return json(await getPrice(local && env.GOLD_ORIGIN ? { DB: env.DB } : env));
    case "bars":
      if (method === "GET") return json({ bars: await store.listBars(user.id) });
      return json({ bar: await store.createBar(user.id, validateBar(await readBody(request))) }, 201);
    case "bars/:id": {
      if (method === "DELETE") {
        if (!await store.deleteBar(user.id, id)) throw new ApiError(404, "not_found");
        return json({ ok: true });
      }
      const bar = await store.updateBar(user.id, id, validateBar(await readBody(request)));
      if (!bar) throw new ApiError(404, "not_found");
      return json({ bar });
    }
    case "users":
    case "users/:id":
      if (!user.is_admin) throw new ApiError(403, "forbidden");
      if (method === "GET") return json({ users: (await store.listUsers()).map(publicUser) });
      if (method === "POST") return json({ user: publicUser(await newUser(store, await readBody(request))) }, 201);
      if (id === user.id) throw new ApiError(409, "cannot_delete_self");
      if (!await store.deleteUser(id)) throw new ApiError(404, "not_found");
      await env.DB.prepare("DELETE FROM auth_sessions WHERE user_id = ?").bind(id).run();
      return json({ ok: true });
  }
}

export default {
  // Cloudflare cron uses UTC. A delayed or missed trigger is covered by the
  // first authenticated read, using the same atomic daily D1 reservation.
  async scheduled(_controller, env) {
    const price = await getPrice(env);
    if (price.error && price.error !== "refresh_pending") throw new Error("daily_quote_failed");
  },
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      if (error instanceof ApiError) return json({ error: error.message }, error.status);
      return json({ error: "unavailable" }, 503);
    }
  },
};
