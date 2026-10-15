import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { KnowledgePanel } from './KnowledgePanel';
import * as api from '../lib/knowledge';
import type { Settings } from '../types';
import type { KnowledgeDocument } from '../types/knowledge';
vi.mock('../lib/knowledge', () => ({ askKnowledge: vi.fn(), confirmKnowledgeUpload: vi.fn(), knowledgeFacts: vi.fn(), knowledgeHistory: vi.fn(), knowledgeMaterials: vi.fn(), linkKnowledge: vi.fn(), previewKnowledgeUpload: vi.fn(), searchKnowledge: vi.fn(), searchMedicineKnowledge: vi.fn() }));
const fields = { ingredients: 'ibuprofen 200mg', indications: '', contraindications: '', warnings: 'Do not use if allergic', adverse: '', interactions: '', storage: '' };
const doc: KnowledgeDocument = { id: 'doc-1', source: 'openFDA', sourceId: 'set-1', url: 'https://dailymed.nlm.nih.gov/', region: '美国', title: 'IBUPROFEN', names: ['ibuprofen'], ingredient: 'ibuprofen', form: 'tablet', strength: '200mg', manufacturer: '', updated: '2026-10-01', version: '1', retrievedAt: new Date().toISOString(), fields };
beforeEach(() => { vi.clearAllMocks(); vi.mocked(api.searchKnowledge).mockResolvedValue({ status: 'candidates', mode: 'online', candidates: [doc], errors: [], retrievedAt: doc.retrievedAt, notice: '不能代替医生', query: { name: 'ibuprofen' } }); });
it('does not silently choose the first source and exposes provenance before facts', async () => {
  render(<KnowledgePanel settings={{} as Settings} medicines={[]} />);
  fireEvent.change(screen.getByLabelText('知识药品名称'), { target: { value: 'ibuprofen' } }); fireEvent.click(screen.getByRole('button', { name: '检索可信资料' }));
  await screen.findByLabelText('知识检索候选'); expect(screen.getByRole('button', { name: '查看所选药品资料' })).toBeDisabled();
  expect(api.knowledgeFacts).not.toHaveBeenCalled(); expect(screen.getByRole('link', { name: '核对原始标签' })).toHaveAttribute('href', doc.url);
});
it('requires leaflet review and cancel never saves user-provided facts', async () => {
  vi.mocked(api.previewKnowledgeUpload).mockResolvedValue({ id: 'draft-1', identity: { name: '布洛芬片' }, fields, filename: '用户.txt', originalText: '【成分】布洛芬', notice: '用户提供，非官方' });
  render(<KnowledgePanel settings={{} as Settings} medicines={[]} />);
  fireEvent.change(screen.getByLabelText('知识药品名称'), { target: { value: '布洛芬片' } }); fireEvent.change(screen.getByLabelText('说明书原文'), { target: { value: '【成分】布洛芬' } });
  fireEvent.click(screen.getByRole('button', { name: '提取说明书并核对' })); await screen.findByRole('dialog', { name: '核对用户说明书' });
  expect(api.confirmKnowledgeUpload).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole('button', { name: '取消保存资料' })); expect(api.confirmKnowledgeUpload).not.toHaveBeenCalled();
});
it('shows provider failure without claiming that medicine is safe or modifying inventory', async () => {
  vi.mocked(api.searchKnowledge).mockRejectedValue(new Error('来源不可用，请重试'));
  render(<KnowledgePanel settings={{} as Settings} medicines={[]} />); fireEvent.click(screen.getByRole('button', { name: '检索可信资料' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('来源不可用')); expect(api.linkKnowledge).not.toHaveBeenCalled();
});
