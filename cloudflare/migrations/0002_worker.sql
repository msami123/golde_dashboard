-- Session proofs and rate limits never contain plaintext credentials.
CREATE TABLE auth_limits (bucket TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL);
CREATE INDEX auth_limits_expiry ON auth_limits(expires_at);
CREATE TABLE auth_sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX auth_sessions_expiry ON auth_sessions(expires_at);
CREATE INDEX auth_sessions_user ON auth_sessions(user_id);
CREATE TABLE gold_price (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  quote TEXT,
  month TEXT NOT NULL DEFAULT '',
  month_total INTEGER NOT NULL DEFAULT 0,
  month_success INTEGER NOT NULL DEFAULT 0,
  all_time INTEGER NOT NULL DEFAULT 0,
  attempted_at INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
INSERT INTO gold_price (id) VALUES (1);
