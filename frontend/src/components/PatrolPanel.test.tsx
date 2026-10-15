import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Settings } from '../types';
import { PatrolPanel } from './PatrolPanel';
import * as api from '../lib/patrol';
vi.mock('../lib/patrol', () => ({ getPatrolSettings: vi.fn(), getPatrolTasks: vi.fn(), getPatrolReports: vi.fn(), getPatrolReport: vi.fn(),
  getPatrolTaskEvents: vi.fn(), getPatrolDeliveries: vi.fn(), previewPatrolMaintenance: vi.fn(), commitPatrolMaintenance: vi.fn(), runPatrol: vi.fn(), patrolConversation: vi.fn(), downloadPatrolReport: vi.fn() }));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => ({ timezone: 'Asia/Shanghai' }) }));
const config = { expiringDays: 30, enabled: false, frequency: 'daily' as const, hour: 9, weekday: 1, reminders: false, reminderDays: 7, channels: [] };
const task = { id: 'task-1', medicine_id: 1, type: 'expiry_unknown', status: 'verify', management_status: 'normal', first_seen: '2026-10-15T00:00:00Z', last_seen: '2026-10-15T00:00:00Z', deferred_until: null, resolved_at: null,
  details: { medicineId: 1, type: 'expiry_unknown', severity: 'medium', message: '有效期待核实', medicine: { id: 1, name: '测试药', spec: '100mg', quantity: '20片', expires_at: null } } };
const preview = { id: 'preview-1', expiresAt: Date.now() + 600000, summary: '测试药有效期：未填写 → 2099-01-01', actions: [], inventory: [], warnings: [] };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getPatrolSettings).mockResolvedValue({ config, thresholds: [], medicines: [task.details.medicine] });
  vi.mocked(api.getPatrolTasks).mockResolvedValue([task]); vi.mocked(api.getPatrolReports).mockResolvedValue({ entries: [], total: 0 });
  vi.mocked(api.previewPatrolMaintenance).mockResolvedValue(preview); vi.mocked(api.commitPatrolMaintenance).mockResolvedValue({ outcomes: [{}], tasks: [] });
});
const prepare = async () => {
  fireEvent.click(await screen.findByRole('button', { name: '补齐或修改信息' }));
  fireEvent.change(screen.getByLabelText('维护有效期'), { target: { value: '2099-01-01' } });
  fireEvent.click(screen.getByRole('button', { name: '预览信息维护' })); await screen.findByLabelText('巡检维护预览');
};
it('requires confirmation and cancelling a maintenance plan never writes', async () => {
  render(<PatrolPanel settings={{} as Settings} onChanged={vi.fn()} />); await prepare();
  expect(api.commitPatrolMaintenance).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole('button', { name: '取消维护' }));
  expect(api.commitPatrolMaintenance).not.toHaveBeenCalled(); expect(await screen.findByRole('status')).toHaveTextContent('已取消维护');
});
it('confirms the bound server plan and refreshes actual medicine data', async () => {
  const changed = vi.fn(); render(<PatrolPanel settings={{} as Settings} onChanged={changed} />); await prepare();
  fireEvent.click(screen.getByRole('button', { name: '确认执行维护' }));
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1)); expect(api.commitPatrolMaintenance).toHaveBeenCalledWith('preview-1');
  expect(await screen.findByRole('status')).toHaveTextContent('维护已提交');
});
it('keeps a failed preview for safe retry and never claims success', async () => {
  vi.mocked(api.commitPatrolMaintenance).mockRejectedValueOnce(new Error('药品已变化，请重新预览'));
  const changed = vi.fn(); render(<PatrolPanel settings={{} as Settings} onChanged={changed} />); await prepare();
  fireEvent.click(screen.getByRole('button', { name: '确认执行维护' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('已变化'); expect(changed).not.toHaveBeenCalled();
  expect(screen.getByLabelText('巡检维护预览')).toBeInTheDocument();
});
