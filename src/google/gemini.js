// Официальный Google Gemini API (generativelanguage.googleapis.com) — бесплатная лесенка агентов (src/core/ladders.js):
// анализ видео, фоторобот, одежда, промпты Seedance.
// Видео: до ~14 МБ прямо в запросе (inlineData), больше — через Files API. Картинки — inlineData.
// Ключ — GOOGLE_API_KEY из Google AI Studio. Модели в лесенке: «google:<модель>», например google:gemini-3.5-flash-lite.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config.js';
import { tr } from '../core/i18n.js';

const API = 'https://generativelanguage.googleapis.com';
const INLINE_LIMIT = 14 * 1024 * 1024; // base64 раздувает на треть, а запрос целиком — до 20 МБ

export class GoogleError extends Error {
  constructor(status, msg, model) { super(`Google ${model || ''}: ${status} ${msg || ''}`.trim()); this.code = status; this.google = true; }
}

/** Ошибка ответа Google. У лимита (429) — какой он: e.limit = 'day' | 'minute' | 'other', e.retryMs — когда повторить. */
function googleError(status, j, model) {
  const e = new GoogleError(status, j.error?.message?.slice(0, 200), model);
  if (status === 429) {
    const details = j.error?.details || [];
    const ids = details.flatMap((d) => (d.violations || []).map((v) => `${v.quotaId || ''} ${v.quotaMetric || ''}`)).join(' ');
    const text = `${ids} ${j.error?.message || ''}`;
    e.limit = /PerDay|per day|daily/i.test(text) ? 'day' : /PerMinute|per minute/i.test(text) ? 'minute' : 'other';
    const delay = details.find((d) => d.retryDelay)?.retryDelay; // например «37s»
    if (delay) e.retryMs = Math.ceil(parseFloat(delay) * 1000);
  }
  return e;
}

const headers = (extra = {}) => {
  if (!config.googleKey) throw new Error(tr({ ru: 'В .env не заполнен GOOGLE_API_KEY', en: 'GOOGLE_API_KEY is not set in .env' }));
  return { 'x-goog-api-key': config.googleKey, ...extra };
};

/** Загружает файл в Files API и ждёт, пока Google его обработает. Возвращает { uri, mimeType }. */
async function uploadFile(file, mimeType) {
  const size = fs.statSync(file).size;
  const start = await fetch(`${API}/upload/v1beta/files`, {
    method: 'POST',
    headers: headers({
      'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(size), 'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    }),
    body: JSON.stringify({ file: { display_name: path.basename(file) } }),
  });
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!start.ok || !uploadUrl) throw new GoogleError(start.status, await start.text(), 'files');
  const up = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize', 'Content-Length': String(size) },
    body: fs.readFileSync(file),
  });
  let f = (await up.json()).file;
  if (!f) throw new GoogleError(up.status, tr({ ru: 'файл не загрузился', en: 'the file was not uploaded' }), 'files');
  for (let i = 0; i < 60 && f.state === 'PROCESSING'; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    f = await (await fetch(`${API}/v1beta/${f.name}`, { headers: headers() })).json();
  }
  if (f.state !== 'ACTIVE') throw new GoogleError(500, tr({ ru: `файл не обработан: ${f.state}`, en: `the file was not processed: ${f.state}` }), 'files');
  return { uri: f.uri, mimeType: f.mimeType || mimeType };
}

/** Картинка по ссылке (например, подписанной R2) → inlineData для запроса. */
export async function imagePartFromUrl(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(tr({ ru: `картинка не скачалась: HTTP ${res.status}`, en: `the image didn't download: HTTP ${res.status}` }));
  const mimeType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
  return { inlineData: { mimeType, data: Buffer.from(await res.arrayBuffer()).toString('base64') } };
}

/** Видео → часть запроса: до 14 МБ прямо в запросе, больше — через Files API. */
async function videoPart(videoFile) {
  const mimeType = 'video/mp4';
  return fs.statSync(videoFile).size <= INLINE_LIMIT
    ? { inlineData: { mimeType, data: fs.readFileSync(videoFile).toString('base64') } }
    : { fileData: await uploadFile(videoFile, mimeType).then((f) => ({ fileUri: f.uri, mimeType: f.mimeType })) };
}

/**
 * Один запрос generateContent с JSON-схемой ответа. Медиа: images — уже готовые части (imagePartFromUrl),
 * videoFile — локальный файл. Повторы на 500/503 («high demand» на бесплатном тарифе бывает часто).
 * @returns { content, usage, usd: 0, ms }
 */
export async function generate(model, { system, text, images = [], videoFile, schema, thinking = 'high', timeout = 5 * 60 * 1000 }) {
  const started = Date.now();
  const parts = [{ text }, ...images];
  if (videoFile) parts.push(await videoPart(videoFile));
  const generationConfig = { responseMimeType: 'application/json', responseJsonSchema: schema };
  if (thinking) generationConfig.thinkingConfig = { thinkingLevel: thinking };
  const body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig };
  const pauses = [4000, 10000];
  let res; let j;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(`${API}/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(body), signal: AbortSignal.timeout(timeout),
    });
    j = await res.json().catch(() => ({}));
    // Модель без уровней размышлений (например, Lite) — повторяем без thinkingConfig.
    if (res.status === 400 && generationConfig.thinkingConfig && /thinking/i.test(j.error?.message || '')) {
      delete generationConfig.thinkingConfig;
      continue;
    }
    if (res.ok || ![500, 503].includes(res.status) || attempt >= pauses.length) break;
    await new Promise((r) => setTimeout(r, pauses[attempt]));
  }
  if (!res.ok) throw googleError(res.status, j, model);
  const cand = j.candidates?.[0];
  const content = (cand?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  if (!content) throw new GoogleError(500, tr({
    ru: `пустой ответ (${cand?.finishReason || j.promptFeedback?.blockReason || 'без причины'})`,
    en: `empty response (${cand?.finishReason || j.promptFeedback?.blockReason || 'no reason'})`,
  }), model);
  return { content, usage: j.usageMetadata || {}, usd: 0, ms: Date.now() - started };
}

/** Совместимость: запрос с видео. */
export const generateWithVideo = (model, opts) => generate(model, opts);
