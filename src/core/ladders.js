// Лесенки моделей агентов (решения владельца 2026-11-26). Включаются галочками в «Настройки».
//
// Google Gemini API (бесплатно): 3.5 Flash Lite → 3.1 Flash Lite → 4 Hydrogen → 3.8 Flash → 3.6 Flash → 3 Flash.
//  • перегрузка (503/500), обрыв, таймаут — следующая модель Google, эта отдыхает 5 минут;
//  • модель не открыла файл или ответила не по форме — следующая модель;
//  • лимит (429): у 3.5 Flash Lite — пробуем 3.1 Flash Lite (у неё свой лимит); у любой другой — остальные модели
//    Google не пробуем, сразу kie.ai. Google на паузе до сброса лимита: минутный — около минуты, дневной — до полуночи
//    по Калифорнии (≈ 11:00 по Москве). После паузы бот сам возвращается на Google.
// kie.ai (платно): сначала модели, которые смотрят видео (Gemini), дальше по цене; для текстов в конце GPT-6 Sol.
//  • у всех Gemini на kie.ai общий приём файлов: если он не открыл файл — остальные Gemini не пробуем
//    (для текстов — сразу GPT-6 Sol);
//  • ошибка ключа или баланса kie.ai — стоп сразу: другие модели kie.ai не помогут.
// Claude (платно, решение владельца 2026-11-28 — Gemini и kie.ai очень медленные): Claude Sonnet 5.5 — первым
// в лесенке ТЕКСТОВ (описания, план раздевалки, промпты), если галочка включена и ключ задан. Видео Claude не смотрит.
//  • перегрузка или лимит — Claude отдыхает 5 минут, тексты идут к Google; ключ не принят или нет денег — отдыхает час;
//  • после нового ключа в «Настройках» отдых снимается.
// Паузы — в памяти процесса: после перезапуска бот снова пробует всё по порядку.
import * as settings from './settings.js';
import { config } from './config.js';
import { tr } from './i18n.js';
import { placeMode, blockedText } from '../kie/client.js';
import { GOOGLE_LADDER, GOOGLE_LIMIT_SKIP_OK, KIE_VIDEO_LADDER, KIE_TEXT_LADDER, CLAUDE_LADDER, isGoogle, isClaude, isKieGemini, titleOf } from '../kie/models.js';

const BUSY_MS = 5 * 60 * 1000;
const resting = new Map(); // модель → до какого времени её не трогаем (перегрузка или свой лимит)
const google = { pausedUntil: 0, why: '' }; // пауза всей лесенки Google после лимита (why: 'day' | 'minute' | 'other')
// Причина паузы — словами на языке места (выбирается в момент показа).
const whyText = (why) => (why === 'day' ? tr({ ru: 'дневной лимит', en: 'daily limit' })
  : why === 'minute' ? tr({ ru: 'минутный лимит', en: 'per-minute limit' }) : tr({ ru: 'лимит', en: 'limit' }));
// Названия запросов (what) приходят из кода по-русски — в тексте ошибки показываем на языке места.
const WHAT_EN = { 'запрос': 'request', 'правка фото': 'photo edit', 'анализ видео': 'video analysis', 'промпт': 'prompt' };
const whatText = (what) => tr({ ru: what, en: WHAT_EN[what] || what });

/** Ближайшая полночь по Калифорнии — тогда Google сбрасывает дневные лимиты бесплатного тарифа. */
function nextPacificMidnight(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(now)).map((x) => [x.type, Number(x.value)]));
  const sinceMidnight = (p.hour * 3600 + p.minute * 60 + p.second) * 1000;
  return now - sinceMidnight + 24 * 3600 * 1000 + 60 * 1000; // +минута запаса
}

/** Лимит Google: 'day' | 'minute' | 'other' или null, если это не лимит. */
function limitOf(e) {
  if (!e?.google || Number(e.code) !== 429) return null;
  return e.limit || 'other';
}
const limitUntil = (e) => (e.limit === 'day' ? nextPacificMidnight()
  : e.limit === 'minute' ? Date.now() + Math.max(e.retryMs || 0, 60 * 1000)
    : Date.now() + 60 * 60 * 1000);

const isBusy = (e) => /\b(500|502|503|504)\b|fetch failed|ECONNRESET|socket|timeout|aborted/i.test(`${e.code || ''} ${e.message || ''} ${e.name || ''}`);
// Приём файлов Gemini на kie.ai не открыл видео/картинку (2026-11-25 он лежал целиком — падали все Gemini kie.ai).
const isKieMediaDown = (e) => /не смогла открыть|не удалось открыть|идентификатор пользователя|failed to (open|fetch|download)/i.test(String(e.message || ''));

/** Claude в лесенке текстов: галочка включена и ключ задан. */
export const claudeOn = () => Boolean(settings.get().ladders.claude && config.anthropicKey);

/** Очередь моделей с учётом галочек (без учёта пауз): для показа в настройках и для запуска. */
export function order(kind) {
  const { ladders } = settings.get();
  return [
    ...(kind === 'text' && claudeOn() ? CLAUDE_LADDER : []),
    ...(ladders.google ? GOOGLE_LADDER : []),
    ...(ladders.kie ? (kind === 'video' ? KIE_VIDEO_LADDER : KIE_TEXT_LADDER) : []),
  ];
}

