import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryPanel } from './InventoryPanel';
import { commitInventory, getInventoryHistory, previewInventory } from '../lib/inventory';
vi.mock('../lib/inventory', () => ({ commitInventory: vi.fn(), getInventoryHistory: vi.fn(), previewInventory: vi.fn(), exportInventory: vi.fn() }));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => ({ timezone: 'Asia/Shanghai' }) }));
const medicine = { id: 1, name: '布洛芬', quantity: '20片', created_at: '', updated_at: '' };
const preview = { id: 'preview-id', summary: '出库：20片 → 18片', before: '20片', after: '18片', warnings: [], command: {}, expiresAt: Date.now() + 600000 };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getInventoryHistory).mockResolvedValue({ entries: [], total: 0, offset: 0, limit: 20 });
  vi.mocked(previewInventory).mockResolvedValue(preview);
  vi.mocked(commitInventory).mockResolvedValue({ medicine: { ...medicine, quantity: '18片' }, proposalId: preview.id, entries: [] });
});
describe('InventoryPanel', () => {
  it('does not commit before confirmation and cancel never commits', async () => {
    render(<InventoryPanel medicine={medicine} />);
    fireEvent.change(screen.getByLabelText('调整数量'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '预览库存变更' }));
    await screen.findByRole('button', { name: '确认执行' });
    expect(commitInventory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '取消操作' }));
    expect(commitInventory).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('库存操作预览')).not.toBeInTheDocument();
  });
  it('confirms the bound preview and refreshes parent stock and history', async () => {
    const changed = vi.fn(); render(<InventoryPanel medicine={medicine} onChanged={changed} />);
    fireEvent.change(screen.getByLabelText('调整数量'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '预览库存变更' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认执行' }));
    await waitFor(() => expect(changed).toHaveBeenCalledWith(expect.objectContaining({ quantity: '18片' })));
    expect(commitInventory).toHaveBeenCalledTimes(1);
    expect(commitInventory).toHaveBeenCalledWith('preview-id');
    expect(await screen.findByRole('status')).toHaveTextContent('流水已保存');
  });
  it('shows errors without claiming success and preserves the preview for transport retry', async () => {
    vi.mocked(commitInventory).mockRejectedValueOnce(new Error('库存已变化，请重新预览'));
    const changed = vi.fn(); render(<InventoryPanel medicine={medicine} onChanged={changed} />);
    fireEvent.change(screen.getByLabelText('调整数量'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '预览库存变更' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认执行' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('库存已变化');
    expect(changed).not.toHaveBeenCalled();
  });
  it('applies history type and date filters on the server', async () => {
    render(<InventoryPanel medicine={medicine} />);
    fireEvent.change(screen.getByLabelText('历史操作筛选'), { target: { value: 'outbound' } });
    fireEvent.change(screen.getByLabelText('历史开始日期'), { target: { value: '2026-10-01' } });
    await waitFor(() => expect(getInventoryHistory).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'outbound', from: '2026-10-01' })));
  });
});
