// Оповещения о неудачах и долгих задачах (решение владельца 2026-11-27). Правку сообщения Telegram не озвучивает,
// и неудачу легко пропустить. Поэтому статус правится коротко («✗ Не получилось — подробности ниже»), а что не вышло,
// списаны ли деньги и кнопка «Ещё раз» приходят НОВЫМ сообщением — со звуком, ответом на сообщение со статусом.
import * as store from '../core/store.js';
import { edit } from './helpers.js';
import { withHome, cred } from './ui.js';
import { tr } from '../core/i18n.js';

const TEXT = { parse_mode: 'HTML', link_preview_options: { is_disabled: true } };
const answerTo = (messageId) => (messageId ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } } : {});

/** Статус statusId — коротко (statusText), экран v ({ text, kb, noHome }) — новым сообщением ответом на статус. */
async function below(api, chatId, statusId, statusText, v) {
  if (statusId) await edit(api, chatId, statusId, statusText);
  return api.sendMessage(chatId, v.text, { ...TEXT, reply_markup: v.noHome ? v.kb : withHome(v.kb), ...answerTo(statusId) })
    .catch((e) => console.warn('[tg] оповещение:', e.description || e.message));
}

/** Неудача: что не вышло (и списаны ли деньги) — новым сообщением со звуком. */
export const notifyFail = (api, chatId, statusId, v) => below(api, chatId, statusId, tr({ ru: '✗ <b>Не получилось</b> — подробности ниже.', en: '✗ <b>Failed</b> — details below.' }), v);

/** Боту нужен ответ, чтобы продолжить (например, раздевалка не поняла, что поменять) — тоже новым сообщением. */
export const notifyAsk = (api, chatId, statusId, v) => below(api, chatId, statusId, tr({ ru: '🤔 Нужно уточнение — вопрос ниже.', en: '🤔 I need to clarify something — question below.' }), v);

/** Строка про деньги под неудачей: paid — сколько списано ($); null — неизвестно. */
export const moneyLine = (paid) => (paid == null
  ? tr({
    ru: 'Списаны ли деньги — неизвестно: если задача на kie.ai всё же доделается, спишутся. Историю задач видно на kie.ai.',
    en: 'Unknown whether any money was charged: if the task on kie.ai still finishes, it will be charged. The task history is visible on kie.ai.',
  })
  : paid > 0 ? tr({ ru: `Списано ${cred(paid)}.`, en: `Charged ${cred(paid)}.` }) : tr({ ru: 'Деньги не списаны.', en: 'No money was charged.' }));

// Сколько ждать задачу kie.ai: через 30 минут — сообщить, что ждём дальше; через 6 часов — перестать ждать.
export const LONG_WAIT_MS = 30 * 60 * 1000;
export const WAIT_LIMIT_MS = 6 * 60 * 60 * 1000;
/** kie.ai отвечает «в очереди» дольше этого (обычно вся генерация — 2–6 минут) — в статусе подсказка, что так бывает. */
export const LONG_QUEUE_MS = 8 * 60 * 1000;

/**
 * Задача на kie.ai идёт дольше 30 минут — один раз сообщить новым сообщением (со звуком), что бот ждёт дальше.
 * Отметка — в сессии (job.longNotified), поэтому и после перезапуска бота сообщение не повторится.
 */
export async function noticeLongWait(api, sessionId, what) {
  const s = store.load(sessionId);
  const job = s?.job;
  if (!job?.startedAt || job.longNotified || Date.now() - job.startedAt < LONG_WAIT_MS) return;
  store.update(sessionId, (x) => { if (x.job) x.job.longNotified = true; });
  const min = Math.round((Date.now() - job.startedAt) / 60000);
  await api.sendMessage(s.chatId, tr({
    ru: `⏳ ${what} идёт уже ${min} мин — kie.ai долго держит задачу. Жду дальше, результат пришлю сюда.`,
    en: `⏳ ${what} has been running for ${min} min — kie.ai is holding the task for a long time. I keep waiting and will send the result here.`,
  }),
    { ...TEXT, ...answerTo(job.messageId) }).catch(() => {});
}
