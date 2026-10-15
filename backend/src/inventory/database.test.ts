import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeInventory, withInventoryContext } from './database';
import { readQuantity, toMilli, validateLegacyQuantity } from './quantity';

let db: Database.Database;
beforeEach(() => { db = new Database(':memory:'); db.exec(schema); });
afterEach(() => db.close());

describe('quantity compatibility', () => {
  it('uses exact thousandths and never converts boxes into pills', () => {
    expect(toMilli('0.123')).toBe(123);
    expect(readQuantity('20粒')).toEqual({ milli: 20000, unit: '粒' });
    expect(readQuantity('一盒约20粒')).toBeNull();
    expect(readQuantity('1盒')).toEqual({ milli: 1000, unit: '盒' });
  });
  it.each(['-1', 'NaN', 'Infinity', '0.0001', '100000000000000'])('rejects invalid amount %s', (value) => {
    expect(() => toMilli(value)).toThrow();
  });
  it('rejects new negative legacy stock but preserves complex text', () => {
    expect(() => validateLegacyQuantity('-2片')).toThrow();
    expect(() => validateLegacyQuantity('约一盒')).not.toThrow();
  });
});

describe('inventory migration and trigger coverage', () => {
  it('retains legacy text and seeds an opening snapshot once', () => {
    db.prepare('INSERT INTO medicines(name,quantity) VALUES(?,?)').run('旧药', '约半盒');
    initializeInventory(db);
    initializeInventory(db);
    expect(db.prepare('SELECT quantity FROM medicines').get()).toEqual({ quantity: '约半盒' });
    expect(db.prepare('SELECT type,after_milli FROM inventory_entries').all()).toEqual([{ type: 'opening', after_milli: null }]);
  });
  it('records create/update/delete and preserves history after deletion', () => {
    initializeInventory(db);
    withInventoryContext(db, { source: 'mcp', reason: '购买' }, () => {
      db.prepare("INSERT INTO medicines(name,quantity) VALUES('布洛芬','20片')").run();
      db.prepare("UPDATE medicines SET quantity='18片' WHERE id=1").run();
      db.prepare('DELETE FROM medicines WHERE id=1').run();
    });
    const rows = db.prepare('SELECT source, delta_milli FROM inventory_entries ORDER BY rowid').all();
    expect(rows).toEqual([{ source: 'mcp', delta_milli: 20000 }, { source: 'mcp', delta_milli: -2000 }, { source: 'mcp', delta_milli: -18000 }]);
    expect(() => db.exec('DELETE FROM inventory_entries')).toThrow('immutable');
    expect(() => db.exec("UPDATE inventory_entries SET reason='覆盖'")).toThrow('immutable');
  });
  it('rolls back medicines and events together', () => {
    initializeInventory(db);
    expect(() => db.transaction(() => {
      db.exec("INSERT INTO medicines(name,quantity) VALUES('测试','2片')");
      throw new Error('failure');
    })()).toThrow();
    expect(db.prepare('SELECT COUNT(*) n FROM medicines').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) n FROM inventory_entries').get()).toEqual({ n: 0 });
  });
});
