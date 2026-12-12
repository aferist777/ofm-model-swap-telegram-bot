// «Сначала статус, потом работа, потом уборка» (владелец 2026-12-06, этап В). Раньше бот в нескольких местах сначала
// убирал сообщение, а потом молча работал: нажал «Сохранить» — готовое пропало, и несколько секунд ничего не видно;
// переписка уезжала в «Корзину» по одному сообщению без объяснений. Теперь на время такой работы в чате стоит статус
// с текстом шага и «печатает…» (src/bot/live.js): открыть → сделать работу → убрать то, что надо убрать → убрать статус.
// Статус — служебный: в переписку задачи не записывается (в «Корзину» не уедет), без кнопок.
import { asArchive } from '../core/place.js';
import { live } from './live.js';

/** Сколько живёт заметка «готово» (vanish). Проверки ставят меньше. */
export const timing = { noteMs: 10_000 };

const handle = (api, chatId, id, threadId) => {
  let open = id;
  return {
    get id() { return open; },
    /** Новый текст шага; «печатает…» держится дальше. */
    set(text, { shown = false } = {}) { if (open) live(api, chatId, open, text, { bare: true, threadId, shown }); },
    /** Убрать статус (повторный вызов ничего не делает). */
    async close() {
      const was = open;
      open = null;
      if (was) await api.deleteMessage(chatId, was).catch(() => {});
    },
  };
};

/**
 * Открыть статус: новое сообщение text в чате chatId (в теме threadId), пока оно стоит — у бота «печатает…». Не отправилось —
 * работа всё равно идёт: вернётся «пустой» статус (set и close ничего не делают).
 */
export async function openStatus(api, chatId, text, { threadId = null } = {}) {
  let id = null;
  try {
    const m = await asArchive(() => api.sendMessage(chatId, text, {
      parse_mode: 'HTML', disable_notification: true, ...(threadId ? { message_thread_id: threadId } : {}),
    }));
    id = m.message_id;
  } catch (e) { console.warn('[status] не показан:', e.description || e.message); }
  const st = handle(api, chatId, id, threadId);
  st.set(text, { shown: true }); // сообщение только что отправлено с этим текстом — править незачем
  return st;
}

/** Статус на месте текстового сообщения messageId (экран, который всё равно убирается): тот же интерфейс. */
export function adoptStatus(api, chatId, messageId, text, { threadId = null } = {}) {
  const st = handle(api, chatId, messageId, threadId);
  st.set(text);
  return st;
}

/** Работа work(статус) под статусом text; статус убирается в конце, что бы ни случилось. */
export async function withStatus(api, chatId, text, work, opts) {
  const st = await openStatus(api, chatId, text, opts);
  try { return await work(st); } finally { await st.close(); }
}

/**
 * Заметка «готово» живёт недолго: сообщение messageId исчезает через timing.noteMs (его могли закрыть и раньше —
 * кнопкой). onGone — после: например, убрать его из переписки задачи.
 */
export function vanish(api, chatId, messageId, onGone, ms = timing.noteMs) {
  setTimeout(() => {
    api.deleteMessage(chatId, messageId).catch(() => {}).finally(() => { try { onGone?.(); } catch { /* сессию удалили */ } });
  }, ms).unref?.();
}
