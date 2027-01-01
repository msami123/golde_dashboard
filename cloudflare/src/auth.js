const encoder = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
// Absolute lifetime in seconds. Reads and credential rotation never extend it.
const lifetime = 30 * 60;

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function publicUser(user) {
  return user ? { id: user.id, username: user.username, is_admin: Boolean(user.is_admin) } : null;
}

function key(env) {
  if (typeof env.SESSION_SECRET !== "string" || env.SESSION_SECRET.trim().length < 32) {
    throw new ApiError(503, "unavailable");
  }
  return crypto.subtle.importKey("raw", encoder.encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function cookieConfig(request) {
  const { protocol, hostname } = new URL(request.url);
  if (protocol === "https:") return { name: "__Host-gold_session", secure: "; Secure" };
  if (["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return { name: "gold_local", secure: "" };
  throw new ApiError(403, "forbidden");
}

function setCookie(request, value, maxAge) {
  const { name, secure } = cookieConfig(request);
  return name + "=" + value + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" + maxAge + secure;
}

function parseCookie(request) {
  const { name } = cookieConfig(request);
  const item = request.headers.get("Cookie")?.split(";").map(s => s.trim()).find(s => s.startsWith(name + "="));
  const parts = /^([0-9a-f-]{36})\.([A-Za-z0-9+/]{43}=)$/.exec(item?.slice(name.length + 1));
  if (!parts) return null;
  return { token: parts[1], signature: Uint8Array.from(atob(parts[2]), c => c.charCodeAt(0)) };
}

// D1 stores only the random session identifier. The signature also binds the
// session to the backend and exact password hash, including after ID reuse.
function payload(env, token, user, expiry) {
  return encoder.encode(JSON.stringify([
    // The new domain also invalidates every legacy 30-day signature.
    "session-v2", env.DATABASE_URL ? "neon" : "d1", token, user.id, user.password_hash, expiry,
  ]));
}

async function startSession(request, env, user, expires) {
  const issued = now();
  expires ??= issued + lifetime;
  const token = crypto.randomUUID();
  const remaining = expires - issued;
  if (remaining <= 0 || remaining > lifetime) throw new ApiError(401, "unauthorized");
  const sig = await crypto.subtle.sign("HMAC", await key(env), payload(env, token, user, expires));
  const value = token + "." + btoa(String.fromCharCode(...new Uint8Array(sig)));
  const cookie = setCookie(request, value, remaining);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_sessions WHERE expires_at <= ? OR expires_at > ?").bind(issued, issued + lifetime),
    env.DB.prepare("INSERT INTO auth_sessions(token, user_id, expires_at) VALUES (?, ?, ?)").bind(token, user.id, expires),
  ]);
  return { cookie, expires };
}

export async function currentSession(request, env, store) {
  const session = parseCookie(request);
  if (!session) return null;
  const row = await env.DB.prepare(
    "SELECT user_id, expires_at FROM auth_sessions WHERE token = ? AND expires_at > ?"
  ).bind(session.token, now()).first();
  if (!row || row.expires_at > now() + lifetime) return null;
  const user = await store.getUserById(row.user_id);
  if (!user) return null;
  const ok = await crypto.subtle.verify("HMAC", await key(env), session.signature,
    payload(env, session.token, user, row.expires_at));
  return ok && row.expires_at > now() ? { user, expires: row.expires_at } : null;
}

export async function endSession(request, env) {
  const session = parseCookie(request);
  if (session) await env.DB.prepare("DELETE FROM auth_sessions WHERE token = ?").bind(session.token).run();
  return setCookie(request, "", 0);
}

function username(value) {
  const name = typeof value === "string" && value.trim().toLowerCase();
  if (!name || name.length > 100 || /[\x00-\x1f\x7f]/.test(name)) throw new ApiError(400, "invalid_username");
  return name;
}

function password(value, creating = false) {
  if (typeof value !== "string" || !value || value.includes("\0")) throw new ApiError(400, "invalid_request");
  if (creating && [...value].length < 6) throw new ApiError(400, "password_too_short");
  if (encoder.encode(value).length > 72) throw new ApiError(400, "password_too_long");
  return value;
}

// Reserve the attempt atomically before running bcrypt. The database only
// sees keyed identifiers, never the source IP, username or attempted password.
async function reserveAttempt(request, env, name) {
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const signingKey = await key(env);
  async function bucket(value) {
    const result = await crypto.subtle.sign("HMAC", signingKey, encoder.encode("limit:" + value));
    return btoa(String.fromCharCode(...new Uint8Array(result)));
  }
  const byIp = await bucket(ip);
  const byAccount = await bucket(ip + "\n" + name);
  const time = now();
  const bump = (id, limit) => env.DB.prepare(
    "INSERT INTO auth_limits(bucket, expires_at, attempts) VALUES (?, ?, 1) " +
    "ON CONFLICT(bucket) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ? RETURNING attempts"
  ).bind(id, time + 900, limit);
  const [, network, account] = await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_limits WHERE expires_at <= ?").bind(time),
    bump(byIp, 40), bump(byAccount, 6),
  ]);
  if (!network.results.length || !account.results.length) throw new ApiError(429, "too_many_attempts");
  return () => env.DB.prepare("DELETE FROM auth_limits WHERE bucket = ?").bind(byAccount).run();
}

export async function login(request, env, store, data) {
  const name = username(data.username);
  const input = password(data.password);
  const clear = await reserveAttempt(request, env, name);
  const user = await store.getUserByName(name);
  if (!user) {
    // Keep an unknown username from returning significantly faster.
    await store.hashPassword(input);
    throw new ApiError(401, "invalid_credentials");
  }
  if (!await store.verifyPassword(input, user.password_hash)) throw new ApiError(401, "invalid_credentials");
  await clear();
  return { user, ...await startSession(request, env, user) };
}

export async function updatePassword(request, env, store, { user, expires }, data) {
  const current = password(data.current_password);
  const next = password(data.new_password, true);
  const clear = await reserveAttempt(request, env, user.username);
  if (!await store.verifyPassword(current, user.password_hash)) throw new ApiError(400, "invalid_credentials");
  const hash = await store.hashPassword(next);
  if (expires <= now()) throw new ApiError(401, "unauthorized");
  if (!await store.changePassword(user.id, hash, user.password_hash)) throw new ApiError(401, "unauthorized");
  await clear();
  await env.DB.prepare("DELETE FROM auth_sessions WHERE user_id = ?").bind(user.id).run();
  return startSession(request, env, { ...user, password_hash: hash }, expires);
}

export async function newUser(store, data) {
  const name = username(data.username);
  const input = password(data.password, true);
  const { is_admin = false } = data;
  if (typeof is_admin !== "boolean") throw new ApiError(400, "invalid_request");
  try {
    return await store.addUser({ username: name, password_hash: await store.hashPassword(input), is_admin });
  } catch (error) {
    if (error.message === "username_taken") throw new ApiError(409, "username_taken");
    throw error;
  }
}
