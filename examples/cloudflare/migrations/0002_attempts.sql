-- Rate limit counts, one database for every isolate and every location.
CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS attempts_reset_at ON attempts (reset_at);
