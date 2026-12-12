// Seedance и KIE Upscale на kie.ai: создание задачи, ожидание результата, цена.
import { kie, USD_PER_CREDIT } from './client.js';
import { tr } from '../core/i18n.js';

// $ за секунду при видео на входе, 480p. Оплачивается (длина входа + длина результата).
// Режим замены (решение владельца 2026-11-28): у всех моделей reference — «пересоздать @Video1 кадр в кадр»
// с новыми людьми. edit (правка видео) оставлял исходное лицо: в рилсах 0c73bc и 2d4caa поменялись только бантики,
// а в reference (2.0 Fast, 677783) лицо перенеслось. Вернуть правку — edit: true (omni тогда не нужен).
// omni — модель принимает omni_reference_task_type (2.5 и Flash).
// retired — в замене больше не предлагается, запись нужна для старых результатов (названия, файлы).
// 2.0 Fast убран (владелец 2026-11-29): режима у него на kie.ai нет, модель угадывает сама и 29.11 дважды
// вернула исходного человека (065137 — почти копия, 95b475 — исходное лицо, поменялись только волосы и бантики).
export const MODELS = {
  fast: { id: 'bytedance/seedance-2-fast', get title() { return tr({ ru: '⚡ Быстро · Seedance 2.0 Fast', en: '⚡ Fast · Seedance 2.0 Fast' }); }, usdPerSec: 0.034, maxSeconds: 15, edit: false, retired: true },
  flash: { id: 'bytedance/seedance-2-5-flash', get title() { return tr({ ru: '⚖️ Баланс · Seedance 2.5 Flash', en: '⚖️ Balanced · Seedance 2.5 Flash' }); }, usdPerSec: 0.0575, maxSeconds: 30, edit: false, omni: true },
  pro: { id: 'bytedance/seedance-2-5', get title() { return tr({ ru: '💎 Качество · Seedance 2.5', en: '💎 Quality · Seedance 2.5' }); }, usdPerSec: 0.085, maxSeconds: 30, edit: false, omni: true },
};
/** Модель можно выбрать для новой замены. */
export const swapModel = (key) => (MODELS[key] && !MODELS[key].retired ? MODELS[key] : null);
export const UPSCALE_USD_PER_SEC ={ '1080P': 0.0075, '2K': 0.015, '4K': 0.03 };

/** Длина результата: edit повторяет длину входа, reference — целые секунды от 4 до предела модели (15 или 30). */
export const outputSeconds = (key, inputSeconds) => {
  const m = MODELS[key];
  return m.edit ? inputSeconds : Math.min(m.maxSeconds, Math.max(4, Math.round(inputSeconds)));
};

/** Оценка цены генерации в $. */
export function estimate(key, inputSeconds) {
  const m = MODELS[key];
  return (inputSeconds + outputSeconds(key, inputSeconds)) * m.usdPerSec;
}

export const estimateUpscale = (seconds, resolution = '1080P') => seconds * UPSCALE_USD_PER_SEC[resolution];

/** Создаёт задачу генерации. Возвращает taskId. */
export async function generate(key, { prompt, videoUrl, imageUrls, inputSeconds, generateAudio = false }) {
  const m = MODELS[key];
  const input = {
    prompt,
    reference_video_urls: [videoUrl],
    reference_image_urls: imageUrls,
    resolution: '480p',
    aspect_ratio: 'adaptive',
    generate_audio: generateAudio,
  };
  if (m.edit) Object.assign(input, { duration: -1, omni_reference_task_type: 'edit', output_format: 'mp4' });
  else {
    input.duration = outputSeconds(key, inputSeconds);
    if (m.omni) Object.assign(input, { omni_reference_task_type: 'reference', output_format: 'mp4' });
  }
  const j = await kie('POST', '/api/v1/jobs/createTask', { model: m.id, input });
  return j.data.taskId;
}

// ── анимация образа (решение владельца 2026-11-26, вместо Grok) ──────────
// «Видеостудия» образа (пульт → «Персонажи» → «Образы»). Лист образа — РЕФЕРЕНС персонажа (reference_image_urls, @Image1), не первый кадр.
// Промпт пишет пользователь, бот спереди добавляет блок REFERENCE (src/prompts/anim.js). Видео на входе нет;
// звук делает сам Seedance (generate_audio). Цена без видео на входе — только по секундам результата
// (kie.ai/pricing, «no video», 2026-11-26), со звуком та же.
export const ANIM_MODELS = ['flash', 'pro'];
export const ANIM_USD_PER_SEC = { flash: { '480p': 0.0925, '720p': 0.205 }, pro: { '480p': 0.14, '720p': 0.315 } };
export const ANIM_DURATIONS = [5, 8, 10, 15, 20, 30]; // кнопка длины — по кругу; длина из промпта бывает и другой
export const ANIM_SECONDS = { min: 4, max: 30 }; // что принимает Seedance 2.5 / Flash без видео на входе
export const clampAnimSeconds = (n) => Math.min(ANIM_SECONDS.max, Math.max(ANIM_SECONDS.min, n));
export const ANIM_RESOLUTIONS = ['480p', '720p'];
// Форма кадра: код в кнопке (в callback_data нельзя двоеточие) → значение для Seedance.
export const ANIM_DEFAULT = { duration: 5, resolution: '480p', aspect: '9:16' };
export const ANIM_TITLE = { flash: 'Seedance 2.5 Flash', pro: 'Seedance 2.5' };
export const estimateAnim = (key, seconds, resolution = ANIM_DEFAULT.resolution) => seconds * ANIM_USD_PER_SEC[key][resolution];

