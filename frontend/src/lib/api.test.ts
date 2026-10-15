import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseMedicine, parseMedicineBatchStream, parseMedicineStream } from './api';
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
