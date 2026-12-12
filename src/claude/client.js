// Claude (Anthropic API) для текстов — описания по картинкам, план раздевалки, промпты Seedance (решение владельца
// 2026-11-28: Gemini и kie.ai отвечают очень медленно). Модель — Claude Sonnet 5.5. Видео Claude не смотрит:
// анализ рилса остаётся за Gemini (лесенка 'video').
// Ответ — строго по JSON-схеме (structured outputs). Отказ по безопасности: API сам повторяет запрос на запасной модели
// (server-side fallbacks, «default»); если отказала вся цепочка — ошибка, и лесенка идёт к следующей модели.
// Ключ — config.anthropicKey (.env ANTHROPIC_API_KEY, меняется из «Настроек» без перезапуска).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../core/config.js';
import { toJpeg } from '../prepare/media.js';
import { tr } from '../core/i18n.js';

export const CLAUDE_MODEL = 'claude-sonnet-5-5';
// $ за 1 млн токенов (Claude Sonnet 5.5): вход $2, выход $10; размышления считаются выходом.
const USD_IN = 2 / 1e6;
const USD_OUT = 10 / 1e6;
// Наши уровни (как у Gemini) → effort Claude. Sonnet 5.5 и на medium думает основательно — ради скорости на ступень ниже.
const EFFORT = { high: 'medium', medium: 'low', low: 'low' };
// Наибольшая сторона картинки, которую Sonnet 5.5 видит без уменьшения; заодно JPEG — без риска лимита 5 МБ на картинку.
const MAX_SIDE = 2576;

const claudeError = (code, message) => Object.assign(new Error(message), { claude: true, code });

let client = null;
let clientKey = '';
function api() {
  if (!config.anthropicKey) throw claudeError(401, tr({ ru: 'ключ Claude не задан — «Настройки» → «Ключ Claude»', en: 'the Claude key is not set — “Settings” → “Claude key”' }));
  if (!client || clientKey !== config.anthropicKey) {
    // Таймаут 3 мин и один повтор: зависший запрос не должен держать лесенку — дальше есть Gemini.
    client = new Anthropic({ apiKey: config.anthropicKey, timeout: 3 * 60 * 1000, maxRetries: 1 });
    clientKey = config.anthropicKey;
  }
  return client;
}

/** Картинка по ссылке (подписанная R2) → блок для Claude: JPEG, длинная сторона не больше 2576 px. */
export async function imageBlock(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(tr({ ru: `картинка не скачалась: HTTP ${res.status}`, en: `the image didn't download: HTTP ${res.status}` }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-img-'));
  try {
    const src = path.join(dir, 'in');
    const out = path.join(dir, 'out.jpg');
    fs.writeFileSync(src, Buffer.from(await res.arrayBuffer()));
    await toJpeg(src, out, MAX_SIDE);
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(out).toString('base64') } };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Один запрос «текст + картинки → JSON по схеме». images — готовые блоки (imageBlock), идут после текста:
 * в текстах промптов сказано «картинки следуют по порядку @Image1..N».
 * @returns { content, usd, ms, model } — model: кто ответил (при отказе Sonnet 5.5 — запасная модель)
 */
export async function ask({ system, text, images = [], schema, thinking = 'high' }) {
  const started = Date.now();
  let r;
  try {
    r = await api().beta.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text }, ...images] }],
      output_config: { effort: EFFORT[thinking] || 'medium', format: { type: 'json_schema', schema } },
    });
  } catch (e) {
    if (e instanceof Anthropic.APIError) throw claudeError(e.status || 500, `Claude: ${e.message}`);
    throw e;
  }
  const usd = (r.usage?.input_tokens || 0) * USD_IN + (r.usage?.output_tokens || 0) * USD_OUT;
  if (r.stop_reason === 'refusal') {
    throw claudeError(400, tr({
      ru: `Claude отказался отвечать${r.stop_details?.category ? ` (${r.stop_details.category})` : ''}`,
      en: `Claude refused to answer${r.stop_details?.category ? ` (${r.stop_details.category})` : ''}`,
    }));
  }
  if (r.stop_reason === 'max_tokens') throw claudeError(400, tr({ ru: 'Claude: ответ не уместился в лимит длины', en: 'Claude: the answer did not fit the length limit' }));
  const content = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (!content) throw claudeError(500, tr({ ru: 'Claude: пустой ответ', en: 'Claude: empty response' }));
  return { content, usd, ms: Date.now() - started, model: r.model };
}

/** Проверка ключа бесплатным запросом (сведения о модели): { ok: true } или { ok: false, why }. */
export async function checkKey(key) {
  try {
    await new Anthropic({ apiKey: key, timeout: 20000, maxRetries: 0 }).models.retrieve(CLAUDE_MODEL);
    return { ok: true };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, why: tr({ ru: 'Anthropic не принял ключ (401)', en: 'Anthropic rejected the key (401)' }) };
    if (e instanceof Anthropic.PermissionDeniedError) return { ok: false, why: tr({ ru: 'у ключа нет прав (403)', en: 'the key has no permissions (403)' }) };
    if (e instanceof Anthropic.NotFoundError) return { ok: false, why: tr({ ru: 'ключ рабочий, но Claude Sonnet 5.5 ему недоступен (404)', en: 'the key works, but Claude Sonnet 5.5 is not available to it (404)' }) };
    if (e instanceof Anthropic.APIError) return { ok: false, why: tr({ ru: `Anthropic ответил ошибкой ${e.status || ''}: ${String(e.message).slice(0, 120)}`, en: `Anthropic returned an error ${e.status || ''}: ${String(e.message).slice(0, 120)}` }) };
    return { ok: false, why: tr({
      ru: `не удалось проверить — сервис не ответил (${e.name === 'APIConnectionTimeoutError' ? 'таймаут' : e.message}). Попробуйте ещё раз.`,
      en: `couldn't check — the service didn't respond (${e.name === 'APIConnectionTimeoutError' ? 'timeout' : e.message}). Try again.`,
    }) };
  }
}
