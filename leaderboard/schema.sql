CREATE TABLE IF NOT EXISTS scores (
  handle TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  distance INTEGER NOT NULL CHECK (distance BETWEEN 1 AND 100000),
  coins INTEGER NOT NULL CHECK (coins BETWEEN 0 AND distance * 4)
);

CREATE INDEX IF NOT EXISTS scores_ranking ON scores (distance DESC, coins DESC, name COLLATE NOCASE);
