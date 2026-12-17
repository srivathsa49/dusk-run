CREATE TABLE IF NOT EXISTS scores (
  handle TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  distance INTEGER NOT NULL CHECK (distance BETWEEN 1 AND 100000),
  coins INTEGER NOT NULL CHECK (coins BETWEEN 0 AND distance * 4)
);

CREATE INDEX IF NOT EXISTS scores_ranking ON scores (distance DESC, coins DESC, name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  distance INTEGER NOT NULL CHECK (distance BETWEEN 0 AND 2147483647),
  coins INTEGER NOT NULL CHECK (coins BETWEEN 0 AND 2147483647),
  created INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS runs_ranking ON runs (distance DESC, coins DESC, created, id);

CREATE TABLE IF NOT EXISTS run_starts (
  id TEXT PRIMARY KEY,
  started INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS run_starts_expiry ON run_starts (started);

INSERT OR IGNORE INTO runs (id, name, distance, coins, created)
SELECT 'legacy:' || handle, name, distance, coins, 0 FROM scores;
