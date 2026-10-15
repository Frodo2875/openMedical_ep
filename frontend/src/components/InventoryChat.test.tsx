import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryChat } from './InventoryChat';
import { commitInventory, inventoryConversation } from '../lib/inventory';
import type { Settings } from '../types';
vi.mock('../lib/inventory', () => ({ inventoryConversation: vi.fn(), commitInventory: vi.fn(), exportInventory: vi.fn() }));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => ({ timezone: 'Asia/Shanghai' }) }));
const settings = {} as Settings;
const preview = { id: 'chat-preview', summary: '布洛芬出库2片', before: '20片', after: '18片', command: {}, expiresAt: Date.now() + 600000, warnings: [] };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(inventoryConversation).mockResolvedValue({ kind: 'preview', message: '尚未执行', preview });
  vi.mocked(commitInventory).mockResolvedValue({ proposalId: preview.id, entries: [], medicine: { id: 1, name: '布洛芬', quantity: '18片', created_at: '', updated_at: '' } });
});
const enter = () => {
  fireEvent.change(screen.getByLabelText('库存指令'), { target: { value: '布洛芬出库2片' } });
  fireEvent.click(screen.getByRole('button', { name: '解析库存指令' }));
};
describe('InventoryChat', () => {
  it('separates interpretation from execution and refreshes only on confirmation', async () => {
    const changed = vi.fn(); render(<InventoryChat settings={settings} onChanged={changed} />); enter();
    const confirm = await screen.findByRole('button', { name: '确认执行' });
    expect(commitInventory).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(commitInventory).toHaveBeenCalledWith('chat-preview');
    expect(await screen.findByRole('status')).toHaveTextContent('本次操作后库存：18片');
  });
  it('offers concrete batches when ambiguous and resubmits with user-selected ID', async () => {
    vi.mocked(inventoryConversation).mockResolvedValueOnce({ kind: 'clarify', message: '多个批次', candidates: [
      { id: 3, name: '布洛芬', spec: '300mg', expires_at: '2028-01-01', quantity: '20片' },
    ] });
    render(<InventoryChat settings={settings} onChanged={vi.fn()} />); enter();
    fireEvent.click(await screen.findByRole('button', { name: /选择此批次/ }));
    await waitFor(() => expect(inventoryConversation).toHaveBeenLastCalledWith('布洛芬出库2片', 3, settings, false, expect.any(String)));
    expect(commitInventory).not.toHaveBeenCalled();
  });
  it('cancels without a commit', async () => {
    render(<InventoryChat settings={settings} onChanged={vi.fn()} />); enter();
    fireEvent.click(await screen.findByRole('button', { name: '取消操作' }));
    expect(commitInventory).not.toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('库存未变更');
  });
  it('does not claim success when execution fails', async () => {
    vi.mocked(commitInventory).mockRejectedValueOnce(new Error('库存不足'));
    render(<InventoryChat settings={settings} onChanged={vi.fn()} />); enter();
    fireEvent.click(await screen.findByRole('button', { name: '确认执行' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('库存不足');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
