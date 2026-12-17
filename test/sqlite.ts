import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { ports } from '../src/adapters';
import type { Query, Row, Storage } from '../src/ports';

export function sqlite() {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0001_board.sql', '0002_workflow.sql', '0003_record_guards.sql']) db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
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
