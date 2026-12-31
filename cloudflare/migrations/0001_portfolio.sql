-- Empty schema matching the three models in db/models.py. No user data or seed accounts.
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE gold_bars (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purchase_date TEXT NOT NULL,
  purchase_price REAL NOT NULL CHECK (purchase_price >= 0),
  grams REAL NOT NULL CHECK (grams > 0),
  bar_type TEXT NOT NULL,
  ownership_percentage REAL NOT NULL DEFAULT 100 CHECK (ownership_percentage BETWEEN 1 AND 100),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX gold_bars_owner ON gold_bars(owner_id);

CREATE TABLE ownership_participants (
  id INTEGER PRIMARY KEY,
  gold_bar_id INTEGER NOT NULL REFERENCES gold_bars(id) ON DELETE CASCADE,
  participant_name TEXT NOT NULL,
  ownership_percentage REAL NOT NULL CHECK (ownership_percentage BETWEEN 0 AND 100)
);
CREATE INDEX participants_bar ON ownership_participants(gold_bar_id);