/**
 * Видео по листам образа, со звуком Seedance. prompt — уже полный (REFERENCE + промпт пользователя).
 * imageUrls — картинки образа по порядку (листы v3: портреты = @Image1, в рост = @Image2). Возвращает taskId.
 */
export async function animate(key, { prompt, imageUrls, imageUrl, duration, resolution = ANIM_DEFAULT.resolution, aspect = ANIM_DEFAULT.aspect, audio = true }) {
  const input = {
    prompt: String(prompt).slice(0, 20000),
    reference_image_urls: imageUrls || [imageUrl],
    omni_reference_task_type: 'reference', // новое видео по образцу, длина и форма — наши
    resolution,
    aspect_ratio: aspect,
    duration,
    generate_audio: audio,
    output_format: 'mp4',
  };
  const j = await kie('POST', '/api/v1/jobs/createTask', { model: MODELS[key].id, input });
  return j.data.taskId;
}

/** Создаёт задачу апскейла KIE. */
export async function upscale(videoUrl, resolution = '1080P') {
  const j = await kie('POST', '/api/v1/jobs/createTask', { model: 'video/upscale', input: { video_url: videoUrl, resolution } });
  return j.data.taskId;
}

/** Состояние задачи: { state, urls, failMsg, credits, usd, seconds }. */
export async function status(taskId) {
  const j = await kie('GET', `/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`);
  const d = j.data || {};
  let result = d.resultObject || null;
  if (!result && d.resultJson) { try { result = JSON.parse(d.resultJson); } catch { result = null; } }
  const credits = Number(d.creditsConsumed || 0);
  return {
    state: d.state, urls: result?.resultUrls || [], failCode: d.failCode, failMsg: d.failMsg,
    credits, usd: credits * USD_PER_CREDIT, seconds: Number(d.costTime || 0),
  };
}

// «The service is busy» — kie.ai отказал до начала работы, денег не списал. Такую задачу можно создать заново.
const isBusy = (s) => s.state === 'fail' && /busy|try again/i.test(String(s.failMsg || '')) && !s.credits;

/**
 * Создаёт задачу через `create()` и ждёт результата; на «service is busy» создаёт заново
 * (паузы 30 с, 1 мин, 2 мин). `onRetry(n, pauseMs)` — сообщить, что повторяем.
 */
export async function runWithRetry(create, { every, onState, onTask = () => {}, onRetry = () => {} } = {}) {
  const pauses = [30000, 60000, 120000];
  for (let attempt = 0; ; attempt++) {
    const taskId = await create();
    onTask(taskId);
    const s = await wait(taskId, { every, onState });
    if (!isBusy(s) || attempt >= pauses.length) return { taskId, ...s };
    onRetry(attempt + 1, pauses[attempt]);
    await new Promise((r) => setTimeout(r, pauses[attempt]));
  }
}

/** Ждёт success или fail, опрашивая раз в `every` мс. onState — при смене состояния, onPoll — на каждом опросе. */
export async function wait(taskId, { every = 12000, timeout = 30 * 60 * 1000, onState = () => {}, onPoll = () => {} } = {}) {
  const until = Date.now() + timeout;
  let last = '';
  while (Date.now() < until) {
    let s;
    try { s = await status(taskId); } catch (e) {
      // Сбой опроса — не повод бросать задачу: она идёт на стороне kie.ai.
      console.warn(`[seedance] опрос ${taskId}: ${e.message}`);
      await new Promise((r) => setTimeout(r, every));
      continue;
    }
    if (s.state !== last) { onState(s.state); last = s.state; }
    onPoll(s.state);
    if (s.state === 'success' || s.state === 'fail') return s;
    await new Promise((r) => setTimeout(r, every));
  }
  throw new Error(tr({ ru: `Задача ${taskId} не завершилась за ${Math.round(timeout / 60000)} мин`, en: `Task ${taskId} did not finish within ${Math.round(timeout / 60000)} min` }));
}
