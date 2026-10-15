import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeInventory } from './database';
import { commitOperation, getHistory, previewOperation } from './service';

it('migrates an old file without losing text and restores a pre-migration SQLite snapshot', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'medkit-v1-migration-'));
  const filename = path.join(dir, 'old.db'), snapshot = path.join(dir, 'backup.db');
  let db: Database.Database | undefined;
  try {
    db = new Database(filename); db.exec(schema); db.pragma('journal_mode=WAL');
    db.exec("INSERT INTO medicines(name,quantity) VALUES('旧记录','约半盒')");
    await db.backup(snapshot);
    initializeInventory(db);
    expect(getHistory(db).entries[0].quantity_after).toBe('约半盒');
    const p = previewOperation(db, { type: 'stock', medicineId: 1, mode: 'set', amount: '8', unit: '片', reason: '首次盘点' });
    commitOperation(db, p.id, true); db.close();
    db = new Database(filename); initializeInventory(db);
    expect(getHistory(db).total).toBe(2);
    expect(commitOperation(db, p.id, true).medicine?.quantity).toBe('8片');
    expect(getHistory(db).total).toBe(2);
    const old = new Database(snapshot, { readonly: true });
    try {
      expect(old.prepare('SELECT quantity FROM medicines').get()).toEqual({ quantity: '约半盒' });
      expect(old.prepare("SELECT 1 FROM sqlite_master WHERE name='inventory_entries'").get()).toBeUndefined();
      expect(old.pragma('integrity_check', { simple: true })).toBe('ok');
    } finally { old.close(); }
  } finally { db?.close(); await rm(dir, { recursive: true, force: true }); }
});
