import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect, it } from 'vitest';
it('exposes real V2 MCP tools and shares confirmed V1 ledger and task closure', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'medkit-v2-mcp-'));
  const client = new Client({ name: 'v2-acceptance', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', 'tsx', path.resolve('src/mcp-server.ts')], env: { ...process.env, DB_PATH: path.join(dir, 'test.db') }, stderr: 'pipe' });
  transport.stderr?.on('data', () => {});
  try {
    await client.connect(transport);
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args }); expect(result.isError).not.toBe(true);
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    const names = (await client.listTools()).tools.map(x => x.name); expect(names.length).toBeGreaterThanOrEqual(19);
    for (const name of ['inspect_medkit', 'patrol_reports', 'maintenance_tasks', 'preview_maintenance', 'commit_maintenance', 'patrol_conversation']) expect(names).toContain(name);
    const p = await call('add_medicine', { name: '测试药', spec: '100mg', quantity: '20片' });
    const created = await call('commit_inventory_operation', { proposalId: p.preview.id, confirmed: true });
    const report = await call('inspect_medkit', { requestKey: 'v2-mcp-inspect-01' }); expect(report.findings[0].type).toBe('expiry_unknown');
    expect((await call('patrol_reports', { id: report.id })).findings).toHaveLength(1);
    const maintenance = await call('preview_maintenance', { actions: [{ kind: 'edit', medicineId: created.medicine.id, patch: { expires_at: '2099-01-01' } }] });
    const denied = await client.callTool({ name: 'commit_maintenance', arguments: { proposalId: maintenance.id, confirmed: false } }); expect(denied.isError).toBe(true);
    await call('commit_maintenance', { proposalId: maintenance.id, confirmed: true });
    const tasks = await call('maintenance_tasks', { status: 'resolved' }); expect(tasks.data).toHaveLength(1);
    const history = await call('inventory_history', { medicineId: created.medicine.id }); expect(history.entries[0].source).toBe('mcp');
    expect((await call('patrol_conversation', { text: '查看巡检历史' })).kind).toBe('reports');
  } finally { await client.close(); await transport.close(); await rm(dir, { recursive: true, force: true }); }
});