/**
 * Очередь для места пользователя с ключом kie.ai (этап Е): тексты — Claude (ключ владельца бота) → kie.ai, видео —
 * kie.ai; Google нет. Галочки «Настроек» владельца относятся только к его местам и здесь не читаются.
 */
export const keyedOrder = (kind) => [
  ...(kind === 'text' && config.anthropicKey ? CLAUDE_LADDER : []),
  ...(kind === 'video' ? KIE_VIDEO_LADDER : KIE_TEXT_LADDER),
];

/** Новый ключ Google — паузы и отдых моделей Google снимаются: пробуем сразу. */
export function resetGoogle() {
  google.pausedUntil = 0;
  google.why = '';
  for (const m of [...resting.keys()]) if (isGoogle(m)) resting.delete(m);
}

/** Новый ключ Claude — отдых Claude снимается. */
export function resetClaude() {
  for (const m of [...resting.keys()]) if (isClaude(m)) resting.delete(m);
}

// Claude не ответил: ключ не принят / нет прав / нет денег — отдых час; перегрузка, лимит, обрыв — 5 минут.
const claudeRest = (e) => ([401, 403].includes(Number(e.code)) || /credit|billing|balance/i.test(String(e.message)) ? 60 * 60 * 1000
  : [429, 529].includes(Number(e.code)) || isBusy(e) ? BUSY_MS : 0);

/** Что сейчас на паузе — для экрана настроек. */
export function status() {
  const now = Date.now();
  return {
    googlePausedUntil: google.pausedUntil > now ? google.pausedUntil : 0,
    googleWhy: google.pausedUntil > now ? whyText(google.why) : '',
    resting: [...resting].filter(([, t]) => t > now).map(([m, t]) => ({ model: m, until: t })),
  };
}

/**
 * Прогоняет задачу по лесенке: attempt(model) возвращает результат или бросает — тогда следующая модель по правилам выше.
 * kind: 'video' — анализ видео (только модели, которые смотрят видео), 'text' — описания и промпты.
 * @returns { ...результат, model, title, failed: [{ model, error }] }
 */
export async function run(kind, attempt, { onFallback = () => {}, what = 'запрос' } = {}) {
  // Чьё место (этап Е): без ключа с балансом модели не зовутся вовсе; со своим ключом — своя очередь.
  const mode = await placeMode();
  if (mode === 'nokey' || mode === 'empty') throw Object.assign(new Error(blockedText(mode)), { needKey: mode });
  const all = mode === 'keyed' ? keyedOrder(kind) : order(kind);
  const now = Date.now();
  let queue = all.filter((m) => !(isGoogle(m) && google.pausedUntil > now) && !(resting.get(m) > now));
  if (!queue.length) queue = all; // всё на паузе — пробуем как есть, чтобы ответить честной ошибкой
  const errors = [];
  let skipGoogle = false;
  let skipKieGemini = false;
  const allowed = (m) => !(isGoogle(m) && skipGoogle) && !(isKieGemini(m) && skipKieGemini);

  for (let i = 0; i < queue.length; i++) {
    const m = queue[i];
    if (!allowed(m)) continue;
    try {
      const r = await attempt(m);
      resting.delete(m);
      return { ...r, model: m, title: titleOf(m), failed: errors };
    } catch (e) {
      if ([401, 402].includes(Number(e.code)) && !e.google && !e.claude) throw e; // ключ/баланс kie.ai
      console.warn(`[${what}] ${m}: ${e.message}`);
      errors.push({ model: m, error: e.message });
      const limit = limitOf(e);
      if (limit) {
        const until = limitUntil(e);
        if (GOOGLE_LIMIT_SKIP_OK.has(m)) resting.set(m, until); // у следующей Flash Lite свой лимит — пробуем её
        else {
          google.pausedUntil = Math.max(google.pausedUntil, until);
          google.why = limit;
          skipGoogle = true;
        }
      } else if (isClaude(m)) {
        const rest = claudeRest(e);
        if (rest) resting.set(m, Date.now() + rest);
      } else if (isGoogle(m) && isBusy(e)) resting.set(m, Date.now() + BUSY_MS);
      else if (isKieGemini(m) && isKieMediaDown(e)) skipKieGemini = true;
      const next = queue.slice(i + 1).find(allowed);
      if (next) onFallback(m, next, e);
    }
  }
  const { ladders } = settings.get();
  const hint = !ladders.kie ? tr({
    ru: '\n\nЛесенка kie.ai выключена в ⚙️ Настройках — включите её, чтобы при отказе Google работали платные модели.',
    en: '\n\nThe kie.ai model ladder is turned off in ⚙️ Settings — turn it on so the paid models work when Google refuses.',
  }) : !ladders.google ? tr({ ru: '\n\nЛесенка Google выключена в ⚙️ Настройках.', en: '\n\nThe Google model ladder is turned off in ⚙️ Settings.' }) : '';
  const list = errors.map((x) => `• ${titleOf(x.model)}: ${x.error}`).join('\n');
  const err = new Error(tr({
    ru: `Ни одна модель не справилась (${what}):\n${list}${hint}`,
    en: `No model could handle it (${whatText(what)}):\n${list}${hint}`,
  }));
  err.failed = errors;
  throw err;
}
