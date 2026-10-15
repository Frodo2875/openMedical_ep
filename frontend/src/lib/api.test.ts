import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMedicine, parseMedicine, parseMedicineBatchStream, parseMedicineStream } from './api';
import type { Settings } from '../types';

const settings: Settings = {
  aiApiKey: 'test-key', aiBaseUrl: 'https://api.deepseek.com', aiModel: 'deepseek-flash',
  defaultHomeTab: 'ai', defaultListView: 'grid', expiringDays: 30,
  aiResponseStyle: 'concise', themePreference: 'system',
};

afterEach(() => vi.unstubAllGlobals());

describe('AI request diagnostics', () => {
  it.each(['parse', 'stream', 'batch'] as const)('shows the provider detail for %s errors', async (kind) => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ error: 'AI service error', detail: 'Insufficient Balance' }),
      { status: 502, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', mockFetch);
    const promise = kind === 'parse'
      ? parseMedicine('布洛芬', settings)
      : kind === 'stream'
        ? parseMedicineStream('布洛芬', settings, () => {})
        : parseMedicineBatchStream('布洛芬\n维生素C', settings, () => {});
    await expect(promise).rejects.toThrow('Insufficient Balance');
    expect(mockFetch.mock.calls[0][1].headers).toMatchObject({
      'X-AI-Base-Url': 'https://api.deepseek.com', 'X-AI-Model': 'deepseek-flash',
    });
  });
});

describe('confirmed legacy form writes', () => {
  it('binds a server preview before creating a medicine', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { id: 'preview-form' } }), { headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { id: 3, name: 'test-form' } }), { status: 201, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await createMedicine({ name: 'test-form' })).id).toBe(3);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/inventory/preview');
    expect(fetchMock.mock.calls[1][1].headers['X-Inventory-Proposal']).toBe('preview-form');
  });
  it('reuses the same preview token after a lost commit response', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { id: 'retry-preview' } }), { headers: { 'Content-Type': 'application/json' } }))
      .mockRejectedValueOnce(new TypeError('network disconnected'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { id: 5, name: 'retry-form' } }), { status: 201, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(createMedicine({ name: 'retry-form' })).rejects.toThrow('network disconnected');
    expect((await createMedicine({ name: 'retry-form' })).id).toBe(5);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][1].headers['X-Inventory-Proposal']).toBe('retry-preview');
  });
});
