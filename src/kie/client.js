// Общий клиент kie.ai. Ошибки приходят с HTTP 200, а код — в теле (`code`), поэтому проверяем его всегда.
import { config } from '../core/config.js';
import { tr } from '../core/i18n.js';
import { botLink } from '../core/botname.js';
import { USD_PER_CREDIT } from '../core/credits.js';

export const BASE = 'https://api.kie.ai';
export { USD_PER_CREDIT }; // 1 кредит = $0.005 (src/core/credits.js)

export class KieError extends Error {
  constructor(code, msg, path) {
    super(`kie.ai ${path}: ${code} ${msg || ''}`.trim());
    this.code = code;
  }
}

// Функция, не константа: язык выбирается в момент показа (текст уходит пользователю).
export const noKey = () => tr({
  ru: 'ключ kie.ai не задан — пришлите его боту в личный чат: /start (владельцу бота — /setup)',
  en: 'the kie.ai key is not set — send it to the bot in a private chat: /start (the bot owner — /setup)',
});

// Ключ kie.ai — владельца бота (config.kieKey; меняется в «Настройки» → «Ключи»). Ключи хозяев групп, «Мой kie.ai»,
// скрытый баланс, лимит ключа и учёт трат были у платформы — её убрали 2026-12-12 (docs/archive/platform-2026-12-12).
/** Ключ kie.ai бота ('' — нет). */
export const kieKey = () => String(config.kieKey || '');

// Что можно текущему месту (этап Е, 2026-12-07; ставила платформа — её убрали 2026-12-12, крючок оставлен: на нём
// стоят лесенки моделей и ответы разделов «нужен ключ»):
//   'owner' — место владельца бота: лесенки моделей — как в его «Настройках»;
//   'keyed' — у хозяина места ключ kie.ai с балансом: тексты — Claude → kie.ai, видео — kie.ai, без Google;
//   'nokey' — ключа нет; 'empty' — ключ есть, но на нём пусто. Тогда — только скачивание, и только через yt-dlp.
// Крючок никто не ставит — всегда 'owner'.
let modeResolver = null;
export const setPlaceMode = (fn) => { modeResolver = fn; };
export const placeMode = async () => (modeResolver ? (await modeResolver()) || 'owner' : 'owner');
/** Месту нельзя моделей и замен: 'nokey' | 'empty'; можно — null. */
export const blocked = async () => { const m = await placeMode(); return m === 'nokey' || m === 'empty' ? m : null; };
/** То же словами — для текста ошибки (со ссылкой на личный чат с ботом). */
export const blockedText = (mode) => {
  if (mode !== 'empty') return noKey();
  const link = botLink('key');
  return tr({
    ru: `на ключе kie.ai закончились кредиты — пополните его или пришлите другой ключ в личный чат с ботом${link ? `: ${link}` : ''}`,
    en: `the kie.ai key has run out of credits — top it up or send another key in a private chat with the bot${link ? `: ${link}` : ''}`,
  });
};

/** Запрос к kie.ai. key — другой ключ (например, проверка нового ключа); по умолчанию — ключ бота. */
export async function kie(method, path, body, { timeout = 60000, key: given = null } = {}) {
  const key = given || kieKey();
  if (!key) throw new Error(noKey());
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new KieError(res.status, tr({ ru: `не JSON: ${text.slice(0, 200)}`, en: `not JSON: ${text.slice(0, 200)}` }), path); }
  if (!res.ok) throw new KieError(res.status, json.msg || json.error?.message, path);
  if (json.code != null && Number(json.code) !== 200) throw new KieError(json.code, json.msg, path);
  return json;
}

/**
 * Чат в потоковом режиме (SSE). Долгий запрос без потока kie.ai обрывает, не прислав ни байта
 * («other side closed» / 500), а поток держит соединение живым. Возвращает собранный ответ
 * в том же виде, что и обычный: { choices: [{ message: { content } }], usage, credits_consumed }.
 */
export async function kieStream(path, body, { timeout = 5 * 60 * 1000 } = {}) {
  const key = kieKey();
  if (!key) throw new Error(noKey());
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ ...body, stream: true }),
    signal: AbortSignal.timeout(timeout),
  });
  const type = res.headers.get('content-type') || '';
  if (!type.includes('event-stream')) {
    // Ошибка приходит обычным JSON.
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { throw new KieError(res.status, tr({ ru: `не JSON: ${text.slice(0, 200)}`, en: `not JSON: ${text.slice(0, 200)}` }), path); }
    if (json.code != null && Number(json.code) !== 200) throw new KieError(json.code, json.msg, path);
    if (!res.ok) throw new KieError(res.status, json.msg || json.error?.message, path);
    return json;
  }
  let content = ''; let usage = {}; let credits = 0; let buf = '';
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
      let j; try { j = JSON.parse(data); } catch { continue; }
      if (j.code != null && Number(j.code) !== 200) throw new KieError(j.code, j.msg, path);
      content += j.choices?.[0]?.delta?.content || '';
      if (j.usage) usage = j.usage;
      if (j.credits_consumed != null) credits = Number(j.credits_consumed);
    }
  }
  return { choices: [{ message: { content } }], usage, credits_consumed: credits };
}

/** Остаток кредитов на счёте: ключа бота или переданного key. */
export async function credits(key = null) {
  const j = await kie('GET', '/api/v1/chat/credit', null, { key });
  return Number(j.data);
}
