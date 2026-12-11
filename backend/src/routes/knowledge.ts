import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createMiddleware } from 'hono/factory';
import { getDb } from '../db/client';
import { apiKeyMiddleware, type AiEnv } from '../middleware/apiKey';
import { callAiJson } from '../ai/client';
import { KnowledgeError } from '../knowledge/types';
import { chineseResources } from '../knowledge/chinese-resources';
import { document, search } from '../knowledge/repository';
import { textSearch } from '../knowledge/text-search';
import { confirmUpload, facts, history, link, linkStatus, materials, previewUpload, searchMedicine } from '../knowledge/service';
import { answer, knowledgePrompt, localPlan, questionContext, refuseUnsafeQuestion, validateQuestion, selectedIdentityClarification, selectedQuestion } from '../knowledge/conversation';
export const knowledgeRouter = new Hono<AiEnv>();
knowledgeRouter.use('*', bodyLimit({ maxSize: 1_200_000 }));
knowledgeRouter.onError((e, c) => c.json({ error: e instanceof KnowledgeError || e instanceof SyntaxError ? e.message : '知识服务异常，请稍后重试；药箱记录未修改' }, e instanceof KnowledgeError ? e.status as 400 : e instanceof SyntaxError ? 400 : 502));
knowledgeRouter.post('/search', async c => { const b = await c.req.json(); return c.json({ data: await search(getDb(), b.identity, b.refresh === true) }); });
knowledgeRouter.post('/text-search', async c => c.json({ data: textSearch(getDb(), await c.req.json()) }));
knowledgeRouter.get('/chinese-resources', c => c.json({ data: chineseResources(c.req.query('q') ?? '') }));
knowledgeRouter.get('/documents/:id', c => c.json({ data: document(getDb(), c.req.param('id')) }));
knowledgeRouter.get('/materials', c => c.json({ data: materials(getDb()) }));
knowledgeRouter.get('/history', c => c.json({ data: history(getDb(), Number(c.req.query('offset') || 0)) }));
knowledgeRouter.get('/medicines/:id', c => c.json({ data: linkStatus(getDb(), Number(c.req.param('id'))) }));
knowledgeRouter.post('/medicines/:id/search', async c => { const b = await c.req.json(); return c.json({ data: await searchMedicine(getDb(), Number(c.req.param('id')), b.refresh === true) }); });
knowledgeRouter.post('/link', async c => { const b = await c.req.json(); return c.json({ data: link(getDb(), b.medicineId, b.documentId, b.fingerprint, b.confirmed) }); });
knowledgeRouter.post('/facts', async c => { const b = await c.req.json(); return c.json({ data: facts(getDb(), b.documentIds, b.fields) }); });
knowledgeRouter.post('/uploads/preview', async c => c.json({ data: previewUpload(getDb(), await c.req.json()) }));
knowledgeRouter.get('/uploads/:id', c => { const row = getDb().prepare('SELECT json,created_at,confirmed_id FROM knowledge_uploads WHERE id=?').get(c.req.param('id')); if (!row) throw new KnowledgeError('上传资料不存在', 404); return c.json({ data: row }); });
knowledgeRouter.post('/uploads/confirm', async c => { const b = await c.req.json(); return c.json({ data: confirmUpload(getDb(), b.id, b.document, b.confirmed) }); });
const guardKnowledgeQuestion = createMiddleware<AiEnv>(async (c, next) => {
  const body = await c.req.json();
  const text = validateQuestion(body?.text);
  const refusal = refuseUnsafeQuestion(getDb(), text);
  if (refusal) return c.json({ data: refusal, parser: 'boundary' });
  await next();
});

knowledgeRouter.post('/chat', guardKnowledgeQuestion, async c => {
  const b = await c.req.json();
  return c.json({ data: await answer(getDb(), b.text, localPlan(b.text), b.documentIds, b.medicineId), parser: 'local' });
});
knowledgeRouter.post('/ai-chat', guardKnowledgeQuestion, apiKeyMiddleware, async c => {
  const b = await c.req.json(), text = validateQuestion(b.text), context = questionContext(getDb(), b.documentIds);
  try {
    const { parsed } = await callAiJson(c, [{ role: 'system', content: knowledgePrompt }, { role: 'user', content: JSON.stringify({ text, selected: context }) }]);
    return c.json({ data: await answer(getDb(), text, parsed, b.documentIds, b.medicineId), parser: 'model' });
  } catch(error) {
    if (context.length) {
      const clarification = selectedIdentityClarification(getDb(), text, b.documentIds);
      if (clarification) return c.json({ data: clarification, parser: 'source-fallback' });
    }
    if(context.length&&selectedQuestion(getDb(),text,b.documentIds)){const result=await answer(getDb(),text,localPlan(text),b.documentIds,b.medicineId);return c.json({data:{...result,...(result.kind==='answer'?{code:'MODEL_UNAVAILABLE_SOURCE_FALLBACK',message:'模型未能完成解析；以下为已选资料的确定性原文字段查询，无新增中文解读。'}:{})},parser:'source-fallback'});}
    throw error;
  }
});
