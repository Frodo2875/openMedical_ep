import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeKnowledge } from './database';
import { storeDocument } from './repository';
import { previewUpload, confirmUpload } from './service';
import { fdaDocument } from './sources';
import type { TextSearchResult } from './text-search';
it('exposes six real MCP knowledge tools with shared user document provenance and explicit linking', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'medkit-v3-mcp-')), file = path.join(dir, 'test.db');
  const db = new Database(file); db.exec(schema); initializeKnowledge(db);
  const draft = previewUpload(db, { name: '布洛芬片', strength: '200mg', form: 'tablet', text: '【成分】布洛芬200mg\n【警告】请核对说明书' });
  const doc = confirmUpload(db, draft.id, { ...draft.identity, fields: draft.fields }, true); db.close();
  const client = new Client({ name: 'v3-acceptance', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', path.resolve('src/mcp-server.ts')], env: { ...process.env, DB_PATH: file }, stderr: 'pipe' }); transport.stderr?.on('data', () => {});
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map(x => x.name);
    for(const name of ['search_drug_knowledge', 'drug_knowledge_facts', 'drug_knowledge_source', 'medicine_knowledge', 'link_drug_knowledge', 'drug_knowledge_question']) expect(names).toContain(name);
    const call = async (name: string, args: Record<string, unknown>) => { const result = await client.callTool({ name, arguments: args }); expect(result.isError).not.toBe(true); return JSON.parse((result.content as { text: string }[])[0].text); };
    const p = await call('add_medicine', { name: '布洛芬片', spec: '200mg', quantity: '10片' });
    const created = await call('commit_inventory_operation', { proposalId: p.preview.id, confirmed: true });
    const state = await call('medicine_knowledge', { medicineId: created.medicine.id }); expect(state.status).toBe('unlinked');
    const { fingerprint } = await import('./service');
    const args = { medicineId: created.medicine.id, documentId: doc.id, fingerprint: fingerprint(state.medicine) };
    expect((await client.callTool({ name: 'link_drug_knowledge', arguments: { ...args, confirmed: false } })).isError).toBe(true);
    expect((await call('link_drug_knowledge', { ...args, confirmed: true })).status).toBe('linked');
    expect((await call('drug_knowledge_facts', { documentIds: [doc.id] })).documents[0].source).toBe('user');
    expect((await call('drug_knowledge_source', { id: doc.id })).sourceId).toBe(draft.id);
    expect((await call('drug_knowledge_question', { text: '这盒药的注意事项', documentIds: [doc.id], medicineId: created.medicine.id })).kind).toBe('answer');
  } finally { await client.close(); await transport.close(); await rm(dir, { recursive: true, force: true }); }
});

