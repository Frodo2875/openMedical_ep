import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildChatCompletionsUrl, fetchStream, getContentText, getStreamChunkText, readAiErrorDetail } from './client';
import { type AiEnv, apiKeyMiddleware } from '../middleware/apiKey';

describe('streaming provider errors', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('preserves an upstream error body when JSON-mode retry does not apply', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ error: { message: 'Invalid API key' } }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    ));
    vi.stubGlobal('fetch', mockFetch);
    const app = new Hono<AiEnv>();
    app.use('*', apiKeyMiddleware);
    app.post('/', async (c) => {
      const response = await fetchStream(c, [{ role: 'user', content: 'Return JSON' }]);
      return c.json({ detail: await readAiErrorDetail(response) });
    });
    const response = await app.request('/', {
      method: 'POST', headers: { 'X-AI-Api-Key': 'test-key' },
    });
    expect(await response.json()).toEqual({ detail: 'Invalid API key' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe('buildChatCompletionsUrl', () => {
  it('appends /v1/chat/completions to bare base URL', () => {
    expect(buildChatCompletionsUrl('https://api.openai.com')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
  });

  it('appends /chat/completions when URL ends with /v1', () => {
    expect(buildChatCompletionsUrl('https://api.openai.com/v1')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
  });

  it('returns as-is when URL already ends with /chat/completions', () => {
    expect(
      buildChatCompletionsUrl('https://custom.api/v1/chat/completions'),
    ).toBe('https://custom.api/v1/chat/completions');
  });

  it('strips trailing slashes', () => {
    expect(buildChatCompletionsUrl('https://api.openai.com/')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
    expect(buildChatCompletionsUrl('https://api.openai.com/v1/')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
  });
});

describe('getContentText', () => {
  it('extracts string content', () => {
    const payload = { choices: [{ message: { content: 'hello' } }] };
    expect(getContentText(payload)).toBe('hello');
  });

  it('joins array content items', () => {
    const payload = {
      choices: [
        {
          message: {
            content: [
              { type: 'text', text: 'part1' },
              { type: 'text', text: 'part2' },
            ],
          },
        },
      ],
    };
    expect(getContentText(payload)).toBe('part1part2');
  });

  it('returns empty string for missing content', () => {
    expect(getContentText({})).toBe('');
    expect(getContentText({ choices: [] })).toBe('');
    expect(getContentText({ choices: [{ message: {} }] })).toBe('');
  });
});

describe('getStreamChunkText', () => {
  it('extracts delta content from SSE chunk JSON', () => {
    const payload = JSON.stringify({
      choices: [{ delta: { content: 'text' } }],
    });
    expect(getStreamChunkText(payload)).toBe('text');
  });

  it('handles array delta content', () => {
    const payload = JSON.stringify({
      choices: [
        {
          delta: {
            content: [
              { type: 'text', text: 'a' },
              { type: 'text', text: 'b' },
            ],
          },
        },
      ],
    });
    expect(getStreamChunkText(payload)).toBe('ab');
  });

  it('returns empty for malformed JSON', () => {
    expect(getStreamChunkText('not json')).toBe('');
  });

  it('returns empty for missing delta', () => {
    const payload = JSON.stringify({ choices: [{ delta: {} }] });
    expect(getStreamChunkText(payload)).toBe('');
  });

  it('handles nested text objects in delta content array', () => {
    const payload = JSON.stringify({
      choices: [
        {
          delta: {
            content: [{ text: { value: 'nested' } }],
          },
        },
      ],
    });
    expect(getStreamChunkText(payload)).toBe('nested');
  });
});
