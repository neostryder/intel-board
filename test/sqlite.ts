import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { ports } from '../src/adapters';
import type { Query, Row, Storage } from '../src/ports';

export const migrations = readdirSync(new URL('../migrations/', import.meta.url)).filter(file => file.endsWith('.sql')).sort();

export function sqlite(files = migrations) {
  const db = new DatabaseSync(':memory:');
  for (const file of files) db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  const storage: Storage = {
    async all<T extends Row>(query: Query) {
      return db.prepare(query.sql).all(...query.values.map(value => typeof value === 'boolean' ? Number(value) : value instanceof ArrayBuffer ? new Uint8Array(value) : value)) as T[];
    },
    async batch(queries) {
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const query of queries) await storage.all(query);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, storage };
}
export const testStorage = sqlite();
ports.storage.register('sqlite', () => testStorage.storage);