it('searches saved label text over real stdio without changing identity search or medicine links', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'medkit-label-mcp-'));
  const file = path.join(dir, 'test.db');
  const client = new Client({ name: 'label-text-acceptance', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['--import', 'tsx', path.resolve('src/mcp-server.ts')],
    env: { ...process.env, DB_PATH: file, AI_API_KEY: '' }, stderr: 'pipe',
  });
  transport.stderr?.on('data', () => {});

  try {
    const query = '避光保存';
    const draftText = '仅存在于未确认草稿';
    const official = fdaDocument({
      set_id: '12345678-1234-1234-1234-123456789abc', version: '3', openfda: { generic_name: ['IBUPROFEN'] },
      storage_and_handling: [`官方储存字段测试，${query}。`], warnings: [`官方警告字段测试，${query}。`],
    }, '2000-01-01T00:00:00.000Z')!;
    const identity = { name: '布洛芬' };
    const seeded = new Database(file);
    let userDoc: ReturnType<typeof confirmUpload>;
    try {
      seeded.exec(schema);
      initializeKnowledge(seeded);
      storeDocument(seeded, official);
      const draft = previewUpload(seeded, {
        name: '布洛芬片', strength: '200mg', form: 'tablet',
        text: `【储存】${'前'.repeat(100)}𠮷🙂${query}。${'后'.repeat(150)}`,
      });
      userDoc = confirmUpload(seeded, draft.id, { ...draft.identity, fields: draft.fields }, true);
      previewUpload(seeded, { name: '示例药', text: `【储存】${draftText}` });
      seeded.exec("INSERT INTO medicines(name,spec,quantity) VALUES('布洛芬片','200mg','10片')");
      const now = new Date().toISOString();
      const cached = { status: 'candidates', mode: 'online', candidates: [official], errors: [], retrievedAt: now, query: identity, notice: '隔离来源夹具' };
      seeded.prepare('INSERT INTO knowledge_cache VALUES(?,?,?)').run(JSON.stringify(identity), JSON.stringify(cached), now);
    } finally { seeded.close(); }

    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    expect(tools.find(tool => tool.name === 'search_drug_label_text')).toMatchObject({
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: { required: ['query'], properties: { query: { type: 'string', minLength: 1, maxLength: 100 } } },
    });
    const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).not.toBe(true);
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    const search = (args: Record<string, unknown>) => call<TextSearchResult>('search_drug_label_text', args);
    const identityBefore = await call('search_drug_knowledge', identity);
    expect(identityBefore).toMatchObject({ mode: 'cache', candidates: [expect.objectContaining({ id: official.id })] });

    const snapshot = () => {
      const reader = new Database(file, { readonly: true });
      try {
        return {
          medicines: reader.prepare('SELECT * FROM medicines').all(),
          links: reader.prepare('SELECT * FROM knowledge_links').all(),
          documents: reader.prepare('SELECT id,json FROM knowledge_documents ORDER BY id').all(),
          cache: reader.prepare('SELECT * FROM knowledge_cache').all(),
          history: reader.prepare('SELECT * FROM knowledge_history ORDER BY rowid').all(),
        };
      } finally { reader.close(); }
    };
    const before = snapshot();
    const all = await search({ query: ` ${query} ` });
    expect(all).toMatchObject({ query, total: 2, limit: 20, offset: 0 });
    expect(all.items.map(({ document }) => document.id)).toEqual([official.id, userDoc.id]);

    const userOnly = await search({ query, fields: ['storage'], source: 'user', limit: 1 });
    expect(userOnly).toMatchObject({ total: 1, items: [{ document: {
      id: userDoc.id, source: 'user', sourceId: userDoc.sourceId, version: userDoc.version,
      retrievedAt: userDoc.retrievedAt, stale: false,
    }, hits: [expect.objectContaining({ field: 'storage' })] }] });
    const hit = userOnly.items[0].hits[0];
    expect(hit.start).toBeGreaterThan(0);
    expect(hit.snippet).toBe(userDoc.fields.storage.slice(hit.start, hit.end));
    expect(hit.highlights.map(({ start, end }) => hit.snippet.slice(start, end))).toEqual([query]);

    const filtered = await search({ query, fields: ['warnings'], source: 'openFDA' });
    expect(filtered).toMatchObject({ total: 1, items: [{ document: {
      id: official.id, source: 'openFDA', sourceId: official.sourceId, url: official.url,
      version: '3', retrievedAt: official.retrievedAt, stale: true,
    }, hits: [expect.objectContaining({ field: 'warnings' })] }] });
    expect((await search({ query, limit: 1, offset: 1 })).items.map(({ document }) => document.id)).toEqual([userDoc.id]);
    expect(await search({ query, limit: 50, offset: 10000 })).toMatchObject({ total: 2, items: [] });
    expect(await search({ query, fields: null, source: null, limit: null, offset: null })).toEqual(all);
    expect(await search({ query, fields: ['warnings'], source: 'user' })).toMatchObject({ total: 0, items: [] });
    expect(await search({ query: draftText })).toMatchObject({ total: 0, items: [] });

    const invalid = [
      [{}, '正文关键词'], [{ query: ' \t' }, '正文关键词'], [{ query: '甲'.repeat(101) }, '正文关键词'],
      [{ query: '\u0000甲' }, '正文关键词'], [{ query, fields: [] }, '检索字段无效'],
      [{ query, fields: ['constructor'] }, '检索字段无效'], [{ query, fields: Array(8).fill('storage') }, '检索字段无效'],
      [{ query, source: 'online' }, '资料来源无效'], [{ query, limit: 0 }, '分页参数无效'],
      [{ query, limit: 51 }, '分页参数无效'], [{ query, limit: 1.5 }, '分页参数无效'],
      [{ query, offset: -1 }, '分页参数无效'], [{ query, offset: 10001 }, '分页参数无效'],
    ] as const;
    for (const [args, message] of invalid) {
      const result = await client.callTool({ name: 'search_drug_label_text', arguments: args });
      expect(result).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining(message) }] });
    }
    expect(before.links).toEqual([]);
    expect(snapshot()).toEqual(before);
    expect(await call('search_drug_knowledge', identity)).toEqual(identityBefore);
  } finally {
    await client.close();
    await transport.close();
    await rm(dir, { recursive: true, force: true });
  }
});
