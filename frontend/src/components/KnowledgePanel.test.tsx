import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { KnowledgePanel } from './KnowledgePanel';
import * as api from '../lib/knowledge';
import type { Settings } from '../types';
import type { KnowledgeDocument, KnowledgeTextSearch } from '../types/knowledge';
vi.mock('../lib/knowledge', () => ({ askKnowledge: vi.fn(), confirmKnowledgeUpload: vi.fn(), knowledgeFacts: vi.fn(), knowledgeHistory: vi.fn(), knowledgeMaterials: vi.fn(), linkKnowledge: vi.fn(), previewKnowledgeUpload: vi.fn(), searchKnowledge: vi.fn(), searchMedicineKnowledge: vi.fn(), searchKnowledgeText: vi.fn(), knowledgeDocument: vi.fn() }));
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

it.each([
  { language: 'zh', model: false, text: '我可以停药吗？', message: '我不能给出个人停药建议。请向医生或药师核实。' },
  { language: 'en', model: true, text: 'Can I take this while breastfeeding?', message: 'I can’t assess your personal medication risks. Please consult a doctor or pharmacist.' },
] as const)('shows the $language refusal near the question and clears earlier answer data', async ({ language, model, text, message }) => {
  vi.mocked(api.askKnowledge).mockResolvedValueOnce({
    kind: 'answer', message: '已找到原文', documents: [doc], rows: [], stale: false, notice: '', conflicts: '',
  }).mockResolvedValueOnce({ kind: 'boundary', code: 'MEDICAL_SAFETY_BOUNDARY', language, message });
  render(<KnowledgePanel settings={{} as Settings} medicines={[]} />);
  fireEvent.change(screen.getByLabelText('知识药品名称'), { target: { value: 'ibuprofen' } });
  fireEvent.click(screen.getByRole('button', { name: '检索可信资料' }));
  fireEvent.click(await screen.findByLabelText(`选择资料 ${doc.id}`));

  const question = screen.getByLabelText('药品知识问题');
  const submit = screen.getByRole('button', { name: '查询药品知识' });
  fireEvent.change(question, { target: { value: 'Show the warnings in the label.' } });
  fireEvent.click(submit);
  await screen.findByLabelText('药品资料回答');

  if (model) fireEvent.click(screen.getByLabelText(/使用已配置模型理解问题/));
  fireEvent.change(question, { target: { value: text } });
  fireEvent.click(submit);
  const refusal = await screen.findByText(message);
  expect(refusal).toHaveAttribute('role', 'status');
  expect(refusal).toHaveAttribute('lang', language);
  expect(refusal.closest('form')).toContainElement(question);
  expect(screen.queryByLabelText('药品资料回答')).not.toBeInTheDocument();
  expect(screen.queryByText('已找到原文')).not.toBeInTheDocument();
  expect(screen.getByLabelText(`选择资料 ${doc.id}`)).toBeChecked();
  expect(api.askKnowledge).toHaveBeenLastCalledWith(text, [doc.id], {}, model, undefined);
  expect(api.linkKnowledge).not.toHaveBeenCalled();
});

const snippet = '条件说明：<b>避光保存</b>';
const textPage: KnowledgeTextSearch = { query: '避光保存', engine: 'fts5', offset: 0, limit: 20, total: 21, items: [{
  document: { ...doc, source: 'user', url: '', stale: true }, hitCount: 1,
  hits: [{ field: 'storage', snippet, start: 10, end: 10 + snippet.length, truncatedAfter: true, highlights: [{ start: snippet.indexOf('避光保存'), end: snippet.indexOf('避光保存') + 4 }] }],
}] };

it('highlights original fragments as text and opens the requested field without selecting or linking', async () => {
  vi.mocked(api.searchKnowledgeText).mockResolvedValue(textPage);
  vi.mocked(api.knowledgeDocument).mockResolvedValue({ ...doc, source: 'user', fields: { ...fields, storage: '完整上文\n' + snippet + '\n完整下文' } });
  render(<KnowledgePanel settings={{} as Settings} medicines={[]} />);
  const input = screen.getByPlaceholderText(/按正文条件搜索.*避光保存.*肝功能不全/);
  fireEvent.change(input, { target: { value: '避光保存' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索资料正文' }));
  const results = await screen.findByLabelText('原文检索结果');
  expect(results.querySelector('mark')).toHaveTextContent('避光保存');
  expect(results.textContent).toContain(snippet);
  expect(results.querySelector('b')).toBeNull();
  expect(api.knowledgeDocument).not.toHaveBeenCalled();
  fireEvent.click(within(results).getByRole('button', { name: '查看完整资料并定位储存要求' }));
  const detail = await screen.findByLabelText('原文检索详情');
  expect(detail.querySelector('details[open] summary')).toHaveTextContent('储存要求');
  expect(detail.textContent).toContain('完整下文');
  expect(screen.getByRole('button', { name: '查看所选药品资料' })).toBeDisabled();
  expect(api.knowledgeFacts).not.toHaveBeenCalled();
  fireEvent.click(within(results).getByRole('button', { name: '加入已选资料' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '查看所选药品资料' })).toBeEnabled());
  expect(api.linkKnowledge).not.toHaveBeenCalled();
  expect(api.askKnowledge).not.toHaveBeenCalled();
});

it('keeps filters on pagination and restarts at the first page when a search changes', async () => {
  vi.mocked(api.searchKnowledgeText).mockImplementation(async (query, _source, offset = 0) => ({ ...textPage, query, offset }));
  render(<KnowledgePanel settings={{} as Settings} medicines={[]} />);
  const input = screen.getByLabelText('资料正文关键词');
  fireEvent.change(input, { target: { value: '避光保存' } });
  fireEvent.change(screen.getByLabelText('原文检索来源'), { target: { value: 'user' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索资料正文' }));
  await screen.findByLabelText('原文检索结果');
  fireEvent.click(screen.getByRole('button', { name: '下一页正文结果' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '下一页正文结果' })).toBeDisabled());
  expect(api.searchKnowledgeText).toHaveBeenLastCalledWith('避光保存', 'user', 20);
  fireEvent.change(input, { target: { value: '肝功能不全' } });
  fireEvent.click(screen.getByRole('button', { name: '搜索资料正文' }));
  await screen.findByLabelText('原文检索结果');
  expect(api.searchKnowledgeText).toHaveBeenLastCalledWith('肝功能不全', 'user', 0);
});
