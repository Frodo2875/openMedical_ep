import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
import { schema } from '../db/schema';
import { initializeKnowledge } from './database';
import { previewUpload, confirmUpload } from './service';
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
