// Живые статусы. С 2026-12-07 (владелец: «вместо таймеров с планетками… чтобы у бота в статусе было "печатает..."»):
// пока бот работает — скачивает, разбирает видео, пишет промпт, рисует, генерирует, переносит, — у него в шапке чата
// или темы стоит «печатает…» (его Telegram анимирует сам), а сообщение-статус показывает только текст шага. Планеты
// 🌍🌎🌏 и таймера больше нет: статус правится один раз на шаг, а не каждые несколько секунд.
//
// Ограничения Telegram: в группу — около 20 сообщений и правок в минуту на всю группу (больше — Telegram ставит бота на
// паузу и задерживает и готовое), в личный чат — около одного в секунду. Поэтому новый шаг в группе показывается не
// чаще общего для чата графика (timing.groupGapMs / groupMs), несколько статусов одного чата — по очереди.
// «Печатает…» Telegram держит 5 секунд — бот повторяет его раз в timing.actionMs, пока идёт работа.
//
// Как пользоваться: live(api, chatId, messageId, текст) — показать шаг (повторный вызов меняет текст). Остановить не
// нужно: любая обычная правка или удаление этого сообщения (готовое, ошибка, вопрос) сама останавливает статус —
// перехватчик в src/bot/tasks.js вызывает release() и ждёт правку, которая ещё в пути, чтобы она не перезаписала
// готовое. Свои правки live помечает __live — перехватчик их пропускает и пометку снимает.
// Работа без сообщения-статуса (кадр «Входящих фото», src/bot/frame.js): typingOn(имя) … typingOff(имя).
import { withHome } from './ui.js';
import { here } from '../core/place.js';

/** Сроки; проверки ставят меньше. maxAgeMs — дольше не держим (забытый статус не «печатает» вечно). */
// slowMs — «редкий» статус (opts.slow): его шаги показываются не чаще этого, и «печатает…» у него тоже редкое — для
// работ, которые сами много пишут в группу (развёртывание), чтобы статус не съедал её лимит.
// tickMs — как часто смотреть, не пора ли что-то сделать (запросов к Telegram при этом нет).
export const timing = { privateMs: 1000, groupMs: 5000, groupGapMs: 2000, actionMs: 4000, maxAgeMs: 60 * 60 * 1000, slowMs: 10_000, tickMs: 1000,
  typingMaxMs: 20 * 60 * 1000 };

const items = new Map(); // «чат:сообщение» или «typing:имя» → { api, chatId, msgId, text, markup, since, dirty, inflight, threadId, slow }
const chats = new Map(); // чат → { timer, rr, lastEditAt, actions: Map<тема, когда> }
const key = (chatId, msgId) => `${Number(chatId)}:${Number(msgId)}`;
const isGroup = (chatId) => Number(chatId) < 0;
const every = (chatId) => (isGroup(chatId) ? timing.groupMs : timing.privateMs);

