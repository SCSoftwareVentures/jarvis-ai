import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";

const migrationDir = new URL("../../migrations/",import.meta.url);
const sql = url => readFileSync(url,"utf8");
export const legacySql = sql(new URL("legacy.sql",import.meta.url));
export const migrations = readdirSync(migrationDir).filter(name=>name.endsWith(".sql")).sort()
  .map(name=>sql(new URL(name,migrationDir)));

function statement(database,text,args = []) {
  const run = () => ({success:true,results:database.prepare(text).all(...args).map(row=>({...row}))});
  return {
    bind(...bindings) { return statement(database,text,bindings); },
    async first(column) {
      const row = database.prepare(text).get(...args);
      return row ? (column ? row[column] ?? null : {...row}) : null;
    },
    async run() { return run(); },
    async all() { return run(); },
    runInsideBatch:run,
  };
}

export function localLedger({ path = ":memory:", v2 = true } = {}) {
  const database = new DatabaseSync(path);
  database.exec("PRAGMA foreign_keys=ON");
  if (!database.prepare("SELECT 1 FROM sqlite_schema WHERE name='control'").get()) database.exec(legacySql);
  if (v2 && !database.prepare("SELECT 1 FROM sqlite_schema WHERE name='v2_event'").get()) {
    database.exec("BEGIN IMMEDIATE");
    try {
      for (const migration of migrations) database.exec(migration);
      database.exec("COMMIT");
    } catch (error) { database.exec("ROLLBACK"); throw error; }
  }
  return {
    database,
    close:()=>database.close(),
    prepare:text=>statement(database,text),
    async batch(statements) {
      database.exec("BEGIN IMMEDIATE");
      try {
        const result = statements.map(stmt=>stmt.runInsideBatch());
        database.exec("COMMIT");
        return result;
      } catch (error) { database.exec("ROLLBACK"); throw error; }
    },
  };
}
