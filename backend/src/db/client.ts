import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

import { schema } from './schema';
import { initializeInventory } from '../inventory/database';
import { initializePatrol } from '../patrol/database';
import {initializeWorkflows} from '../family/workflow';
import { initializeFamily } from '../family/database';
import { initializeKnowledge } from '../knowledge/database';

export type SqliteDatabase = Database.Database;

let db: SqliteDatabase | null = null;

function ensureMedicineColumns(database: SqliteDatabase) {
  const columns = database.pragma('table_info(medicines)') as Array<{ name: string }>;
  const columnNames = new Set(columns.map((column) => column.name));

  if (!columnNames.has('brand')) {
    database.prepare('ALTER TABLE medicines ADD COLUMN brand TEXT').run();
  }
}

export function getDb(): SqliteDatabase {
  if (db) {
    return db;
  }

  const dbPath = process.env.DB_PATH || './data/medicine.db';
  const fullPath = path.isAbsolute(dbPath) ? dbPath : path.resolve(process.cwd(), dbPath);

  fs.mkdirSync(path.dirname(fullPath), { recursive: true, mode: 0o700 });

  db = new Database(fullPath);
  fs.chmodSync(fullPath,0o600);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(schema);
  ensureMedicineColumns(db);
  initializeInventory(db, process.env.MEDKIT_ENTRY_POINT === 'mcp' ? 'mcp' : 'http');
  initializePatrol(db);
  initializeKnowledge(db);
  initializeFamily(db);
  initializeWorkflows(db);

  return db;
}
