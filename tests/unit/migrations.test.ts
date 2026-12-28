import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The migration folder has to stay applicable in one pass, in order.
 *
 * drizzle's migrator compares each journal entry's `when` against the newest
 * `created_at` it has recorded, so a single out-of-order `when` silently hides
 * every migration after it: the app then starts against a schema that is missing
 * tables and columns. A hand-edited journal did exactly that once, which is why
 * these checks exist.
 */
const FOLDER = join(process.cwd(), 'drizzle');

interface JournalEntry {
  readonly idx: number;
  readonly when: number;
  readonly tag: string;
}

const journal = JSON.parse(readFileSync(join(FOLDER, 'meta', '_journal.json'), 'utf8')) as {
  entries: JournalEntry[];
};

/** The first migration that has to survive being applied twice. */
const IDEMPOTENT_FROM = 27;

const migrationFiles = readdirSync(FOLDER)
  .filter((name) => name.endsWith('.sql'))
  .sort();

describe('drizzle journal', () => {
  it('numbers its entries from zero without gaps', () => {
    expect(journal.entries.map((entry) => entry.idx)).toEqual(journal.entries.map((_, index) => index));
  });

  it('stamps every entry later than the one before it', () => {
    for (let index = 1; index < journal.entries.length; index += 1) {
      const previous = journal.entries[index - 1]!;
      const current = journal.entries[index]!;
      expect(
        current.when,
        `${current.tag} (${current.when}) must be later than ${previous.tag} (${previous.when})`,
      ).toBeGreaterThan(previous.when);
    }
  });

  it('has a file for every entry and an entry for every file', () => {
    const tags = journal.entries.map((entry) => `${entry.tag}.sql`).sort();
    expect(tags).toEqual(migrationFiles);
  });
});

describe('migrations from 0027 on', () => {
  const late = migrationFiles.filter((name) => Number(name.slice(0, 4)) >= IDEMPOTENT_FROM);

  it('covers the migrations this suite is about', () => {
    expect(late.length).toBeGreaterThanOrEqual(5);
  });

  it.each(late)('%s can be applied twice', (name) => {
    const sql = readFileSync(join(FOLDER, name), 'utf8');
    // A bare CREATE TYPE fails the second time; a bare ADD CONSTRAINT does too.
    expect(sql).not.toMatch(/^CREATE TYPE/m);
    expect(sql).not.toMatch(/^ALTER TABLE .* ADD CONSTRAINT/m);
    // Tables, indexes and columns are created only when they are missing.
    for (const match of sql.matchAll(/CREATE (?:UNIQUE )?TABLE "([^"]+)"/g)) {
      expect(sql, `${match[1]} must be created with IF NOT EXISTS`).toContain(
        `CREATE TABLE IF NOT EXISTS "${match[1]}"`,
      );
    }
    for (const match of sql.matchAll(/CREATE (?:UNIQUE )?INDEX "([^"]+)"/g)) {
      expect(sql, `${match[1]} must be created with IF NOT EXISTS`).toContain(
        `CREATE INDEX IF NOT EXISTS "${match[1]}"`,
      );
    }
    for (const match of sql.matchAll(/ADD COLUMN "([^"]+)"/g)) {
      expect(sql, `${match[1]} must be added with IF NOT EXISTS`).toContain(
        `ADD COLUMN IF NOT EXISTS "${match[1]}"`,
      );
    }
  });
});
