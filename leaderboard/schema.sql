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
CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  access_hash TEXT NOT NULL UNIQUE,
  created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS player_sessions (
  token_hash TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id),
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS player_sessions_expiry ON player_sessions(expires);
CREATE TABLE IF NOT EXISTS verified_runs (
  id TEXT PRIMARY KEY,
  ticket_hash TEXT NOT NULL UNIQUE,
  player_id TEXT REFERENCES players(id),
  name TEXT NOT NULL,
  tick INTEGER NOT NULL,
  state TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'camp', 'over', 'abandoned')),
  distance INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL DEFAULT 0,
  started INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  last_chunk TEXT
);
CREATE INDEX IF NOT EXISTS verified_runs_rank ON verified_runs(status, distance DESC, coins DESC, updated, id);
CREATE INDEX IF NOT EXISTS verified_runs_player ON verified_runs(player_id, updated DESC);
CREATE INDEX IF NOT EXISTS verified_runs_expiry ON verified_runs(status, updated);
