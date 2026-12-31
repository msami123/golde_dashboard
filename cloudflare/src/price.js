const GOLD_API_URL = "https://www.goldapi.io/api/XAU/SAR";
const GRAMS_PER_OUNCE = 31.1034768;
const MONTHLY_LIMIT = 100;
const PENDING_TIMEOUT_MS = 30_000;
const riyadh = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
});

function localDay(timestamp) {
  const parts = Object.fromEntries(riyadh.formatToParts(timestamp).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join("-");
}
const EMPTY_QUOTE = {
  current_ounce_price: 0, current_gram_price: 0, ounce_change: 0,
  gram_change: 0, change_pct: 0, fetched_at: null,
};

// Match Streamlit's round(float, 1), including the exact .25 midpoint.
function round(value) {
  if (Math.abs(value % 1) === 0.25) return Math.trunc(value) + Math.sign(value) * 0.2;
  return Number(value.toFixed(1));
}

function number(value) {
  return typeof value === "number" || (typeof value === "string" && value.trim())
    ? Number(value) : NaN;
}

async function requestQuote(key, fetchQuote) {
  try {
    const response = await fetchQuote(GOLD_API_URL, {
      headers: { "x-access-token": key, "Content-Type": "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      if (response.status === 401) return { error: "invalid_key" };
      if ([403, 429].includes(response.status)) return { error: "quota_exceeded" };
      return { error: "http_" + response.status };
    }

    // Whitelist price fields only. Never persist or return arbitrary provider data.
    const data = await response.json();
    const price = number(data?.price);
    const gram = data?.price_gram_24k ? number(data.price_gram_24k) : price / GRAMS_PER_OUNCE;
    const change = number(data?.ch ?? 0);
    let percent = number(data?.chp ?? 0);
    if (percent === 0 && price !== change) percent = change / (price - change) * 100;
    if (![price, gram, change, percent].every(Number.isFinite) || price <= 0 || gram <= 0 ||
        (data.currency != null && data.currency !== "SAR") || (data.metal != null && data.metal !== "XAU")) {
      return { error: "invalid_response" };
    }
    return {
      quote: {
        current_ounce_price: price, current_gram_price: gram,
        ounce_change: round(change), gram_change: round(change / GRAMS_PER_OUNCE),
        change_pct: round(percent), fetched_at: new Date(Date.now()).toISOString(),
      },
    };
  } catch (error) {
    return { error: error instanceof SyntaxError ? "invalid_response" : "network_error" };
  }
}

function result(row, month, error = row.error, fresh = false) {
  const monthTotal = row.month === month ? row.month_total : 0;
  const monthSuccess = row.month === month ? row.month_success : 0;
  const pending = row.error === "refresh_pending" && Date.now() - row.attempted_at < PENDING_TIMEOUT_MS;
  if (error === "refresh_pending" && !pending) error = "network_error";
  return {
    ...(row.quote ? JSON.parse(row.quote) : EMPTY_QUOTE),
    currency: "SAR", metal: "XAU",
    source: fresh ? "api" : row.quote ? "cache" : "none",
    stale: Boolean(error) || !row.quote,
    error,
    usage: {
      month_total: monthTotal, month_success: monthSuccess,
      month_failed: monthTotal - monthSuccess - Number(pending && row.month === month),
      all_time: row.all_time, limit: MONTHLY_LIMIT,
      last: !row.attempted_at || pending ? null : {
        at: new Date(row.attempted_at).toISOString(), endpoint: "current",
        success: !row.error, error: row.error === "refresh_pending" ? "network_error" : row.error,
      },
    },
  };
}

// GET, POST and scheduled events share one attempt per Riyadh calendar day.
// The legacy refresh argument is accepted but never overrides the daily limit.
export async function getPrice(env, _refresh = false, fetchQuote = fetch) {
  const key = env.GOLD_API_KEY?.trim();
  const read = () => env.DB.prepare("SELECT * FROM gold_price WHERE id = 1").first();
  const cached = await read();
  const now = Date.now();
  const day = localDay(now);
  const month = day.slice(0, 7);
  if (localDay(cached.attempted_at) >= day) return result(cached, month);
  if (!key) return result(cached, month, "missing_key");

  // Compare-and-set the timestamp we checked. Only one caller can advance
  // that row. A crash or provider failure still consumes today's attempt.
  const reserved = await env.DB.prepare(`
    UPDATE gold_price SET
      month_total = CASE WHEN month = ?1 THEN month_total + 1 ELSE 1 END,
      month_success = CASE WHEN month = ?1 THEN month_success ELSE 0 END,
      month = ?1, all_time = all_time + 1, attempted_at = ?2, error = 'refresh_pending'
    WHERE id = 1 AND attempted_at = ?3 AND (month <> ?1 OR month_total < ?4)
    RETURNING all_time
  `).bind(month, now, cached.attempted_at, MONTHLY_LIMIT).first();
  if (!reserved) {
    const latest = await read();
    if (localDay(latest.attempted_at) < day && latest.month === month && latest.month_total >= MONTHLY_LIMIT) {
      return result(latest, month, "quota_exceeded");
    }
    return result(latest, month);
  }

  const { quote, error } = await requestQuote(key, fetchQuote);
  // A request started before midnight cannot overwrite the next day's result.
  const updated = await env.DB.prepare(`
    UPDATE gold_price SET quote = COALESCE(?1, quote), error = ?2,
      month_success = month_success + ?3
    WHERE id = 1 AND all_time = ?4 RETURNING *
  `).bind(quote ? JSON.stringify(quote) : null, error ?? null, Number(Boolean(quote)), reserved.all_time).first();
  return updated ? result(updated, month, error ?? null, Boolean(quote))
    : result(await read(), localDay(Date.now()).slice(0, 7));
}
