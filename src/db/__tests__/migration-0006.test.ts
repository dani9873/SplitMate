/// <reference types="node" />
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { drizzle } from 'drizzle-orm/sql-js';
import { migrate } from 'drizzle-orm/sql-js/migrator';
import initSqlJs, { type Database } from 'sql.js';

import { schema } from '../schema';

const MIGRATIONS = path.join(__dirname, '..', 'migrations');
const NOW = 1_760_000_000_000;

/** Tablas con datos del usuario que la migración no puede perder ni cambiar. */
const DATA_TABLES = [
  'users',
  'groups',
  'group_members',
  'categories',
  'expenses',
  'expense_payers',
  'expense_splits',
  'transfers',
  'sync_outbox',
  'sync_conflicts',
  'local_settings',
] as const;

/** Copia de las migraciones con el diario recortado a las primeras `count`. */
function migrationsUpTo(count: number): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'splitmate-migrations-'));
  cpSync(MIGRATIONS, folder, { recursive: true });
  const journalPath = path.join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: unknown[] };
  journal.entries = journal.entries.slice(0, count);
  writeFileSync(journalPath, JSON.stringify(journal));
  return folder;
}

const rows = (sqlite: Database, sql: string) => sqlite.exec(sql)[0]?.values ?? [];

/**
 * Una base de la Fase 4b: un grupo al día, un gasto editado sin subir (con su envío en vuelo), una
 * transferencia nueva sin subir, un borrador, un cursor a mitad de una descarga por páginas y otro
 * normal.
 */
function seedPhase4bData(sqlite: Database) {
  const run = (sql: string, params: (string | number | null)[] = []) => sqlite.run(sql, params);
  run(`INSERT INTO users (id, created_at, updated_at, display_name) VALUES ('u1', ?, ?, 'Ana')`, [
    NOW,
    NOW,
  ]);
  run(`INSERT INTO local_settings (key, value, updated_at) VALUES ('profile.userId', 'u1', ?)`, [
    NOW,
  ]);
  run(
    `INSERT INTO groups (id, created_at, updated_at, name, currency, created_by,
       version, synced_version, server_version)
     VALUES ('g1', ?, ?, 'Viaje', 'USD', 'u1', 2, 2, 2)`,
    [NOW, NOW],
  );
  for (const [id, name] of [
    ['m1', 'Ana'],
    ['m2', 'Beto'],
  ] as const) {
    run(
      `INSERT INTO group_members (id, created_at, updated_at, group_id, display_name,
         version, synced_version, server_version)
       VALUES (?, ?, ?, 'g1', ?, 1, 1, 1)`,
      [id, NOW, NOW, name],
    );
  }
  run(
    `INSERT INTO expenses (id, created_at, updated_at, group_id, group_currency, kind, title, amount,
       currency, group_amount, split_method, occurred_on, version, synced_version, server_version)
     VALUES ('e1', ?, ?, 'g1', 'USD', 'expense', 'Cena sin subir', 3000, 'USD', 3000, 'equal',
       '2026-10-09', 2, 1, 1)`,
    [NOW, NOW],
  );
  run(
    `INSERT INTO expense_payers (id, created_at, updated_at, expense_id, member_id, amount,
       group_amount, version, synced_version)
     VALUES ('p1', ?, ?, 'e1', 'm1', 3000, 3000, 1, 0)`,
    [NOW, NOW],
  );
  run(
    `INSERT INTO expense_splits (id, created_at, updated_at, expense_id, member_id, amount,
       group_amount, version, synced_version)
     VALUES ('s1', ?, ?, 'e1', 'm2', 3000, 3000, 1, 0)`,
    [NOW, NOW],
  );
  run(
    `INSERT INTO transfers (id, created_at, updated_at, group_id, group_currency, from_member_id,
       to_member_id, amount, currency, group_amount, occurred_on, version, synced_version)
     VALUES ('t1', ?, ?, 'g1', 'USD', 'm2', 'm1', 500, 'USD', 500, '2026-10-09', 1, 0)`,
    [NOW, NOW],
  );
  run(
    `INSERT INTO sync_outbox (id, entity, entity_id, group_id, base, data, created_at)
     VALUES ('o1', 'expense', 'e1', 'g1', 1, '{"title":"Cena sin subir"}', ?)`,
    [NOW],
  );
  run(
    `INSERT INTO sync_conflicts (id, entity, entity_id, group_id, reason, data, created_at)
     VALUES ('c1', 'expense', 'e9', 'g1', 'conflict', '{"title":"Vieja"}', ?)`,
    [NOW],
  );
  run(
    `INSERT INTO sync_cursors (group_id, cursor, updated_at, round_seq, hw, after_t, after_id, staged)
     VALUES ('g1', 7, ?, 7, 12, 5, 'e1', 0)`,
    [NOW],
  );
  run(`INSERT INTO sync_cursors (group_id, cursor, updated_at) VALUES ('g2', 33, ?)`, [NOW]);
  run(`INSERT INTO sync_pull_pages (group_id, page, rows, created_at) VALUES ('g1', 1, '[]', ?)`, [
    NOW,
  ]);
}

