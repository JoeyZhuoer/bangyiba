import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

const migrations = new URL('../drizzle/', import.meta.url);
const execute = Symbol('execute local D1 statement');

function transaction(database, run) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

async function applyMigrations(database) {
  database.exec('CREATE TABLE IF NOT EXISTS _dev_migrations (filename TEXT PRIMARY KEY, hash TEXT NOT NULL)');
  const files = (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort();
  const migrationSql = await Promise.all(files.map(name => readFile(new URL(name, migrations), 'utf8')));
  const find = database.prepare('SELECT hash FROM _dev_migrations WHERE filename = ?');
  const save = database.prepare('INSERT INTO _dev_migrations (filename, hash) VALUES (?, ?)');

  transaction(database, () => {
    for (const [index, name] of files.entries()) {
      const sql = migrationSql[index];
      const hash = createHash('sha256').update(sql).digest('hex');
      const applied = find.get(name);
      if (applied && applied.hash !== hash) throw new Error(`Applied local migration changed: ${name}`);
      if (!applied) {
        database.exec(sql);
        save.run(name, hash);
      }
    }
  });
}

export async function openLocalD1(filename = ':memory:') {
  const database = new DatabaseSync(filename);
  try {
    database.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    await applyMigrations(database);
  } catch (error) {
    database.close();
    throw error;
  }

  const changeCount = database.prepare('SELECT total_changes() AS changes');
  const lastRowId = database.prepare('SELECT last_insert_rowid() AS id');

  function prepare(sql, values = []) {
    const statement = {
      bind(...params) {
        return prepare(sql, params.map(value => typeof value === 'boolean' ? Number(value) : value));
      },
      async first(column) {
        const row = database.prepare(sql).get(...values);
        if (!row) return null;
        if (column === undefined) return { ...row };
        if (!Object.hasOwn(row, column)) throw new Error(`Unknown D1 result column: ${column}`);
        return row[column];
      },
      async all() {
        return statement[execute]();
      },
      async run() {
        return statement[execute]();
      },
      [execute]() {
        const before = changeCount.get().changes;
        const results = database.prepare(sql).all(...values).map(row => ({ ...row }));
        return {
          success: true,
          results,
          meta: {
            changes: changeCount.get().changes - before,
            last_row_id: lastRowId.get().id,
          },
        };
      },
    };
    return statement;
  }

  return {
    prepare,
    async batch(statements) {
      return transaction(database, () => statements.map(statement => statement[execute]()));
    },
    close() {
      database.close();
    },
  };
}
