import { createMiddleware } from 'hono/factory';

export type AiEnv = {
  Variables: {
    aiApiKey: string;
    aiBaseUrl: string;
    aiModel: string;
  };
};

export const apiKeyMiddleware = createMiddleware<AiEnv>(async (c, next) => {
  const aiApiKey = c.req.header('X-AI-Api-Key')?.trim() || process.env.AI_API_KEY?.trim();

  if (!aiApiKey) {
    return c.json({ error: 'No API key configured' }, 400);
  }

  const aiBaseUrl =
    c.req.header('X-AI-Base-Url')?.trim() ||
    process.env.AI_BASE_URL?.trim() ||
    'https://api.openai.com';
  const aiModel = c.req.header('X-AI-Model')?.trim() || process.env.AI_MODEL?.trim() || 'gpt-4o-mini';

  c.set('aiApiKey', aiApiKey);
  c.set('aiBaseUrl', aiBaseUrl);
  c.set('aiModel', aiModel);

  await next();
});
