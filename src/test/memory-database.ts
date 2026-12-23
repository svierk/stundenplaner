import { DatabaseSync } from "node:sqlite";
import migrationSource from "../../src-tauri/src/db.rs?raw";

type Values = Parameters<ReturnType<DatabaseSync["prepare"]>["run"]>;

/** The SQL of all migrations of the app, in order. */
const migrations = [
  ...migrationSource
    .slice(0, migrationSource.indexOf("pub async fn reconcile_migrations"))
    .matchAll(/\bsql: "([^"]*)"/g),
].map((match) => match[1]);

const sqlite = new DatabaseSync(":memory:");
migrations.forEach((sql) => sqlite.exec(sql));

/**
 * Removes all data except for the hours of the grade levels. The tables stay, because the
 * app completes them only when it connects for the first time.
 */
export function clearDatabase() {
  const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  for (const { name } of tables) {
    if (name !== "grade_level_configs") sqlite.exec(`DELETE FROM ${name}`);
  }
}

/** Replaces the SQL plugin of Tauri: `vi.mock("@tauri-apps/plugin-sql", () => import(...))`. */
const connection = {
  select: async (sql: string, values: Values = []) => sqlite.prepare(sql).all(...values),
  execute: async (sql: string, values: Values = []) => {
    const { changes, lastInsertRowid } = sqlite.prepare(sql).run(...values);
    return { rowsAffected: changes, lastInsertId: lastInsertRowid };
  },
};

export default { load: async () => connection };
