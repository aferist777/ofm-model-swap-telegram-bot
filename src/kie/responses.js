// GPT-модели на kie.ai через OpenAI Responses API (/codex/v1/responses).
// Картинки передаём base64 прямо в запросе — так модели не нужно ничего скачивать.
import { BASE, KieError, USD_PER_CREDIT, kieKey } from './client.js';
import { tr } from '../core/i18n.js';

export const textPart = (text) => ({ type: 'input_text', text });
export const imagePart = (dataUrl) => ({ type: 'input_image', image_url: dataUrl });
export const dataUrl = (buffer, mime = 'image/jpeg') => `data:${mime};base64,${Buffer.from(buffer).toString('base64')}`;

/** Скачивает картинку по ссылке (например, подписанной R2) и превращает в data URL. */
export async function imageAsDataUrl(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(tr({ ru: `картинка не скачалась: HTTP ${res.status}`, en: `the image didn't download: HTTP ${res.status}` }));
  return dataUrl(Buffer.from(await res.arrayBuffer()), (res.headers.get('content-type') || 'image/jpeg').split(';')[0]);
}

/**
 * Один запрос, потоком (SSE). Без потока kie.ai обрывает ответы дольше ~100 с («fetch failed»),
 * а GPT с картинками и reasoning high думает дольше. content — массив частей (textPart / imagePart).
 */
export async function respond(model, content, { schema, effort = 'medium', timeout = 5 * 60 * 1000 } = {}) {
  const started = Date.now();
  const body = { model, stream: true, input: [{ role: 'user', content }], reasoning: { effort } };
  if (schema) body.text = { format: { type: 'json_schema', name: schema.name, strict: true, schema: schema.schema } };
  const res = await fetch(`${BASE}/codex/v1/responses`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${kieKey()}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(timeout),
  });
  if (!(res.headers.get('content-type') || '').includes('event-stream')) {
    const t = await res.text();
    let j; try { j = JSON.parse(t); } catch { throw new KieError(res.status, tr({ ru: `не JSON: ${t.slice(0, 200)}`, en: `not JSON: ${t.slice(0, 200)}` }), '/codex/v1/responses'); }
    if (j.code != null && Number(j.code) !== 200) throw new KieError(j.code, j.msg, '/codex/v1/responses');
    throw new KieError(res.status, j.error?.message || tr({ ru: 'ответ не потоком', en: 'the response is not a stream' }), '/codex/v1/responses');
  }
  let text = ''; let usage = {}; let credits = 0; let buf = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      let e; try { e = JSON.parse(data); } catch { continue; }
      if (e.code != null && Number(e.code) !== 200) throw new KieError(e.code, e.msg, '/codex/v1/responses');
      if (e.type === 'response.output_text.delta') text += e.delta || '';
      if (e.type === 'error' || e.type === 'response.failed') throw new KieError(500, e.error?.message || e.response?.error?.message || tr({ ru: 'ошибка генерации', en: 'generation error' }), '/codex/v1/responses');
      if (e.type === 'response.completed') {
        usage = e.response?.usage || usage;
        credits = Number(e.response?.credits_consumed ?? e.credits_consumed ?? credits);
        if (!text) text = (e.response?.output || []).flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('');
      }
      if (e.credits_consumed != null) credits = Number(e.credits_consumed);
    }
  }
  return { model, content: text, usage, credits, usd: credits * USD_PER_CREDIT, ms: Date.now() - started };
}