async function migrateOldBase() {
  const SQL = await initSqlJs();
  const sqlite = new SQL.Database();
  sqlite.run('PRAGMA foreign_keys = ON');
  const db = drizzle(sqlite, { schema });
  const previous = migrationsUpTo(6);
  try {
    migrate(db, { migrationsFolder: previous });
  } finally {
    rmSync(previous, { recursive: true, force: true });
  }
  seedPhase4bData(sqlite);
  const oldColumns = Object.fromEntries(
    DATA_TABLES.map((table) => [
      table,
      rows(sqlite, `PRAGMA table_info(${table})`).map((column) => String(column[1])),
    ]),
  );
  const dump = (table: string) =>
    rows(sqlite, `SELECT ${(oldColumns[table] ?? []).join(', ')} FROM ${table} ORDER BY 1`);
  const snapshot = Object.fromEntries(DATA_TABLES.map((table) => [table, dump(table)]));
  migrate(db, { migrationsFolder: MIGRATIONS });
  return { sqlite, snapshot, dump };
}

describe('migración 0006 sobre una base de la Fase 4b con cambios sin subir', () => {
  it('conserva todas las filas, lo pendiente, el envío en vuelo y los borradores', async () => {
    const { sqlite, snapshot, dump } = await migrateOldBase();

    for (const table of DATA_TABLES) {
      expect(dump(table)).toEqual(snapshot[table]);
    }
    expect(rows(sqlite, `SELECT id FROM expenses WHERE version <> synced_version`)).toEqual([
      ['e1'],
    ]);
    expect(rows(sqlite, `SELECT id FROM transfers WHERE version <> synced_version`)).toEqual([
      ['t1'],
    ]);
    expect(rows(sqlite, 'PRAGMA foreign_key_check')).toEqual([]);
  });

  it('agrega el creador a gastos y transferencias, vacío en lo que ya había', async () => {
    const { sqlite } = await migrateOldBase();

    expect(rows(sqlite, `SELECT created_by FROM expenses`)).toEqual([[null]]);
    expect(rows(sqlite, `SELECT created_by FROM transfers`)).toEqual([[null]]);
  });

  it('deja los cursores en 0 y sin ronda en curso, sin borrarlos', async () => {
    const { sqlite } = await migrateOldBase();

    expect(
      rows(
        sqlite,
        `SELECT group_id, cursor, round_seq, hw, after_t, after_id, staged
         FROM sync_cursors ORDER BY group_id`,
      ),
    ).toEqual([
      ['g1', 0, null, null, null, null, 0],
      ['g2', 0, null, null, null, null, 0],
    ]);
    expect(rows(sqlite, `SELECT count(*) FROM sync_pull_pages`)).toEqual([[0]]);
  });

  it('los borradores aceptan not_allowed y siguen rechazando lo desconocido', async () => {
    const { sqlite } = await migrateOldBase();
    const insert = (id: string, reason: string) =>
      sqlite.run(
        `INSERT INTO sync_conflicts (id, entity, entity_id, group_id, reason, data, created_at)
         VALUES (?, 'expense', 'e1', 'g1', ?, '{}', ?)`,
        [id, reason, NOW],
      );

    insert('c2', 'not_allowed');

    expect(() => insert('c3', 'desconocido')).toThrow(/CHECK/i);
    expect(rows(sqlite, `SELECT count(*) FROM sync_conflicts`)).toEqual([[2]]);
  });

  it('crea el historial vacío, con una entrada por id y grupo', async () => {
    const { sqlite } = await migrateOldBase();
    const insert = (groupId: string, id: number) =>
      sqlite.run(
        `INSERT INTO history_entries (id, group_id, entity, entity_id, action, fields, changed_at,
           actor_member_id, label, changes)
         VALUES (?, ?, 'expense', 'e1', 'create', '[]', ?, NULL, '{}', NULL)`,
        [id, groupId, NOW],
      );

    expect(rows(sqlite, `SELECT count(*) FROM history_entries`)).toEqual([[0]]);
    insert('g1', 1);
    insert('g2', 1);
    expect(() => insert('g1', 1)).toThrow(/UNIQUE/i);
  });
});
