import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
import { build } from 'esbuild';

it('uses real MCP stdio for preview, confirmation, ledger and legacy write tools', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'medkit-v1-mcp-'));
  await build({ entryPoints: [path.resolve('src/mcp-server.ts')], outfile: path.join(dir, 'server.cjs'),
    bundle: true, platform: 'node', format: 'cjs', packages: 'external' });
  const client = new Client({ name: 'v1-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [path.join(dir, 'server.cjs')],
    env: { ...process.env, DB_PATH: path.join(dir, 'test.db'), NODE_PATH: path.resolve('../node_modules') }, stderr: 'pipe' });
  let diagnostics = '';
  transport.stderr?.on('data', chunk => { diagnostics += String(chunk); });
  try {
    try { await client.connect(transport); }
    catch (error) { throw new Error(`${error instanceof Error ? error.message : error}\n${diagnostics}`); }
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).not.toBe(true);
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    const names = (await client.listTools()).tools.map(tool => tool.name);
    expect(names).toContain('inventory_history');
    const preview = await call('add_medicine', { name: '布洛芬', quantity: '20片' });
    expect(preview.requiresConfirmation).toBe(true);
    expect((await call('list_medicines', {})).count).toBe(0);
    const denied = await client.callTool({ name: 'commit_inventory_operation', arguments: { proposalId: preview.preview.id, confirmed: false } });
    expect(denied.isError).toBe(true);
    const created = await call('commit_inventory_operation', { proposalId: preview.preview.id, confirmed: true });
    expect(created.medicine.quantity).toBe('20片');
    const id = created.medicine.id;
    const edited = await call('update_medicine', { id, quantity: '18片' });
    expect(edited.requiresConfirmation).toBe(true);
    await call('commit_inventory_operation', { proposalId: edited.preview.id, confirmed: true });
    const stock = await call('preview_inventory_operation', { command: { type: 'stock', medicineId: id, mode: 'outbound', amount: '2', unit: '片', reason: '使用' } });
    for (let attempt = 0; attempt < 2; attempt++) await call('commit_inventory_operation', { proposalId: stock.preview.id, confirmed: true });
    expect((await call('get_medicine', { id })).quantity).toBe('16片');
    const dialogue = await call('inventory_conversation', { text: '布洛芬出库两片' });
    expect(dialogue.kind).toBe('preview'); expect(dialogue.preview.after).toBe('14片');
    expect((await call('get_medicine', { id })).quantity).toBe('16片');
    expect((await call('inventory_history', { medicineId: id })).total).toBe(3);
    const deletion = await call('delete_medicine', { id });
    await call('commit_inventory_operation', { proposalId: deletion.preview.id, confirmed: true });
    const history = await call('inventory_history', { medicineId: id });
    expect(history.total).toBe(4);
    expect(history.entries[0].source).toBe('mcp');
    expect(history.entries[0].type).toBe('delete');
  } finally {
    await client.close(); await transport.close(); await rm(dir, { recursive: true, force: true });
  }
}, 20_000);
