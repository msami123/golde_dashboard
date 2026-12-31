// Service-to-service requests can read only the current quote. Never send the
// provider's API key to the browser or put credentials in a URL.
const utf8 = new TextEncoder();
const timestamp = () => Math.floor(Date.now() / 1000);
const message = stamp => utf8.encode("gold-price:v1:" + stamp);

function signatureKey(env, usage) {
  return crypto.subtle.importKey("raw", utf8.encode(env.GOLD_API_KEY.trim()),
    { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

export async function signedPriceRead(request, env) {
  const stamp = request.headers.get("X-Gold-Timestamp");
  const proof = request.headers.get("X-Gold-Signature");
  if (!env.GOLD_API_KEY?.trim() || !/^\d{10}$/.test(stamp) || !/^[a-f0-9]{64}$/.test(proof) ||
      Math.abs(timestamp() - Number(stamp)) > 120) return false;
  const bytes = Uint8Array.from(proof.match(/../g), b => parseInt(b, 16));
  return crypto.subtle.verify("HMAC", await signatureKey(env, "verify"), bytes, message(stamp));
}

// Local development with live credentials shares production's daily budget.
// Isolated test environments without a configured origin keep using local D1.
export async function readProductionPrice(env) {
  const stamp = String(timestamp());
  const proof = await crypto.subtle.sign("HMAC", await signatureKey(env, "sign"), message(stamp));
  const response = await fetch(new URL("/api/price", env.GOLD_ORIGIN), {
    headers: {
      "X-Gold-Timestamp": stamp,
      "X-Gold-Signature": Array.from(new Uint8Array(proof), b => b.toString(16).padStart(2,"0")).join(""),
    },
    redirect: "manual", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("price_unavailable");
  return response.json();
}
