-- Anonymous notes and drawings. Nothing is public until status = 'approved' AND may_publish = 1.
CREATE TABLE IF NOT EXISTS notes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  INTEGER NOT NULL,              -- unix ms
  body        TEXT,                          -- up to 500 characters
  drawing     BLOB,                          -- PNG bytes
  status      TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | spam
  may_publish INTEGER NOT NULL DEFAULT 0,    -- sender ticked "you can post this"
  country     TEXT,                          -- two-letter code from Cloudflare, shown only to you
  spam_reason TEXT
);
CREATE INDEX IF NOT EXISTS notes_status ON notes (status, created_at);

-- Rate limiting for notes. key is a salted hash of the sender's IP, never the IP itself.
CREATE TABLE IF NOT EXISTS note_rate (
  key TEXT NOT NULL,
  at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS note_rate_key ON note_rate (key, at);

-- Daily unique visitors per country. No IPs, no cookies.
CREATE TABLE IF NOT EXISTS visits (
  day     TEXT NOT NULL,   -- YYYY-MM-DD in your time zone
  country TEXT NOT NULL,
  n       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, country)
);

-- Salted hashes used only to count a visitor once per day; deleted after two days.
CREATE TABLE IF NOT EXISTS visit_seen (
  day  TEXT NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (day, hash)
);

-- Heart rate, stored only as daily totals. Individual readings and their times are not kept.
CREATE TABLE IF NOT EXISTS heart_daily (
  day        TEXT PRIMARY KEY,
  sum        REAL NOT NULL,
  n          INTEGER NOT NULL,
  min        REAL,
  max        REAL,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);