function render(it, c) {
  if (it.inflight || it.stopped || !it.msgId) return;
  it.dirty = false;
  it.shownAt = Date.now();
  c.lastEditAt = Date.now();
  it.inflight = it.api.editMessageText(it.chatId, it.msgId, it.text, {
    parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: it.markup, __live: true,
  }).catch((e) => {
    // Сообщения уже нет или его нельзя править — статус больше не держим. «Не изменилось» — не ошибка.
    if (/not found|can't be edited|MESSAGE_ID_INVALID/i.test(e?.description || e?.message || '')) stop(it);
  }).finally(() => { it.inflight = null; });
}

function stop(it) {
  it.stopped = true;
  items.delete(it.key);
}

/** «Печатает…» в чате и теме статуса it, если с прошлого раза прошло достаточно. */
function act(it, c) {
  const gap = it.slow ? Math.max(timing.actionMs, timing.slowMs) : timing.actionMs;
  const tk = it.threadId || 0;
  if (Date.now() - (c.actions.get(tk) || 0) < gap - 200) return;
  c.actions.set(tk, Date.now());
  it.api.sendChatAction(it.chatId, 'typing', it.threadId ? { message_thread_id: it.threadId } : {}).catch(() => {});
}

function tick(chatId) {
  const c = chats.get(chatId);
  if (!c) return;
  const list = [...items.values()].filter((it) => it.chatId === chatId);
  for (const it of list) if (Date.now() - it.since > (it.msgId ? timing.maxAgeMs : timing.typingMaxMs)) stop(it);
  const alive = list.filter((it) => !it.stopped);
  if (!alive.length) { clearInterval(c.timer); chats.delete(chatId); return; }
  // «Печатает…» — по каждой теме, где идёт работа; обычный статус важнее редкого (у него срок короче).
  for (const it of [...alive].sort((a, b) => Number(a.slow) - Number(b.slow))) act(it, c);
  // Новый шаг, который не показали сразу (группа бережёт общий график; «редкий» статус ждёт своего срока).
  if (Date.now() - c.lastEditAt < every(chatId) - 200) return;
  const due = alive.filter((x) => x.dirty && x.msgId && (!x.slow || Date.now() - (x.shownAt || x.since) >= timing.slowMs - 200));
  if (due.length) render(due[c.rr++ % due.length], c);
}

function chatOf(chatId) {
  let c = chats.get(chatId);
  if (!c) {
    c = { timer: null, rr: 0, lastEditAt: 0, actions: new Map() };
    chats.set(chatId, c);
    c.timer = setInterval(() => tick(chatId), Math.min(timing.tickMs, every(chatId)));
    c.timer.unref?.();
  }
  return c;
}

/**
 * Живой статус на месте сообщения messageId: текст шага, а в шапке чата или темы — «печатает…», пока статус не сменят
 * готовым или не уберут. Повторный вызов — новый текст. opts.kb — свои кнопки (как у правки: «В меню» / «Закрыть»
 * добавятся сами), opts.slow — редкий статус (timing.slowMs), opts.bare — совсем без кнопок (служебный статус,
 * src/bot/status.js), opts.threadId — тема (иначе — тема места), opts.shown — сообщение уже показывает этот текст
 * (только что отправлено): править его незачем. opts.startedAt осталось от таймера и ничего не делает.
 */
export function live(api, chatId, messageId, text, { kb, slow = false, bare = false, threadId, shown = false } = {}) {
  if (!api || !chatId || !messageId) return;
  const k = key(chatId, messageId);
  let it = items.get(k);
  const fresh = !it;
  if (!it) {
    it = { key: k, api, chatId: Number(chatId), msgId: Number(messageId), inflight: null, since: Date.now(),
      threadId: threadId ?? here()?.threadId ?? null };
    items.set(k, it);
  }
  const changed = it.text !== text;
  it.text = text;
  // Кнопки — как у обычной правки (helpers.edit): «В меню» / «Закрыть» по месту. Считаем здесь, пока известно место
  // (отложенная правка идёт уже без него).
  it.markup = bare ? undefined : withHome(kb);
  it.stopped = false;
  it.slow = !!slow;
  const c = chatOf(it.chatId);
  if (fresh) act(it, c); // «печатает…» — сразу, не дожидаясь первого тика
  if (!changed) return; // тот же шаг (опрос kie.ai) — править нечего
  if (fresh && shown) { it.shownAt = Date.now(); return; }
  it.dirty = true;
  if (it.slow) return; // редкий статус: шаг — когда подойдёт его срок (и первый тоже: сообщение уже с текстом)
  // Новый шаг — сразу, если чат не правили только что (в группе бережём общий график).
  if (!isGroup(chatId) || Date.now() - c.lastEditAt >= timing.groupGapMs) render(it, c);
}

/**
 * «Печатает…» без сообщения-статуса: пока идёт работа name в чате chatId (в теме threadId). Снять — typingOff(name);
 * забытое снимется само через timing.typingMaxMs.
 */
export function typingOn(api, chatId, name, threadId = null) {
  if (!api || !chatId || !name) return;
  const k = `typing:${name}`;
  let it = items.get(k);
  if (!it) {
    it = { key: k, api, chatId: Number(chatId), msgId: null, inflight: null, since: Date.now(), threadId: threadId || null, slow: false };
    items.set(k, it);
    act(it, chatOf(it.chatId));
  }
}
export function typingOff(name) {
  const it = items.get(`typing:${name}`);
  if (it) stop(it);
}

/**
 * Остановить живые статусы сообщений ids чата chatId (их правят или удаляют). Ждёт правку, которая уже в пути, — чтобы
 * правка после неё была последней. Вызывает перехватчик отправки (src/bot/tasks.js), вручную не нужно.
 */
export async function release(chatId, ids) {
  const waits = [];
  for (const id of [].concat(ids ?? [])) {
    const it = items.get(key(chatId, id));
    if (!it) continue;
    stop(it);
    if (it.inflight) waits.push(it.inflight);
  }
  if (waits.length) await Promise.allSettled(waits);
}

/** Держится ли статус сообщения. */
export const isLive = (chatId, messageId) => items.has(key(chatId, messageId));

/** Только для проверок: остановить всё. */
export function stopAll() {
  for (const it of [...items.values()]) stop(it);
  for (const c of chats.values()) clearInterval(c.timer);
  chats.clear();
}
