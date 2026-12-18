const { DatabaseSync } = require("node:sqlite");
const { readFileSync } = require("node:fs");
const path = require("node:path");

function createTestDatabase() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(path.join(__dirname, "../leaderboard/schema.sql"), "utf8"));

  const env = {
    GAME_ORIGIN: "https://srivathsa49.github.io",
    REQUEST_LIMIT: { limit: async () => ({ success: true }) },
    DB: {
      prepare: query => ({
        query, args: [],
        bind(...args) {
          return { query, args, run: async () => db.prepare(query).run(...args) };
        }
      }),
      batch: async statements => {
        db.exec("BEGIN");
        try {
          const results = statements.map(({ query, args }) => {
            const statement = db.prepare(query);
            return query.startsWith("SELECT") ? { results: statement.all(...args) } : statement.run(...args);
          });
          db.exec("COMMIT");
          return results;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      }
    }
  };
  return { db, env };
}

module.exports = { createTestDatabase };
