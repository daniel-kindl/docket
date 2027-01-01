// What an update of an old database must keep: each row of each table.
import type Database from 'better-sqlite3';
import { expect } from 'vitest';

/** These hold other things after the update, which the tests of the update from 0.3 prove. */
const REPLACED = [
  // The one order (SPEC.md, R-087).
  'projects.position',
  'tasks.returned',
  // The one flow (SPEC.md, R-090).
  'claims.active_category',
  'claims.end_reason',
  'moves.submission',
  'notes.row',
  'projects.agents_complete',
  'tasks.category',
  'tasks.failed_reviews',
  'tasks.status',
];
const GONE = [
  'handovers',
  'questions',
  'reviews',
  'statuses',
  'submission_pulls',
  'submissions',
  'views',
];
/** A part of the rows is left, or there are more. */
const KEPT_IN_PART: Record<string, string> = {
  changes: "field <> 'status'",
  moves: "actor <> 'system'",
  notes: "kind = 'progress' OR kind = 'release'",
  time_entries: "kind <> 'waiting'",
};

/** Compares the rows of the old database with the ones after the update. */
export function expectSameRows(
  before: Database.Database,
  after: Database.Database,
  { without = '' } = {},
): void {
  const tables = before
    .prepare<[], string>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
       AND name NOT IN ('settings', 'sessions', 'login_failures', 'keys') ${without}`,
    )
    .pluck()
    .all();
  expect(tables.length).toBeGreaterThan(15);
  for (const table of tables.filter((name) => !GONE.includes(name))) {
    const columns = before
      .prepare<[string], string>('SELECT name FROM pragma_table_info(?)')
      .pluck()
      .all(table)
      .filter((column) => !REPLACED.includes(`${table}.${column}`))
      .map((column) => `"${column}"`)
      .join(', ');
    const rows = `SELECT ${columns} FROM ${table} WHERE ${KEPT_IN_PART[table] ?? 'true'} ORDER BY rowid`;
    expect(after.prepare(rows).all(), table).toEqual(before.prepare(rows).all());
  }
}
