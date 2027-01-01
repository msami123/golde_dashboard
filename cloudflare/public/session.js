// The Worker checks the signed, absolute deadline on every private request.
// This timer also clears the visible page without waiting for a request.
export function sessionClock(onExpire) {
  let expires = 0, wallDeadline = 0, monotonicDeadline = 0, timer;
  function clear() {
    clearTimeout(timer);
    expires = wallDeadline = monotonicDeadline = 0;
  }
  function remaining() {
    return Math.min(wallDeadline - Date.now(), monotonicDeadline - performance.now());
  }
  function check() {
    if (!expires || remaining() > 0) return true;
    clear();
    onExpire();
    return false;
  }
  function tick() {
    if (check() && expires) timer = setTimeout(tick, Math.max(1, remaining()));
  }
  function accept({expires_at, server_time}, received) {
    if (!Number.isSafeInteger(expires_at) || !Number.isSafeInteger(server_time)) return false;
    const budget = expires_at * 1000 - server_time;
    if (budget <= 0 || budget > 30 * 60 * 1000 || (expires && expires !== expires_at)) return false;
    // Do not depend on the phone's wall clock agreeing with the server.
    // A resume check can shorten the visible session but never renew it.
    const mono = received + budget;
    const wall = Date.now() + mono - performance.now();
    monotonicDeadline = expires ? Math.min(monotonicDeadline, mono) : mono;
    wallDeadline = expires ? Math.min(wallDeadline, wall) : wall;
    expires = expires_at;
    clearTimeout(timer);
    tick();
    return Boolean(expires);
  }
  return { accept, check, clear };
}
